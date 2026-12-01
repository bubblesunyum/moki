import Foundation

// MARK: - Notion data source query
//
// `notion.queryDataSource` returns one data source's rows as flat properties
// for the Atlas lens. Same credential order and envelope rule as
// `NotionService.listRecents`: the hosted-MCP OAuth grant first (the
// `notion-query-data-sources` tool), else the legacy integration token
// (REST `POST /v1/data_sources/{id}/query`), else `signed_out` with no
// rows. A rejected credential reads as `auth_expired` with no rows; only
// network failures (`unreachable`/`rate_limited`) and malformed params
// throw. Calls go out strictly one at a time (no TaskGroup — see
// swift-taskgroup-timeout trap). The token never appears in any result,
// log, or error.

/// `Notion-Version` for the data source query endpoint. Newer than the
/// `search` call's `2022-06-28`: data sources need the 2025 API.
let notionDataSourceAPIVersion = "2025-09-03"

/// REST page size for the data source query.
let notionDataSourcePageSize = 100

/// Upper bound on REST pages per call: calls stay sequential, so a huge
/// data source cannot stall the lens.
let notionDataSourceMaxPages = 5

extension NotionService {
    /// Query one data source's rows as flat properties. Blank/non-UUID ids
    /// are a caller bug → `InvalidParamsError`, never a network call.
    public func queryDataSource(dataSourceId: String) async throws -> NotionQueryDataSourceResult {
        let id = try notionValidatedDataSourceID(dataSourceId)
        if fixtures {
            // Hermetic fixture auth, same as `listRecents`: a fixtures
            // sign-out settles into the signed-out envelope.
            if await NotionFixtureAuthState.shared.isSignedOut() {
                return NotionQueryDataSourceResult(status: .signedOut, rows: [])
            }
            return NotionQueryDataSourceResult(status: .ok, rows: notionDataSourceFixtureRows())
        }
        if let mcpAuth {
            do {
                if let token = try await mcpAuth.freshAccessToken() {
                    return try await mcpQueryDataSource(id: id, accessToken: token)
                }
            } catch let error as AppError where error.code == "auth_expired" {
                return NotionQueryDataSourceResult(status: .authExpired, rows: [])
            }
        }
        guard
            let token = secrets.read(
                service: MokiKeychainIDs.service,
                account: MokiKeychainIDs.notionTokenAccount)
        else {
            return NotionQueryDataSourceResult(status: .signedOut, rows: [])
        }
        return try await restQueryDataSource(id: id, token: token)
    }

    /// Hosted-MCP path: the `notion-query-data-sources` tool over the
    /// collection URL. Auth failures surface as the signed-out-shaped
    /// envelope; rate limits and transport failures throw for the partial
    /// path.
    private func mcpQueryDataSource(id: String, accessToken: String) async throws
        -> NotionQueryDataSourceResult
    {
        try await rateLimiter.acquire()
        let client = RemoteMCPClient(
            endpoint: notionMCPMCPResourceURL, accessToken: accessToken, session: session)
        let result: MCPToolResult
        do {
            result = try await client.callTool(
                name: "notion-query-data-sources",
                arguments: .object([
                    "data": .object([
                        "data_source_urls": .array([.string("collection://\(id)")]),
                        "query": .string("SELECT * FROM \"collection://\(id)\""),
                    ])
                ]))
        } catch let error as AppError where error.code == "auth_expired" {
            return NotionQueryDataSourceResult(status: .authExpired, rows: [])
        }
        if result.isError {
            throw AppError(code: "unreachable", message: "Notion request failed.")
        }
        return NotionQueryDataSourceResult(
            status: .ok, rows: notionDataSourceMCPResults(from: result))
    }

    /// REST fallback: `POST /v1/data_sources/{id}/query`, following
    /// `next_cursor` sequentially up to `notionDataSourceMaxPages` pages.
    private func restQueryDataSource(id: String, token: String) async throws
        -> NotionQueryDataSourceResult
    {
        var rows: [NotionRow] = []
        var cursor: String? = nil
        for _ in 0..<notionDataSourceMaxPages {
            try await rateLimiter.acquire()
            let request = notionDataSourceQueryRequest(
                dataSourceId: id, token: token, cursor: cursor)
            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await session.data(for: request)
            } catch {
                throw AppError(
                    code: "unreachable",
                    message: "Notion request failed: network unavailable.")
            }
            guard let http = response as? HTTPURLResponse else {
                throw AppError(code: "unreachable", message: "Notion request failed.")
            }
            guard http.statusCode == 200 else {
                let mapped = notionStatusError(status: http.statusCode)
                // A dead token surfaces as a signed-out-shaped envelope, not
                // a throw, so the lens renders its sign-in affordance.
                if let app = mapped as? AppError, app.code == "auth_expired" {
                    return NotionQueryDataSourceResult(status: .authExpired, rows: [])
                }
                throw mapped
            }
            guard
                let payload = try? JSONDecoder().decode(
                    NotionDataSourceQueryResponse.self, from: data),
                let results = payload.results
            else {
                throw AppError(
                    code: "unreachable", message: "Notion returned an unexpected response.")
            }
            rows.append(contentsOf: results.compactMap(notionDataSourceRESTRow(from:)))
            if payload.hasMore == true, let next = payload.nextCursor, !next.isEmpty {
                cursor = next
            } else {
                break
            }
        }
        return NotionQueryDataSourceResult(status: .ok, rows: rows)
    }
}

// MARK: - Params validation

/// Normalize a data source id to dashed lowercase. Blank or non-UUID input
/// is a caller bug → `InvalidParamsError`, never a network call.
func notionValidatedDataSourceID(_ raw: String) throws -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
        throw InvalidParamsError("Notion data source id must not be empty.")
    }
    guard let normalized = notionNormalizePageID(trimmed) else {
        throw InvalidParamsError("Notion data source id must be a dashed UUID.")
    }
    return normalized
}

// MARK: - MCP result mapping

/// Map a `notion-query-data-sources` result to rows. Accepts the text JSON
/// (`{"results":[...], "has_more":bool}`) or the structured content, in the
/// same order `notionMCPRecents` reads its tool payload. Each result carries
/// `id`, `url`, `createdTime` plus one key per property with a plain value
/// (string/number/bool/null); `createdTime` is dropped, everything else is
/// kept as properties. Rows without an id are skipped, never handed to the
/// renderer unlinkable.
func notionDataSourceMCPResults(from result: MCPToolResult) -> [NotionRow] {
    let payload: JSONValue? = {
        if let structured = result.structuredContent { return structured }
        guard let text = result.text, let data = text.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(JSONValue.self, from: data)
    }()
    let items: [JSONValue] = {
        guard let payload else { return [] }
        if case .array(let array) = payload { return array }
        if case .object(let dict) = payload {
            for key in ["results", "pages", "items", "data"] {
                if case .array(let array) = dict[key] { return array }
            }
        }
        return []
    }()
    return items.compactMap(notionDataSourceMCPRow(from:))
}

func notionDataSourceMCPRow(from item: JSONValue) -> NotionRow? {
    guard case .object(let dict) = item,
        case .string(let rawID) = dict["id"], !rawID.isEmpty
    else { return nil }
    let id = notionNormalizePageID(rawID) ?? rawID.lowercased()
    var properties: [String: NotionPropertyValue] = [:]
    for (key, value) in dict {
        if key == "id" || key == "url" || key == "createdTime" { continue }
        properties[key] = notionDataSourceMCPValue(value)
    }
    let url: String = {
        if case .string(let raw) = dict["url"], !raw.isEmpty { return raw }
        return "https://app.notion.com/" + id.replacingOccurrences(of: "-", with: "")
    }()
    return NotionRow(id: id, url: url, properties: properties)
}

/// Flatten one MCP plain value. Relation properties arrive as a JSON-array
/// STRING of page URLs — those parse into the related ids; any other string
/// stays a string, even when it happens to look like JSON.
func notionDataSourceMCPValue(_ value: JSONValue) -> NotionPropertyValue {
    switch value {
    case .null:
        return .null
    case .bool(let flag):
        return .bool(flag)
    case .int(let number):
        return .number(Double(number))
    case .double(let number):
        return .number(number)
    case .string(let text):
        if let ids = notionRelationIDs(fromEncodedString: text) {
            return ids.isEmpty ? .null : .strings(ids)
        }
        return .string(text)
    case .array(let items):
        // Raw arrays never occur on this path (relations arrive
        // string-encoded); map URL elements best-effort, else null.
        var ids: [String] = []
        for item in items {
            guard case .string(let text) = item,
                let id = notionPageID(fromURLString: text)
            else { return .null }
            ids.append(id)
        }
        return ids.isEmpty ? .null : .strings(ids)
    case .object:
        return .null
    }
}

/// Parse a string-encoded relation (`"[\"https://…\"]"`) into dashed
/// lowercase ids. Returns nil when the string is not a relation encoding
/// (a plain string, or an array whose elements are not page URLs) so the
/// caller keeps the original text; an explicitly empty array reads as an
/// empty list. Never throws — an unparseable relation is the caller's
/// string to keep.
func notionRelationIDs(fromEncodedString raw: String) -> [String]? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.hasPrefix("["),
        let data = trimmed.data(using: .utf8),
        let parsed = try? JSONSerialization.jsonObject(with: data) as? [String]
    else { return nil }
    var ids: [String] = []
    for element in parsed {
        guard let id = notionPageID(fromURLString: element) else { return nil }
        ids.append(id)
    }
    return ids
}

// MARK: - REST request + mapping

/// Build the `POST /v1/data_sources/{id}/query` request (100 rows a page,
/// optional `start_cursor`). The token is placed on the header here and
/// never logged or returned.
func notionDataSourceQueryRequest(dataSourceId: String, token: String, cursor: String?) -> URLRequest {
    var request = URLRequest(
        url: URL(string: "https://api.notion.com/v1/data_sources/\(dataSourceId)/query")!)
    request.httpMethod = "POST"
    request.timeoutInterval = notionRequestTimeout
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue(notionDataSourceAPIVersion, forHTTPHeaderField: "Notion-Version")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    var body: [String: Any] = ["page_size": notionDataSourcePageSize]
    if let cursor { body["start_cursor"] = cursor }
    request.httpBody = try? JSONSerialization.data(withJSONObject: body)
    return request
}

struct NotionDataSourceQueryResponse: Decodable {
    var results: [NotionDataSourcePage]?
    var nextCursor: String?
    var hasMore: Bool?

    enum CodingKeys: String, CodingKey {
        case results
        case nextCursor = "next_cursor"
        case hasMore = "has_more"
    }
}

struct NotionDataSourcePage: Decodable {
    var id: String?
    var url: String?
    var lastEditedTime: String?
    var properties: [String: JSONValue]?

    enum CodingKeys: String, CodingKey {
        case id
        case url
        case lastEditedTime = "last_edited_time"
        case properties
    }
}

/// Map one query page to a row. Nil for rows with no id — the list skips
/// those rather than handing the renderer an unlinkable row.
func notionDataSourceRESTRow(from page: NotionDataSourcePage) -> NotionRow? {
    guard let rawID = page.id, !rawID.isEmpty else { return nil }
    let id = notionNormalizePageID(rawID) ?? rawID.lowercased()
    let url: String = {
        if let raw = page.url, !raw.isEmpty { return raw }
        return "https://app.notion.com/" + id.replacingOccurrences(of: "-", with: "")
    }()
    var properties: [String: NotionPropertyValue] = [:]
    for (name, property) in page.properties ?? [:] {
        properties[name] = notionDataSourceRESTValue(property)
    }
    return NotionRow(id: id, url: url, properties: properties, lastEditedTime: page.lastEditedTime)
}

/// Flatten one typed REST property. title/rich_text → joined plain_text;
/// select/status → name; multi_select → names joined ", "; number; checkbox;
/// relation → ids; date → start; url/email/phone → string; people → names
/// joined; anything else (files, formulas, rollups, …) → null. Empty reads
/// as null, never as an invented value.
func notionDataSourceRESTValue(_ property: JSONValue) -> NotionPropertyValue {
    guard case .object(let fields) = property,
        case .string(let type) = fields["type"]
    else { return .null }
    switch type {
    case "title", "rich_text":
        guard let text = notionJoinedPlainText(fields[type]), !text.isEmpty else { return .null }
        return .string(text)
    case "select", "status":
        guard case .object(let value) = fields[type],
            case .string(let name) = value["name"], !name.isEmpty
        else { return .null }
        return .string(name)
    case "multi_select":
        guard case .array(let options) = fields[type] else { return .null }
        let names = options.compactMap { option -> String? in
            guard case .object(let fields) = option,
                case .string(let name) = fields["name"], !name.isEmpty
            else { return nil }
            return name
        }
        guard !names.isEmpty else { return .null }
        return .string(names.joined(separator: ", "))
    case "number":
        if case .int(let number) = fields[type] { return .number(Double(number)) }
        if case .double(let number) = fields[type] { return .number(number) }
        return .null
    case "checkbox":
        guard case .bool(let flag) = fields[type] else { return .null }
        return .bool(flag)
    case "relation":
        guard case .array(let refs) = fields[type] else { return .null }
        let ids = refs.compactMap { ref -> String? in
            guard case .object(let fields) = ref,
                case .string(let raw) = fields["id"]
            else { return nil }
            return notionNormalizePageID(raw)
        }
        guard !ids.isEmpty else { return .null }
        return .strings(ids)
    case "date":
        guard case .object(let value) = fields[type],
            case .string(let start) = value["start"], !start.isEmpty
        else { return .null }
        return .string(start)
    case "url", "email", "phone_number", "phone":
        guard case .string(let text) = fields[type], !text.isEmpty else { return .null }
        return .string(text)
    case "people":
        guard case .array(let people) = fields[type] else { return .null }
        let names = people.compactMap { person -> String? in
            guard case .object(let fields) = person,
                case .string(let name) = fields["name"], !name.isEmpty
            else { return nil }
            return name
        }
        guard !names.isEmpty else { return .null }
        return .string(names.joined(separator: ", "))
    default:
        return .null
    }
}

/// Join a title/rich_text run array's `plain_text` segments.
private func notionJoinedPlainText(_ value: JSONValue?) -> String? {
    guard case .array(let runs) = value else { return nil }
    return runs.compactMap { run -> String? in
        guard case .object(let fields) = run,
            case .string(let text) = fields["plain_text"]
        else { return nil }
        return text
    }.joined()
}

// MARK: - RPC handler

public func notionQueryDataSourceHandler(service: NotionService) -> @Sendable (JSONValue) async throws
    -> NotionQueryDataSourceResult
{
    return { params in
        let request = try decodeRpcParams(params, as: NotionQueryDataSourceParams.self)
        return try await service.queryDataSource(dataSourceId: request.dataSourceId)
    }
}
