import Foundation
import Testing

@testable import MokiHelperCore

// MARK: - Stubs

/// Records requests and serves canned responses. Private to this file (the
/// other Notion suites carry their own stub types with separate static state).
private final class NotionDataSourceStubURLProtocol: URLProtocol {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var handler:
        (@Sendable (URLRequest) throws -> (HTTPURLResponse, Data))?

    static func setHandler(
        _ handler: @escaping @Sendable (URLRequest) throws -> (HTTPURLResponse, Data)
    ) {
        lock.withLock { self.handler = handler }
    }

    static func clear() {
        lock.withLock { self.handler = nil }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let handler = Self.lock.withLock { Self.handler }
        do {
            guard let handler else { throw URLError(.badServerResponse) }
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private final class NotionDataSourceRequestLog: @unchecked Sendable {
    private let lock = NSLock()
    private var requests: [URLRequest] = []

    func append(_ request: URLRequest) {
        lock.withLock { requests.append(request) }
    }

    var all: [URLRequest] {
        lock.withLock { requests }
    }
}

private func makeNotionDataSourceStubSession() -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [NotionDataSourceStubURLProtocol.self]
    return URLSession(configuration: config)
}

private func notionDataSourceHTTPResponse(url: URL, status: Int) -> HTTPURLResponse {
    HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
}

private func notionDataSourceJSONData(_ object: Any) -> Data {
    try! JSONSerialization.data(withJSONObject: object)
}

/// Loopback stand-in: listing tests never start a flow, so this is never
/// called — it only satisfies the auth service's initializer.
private struct NotionDataSourceTestLoopback: OAuthLoopbackServing {
    func start(port: Int?) async throws -> Int { 1 }
    func waitForCallback() async throws -> OAuthLoopbackCallback {
        throw OAuthLoopbackError.cancelled
    }
    func stop() {}
}

private let notionDataSourceTestID = "41e27adf-afd7-81c3-9b69-000b07e9de0c"

/// REST-only service: no MCP grant, legacy integration token in the store.
private func makeNotionDataSourceRESTService(
    secrets: any SecretStoring = InMemorySecretStore(),
    session: URLSession? = nil
) -> NotionService {
    NotionService(
        secrets: secrets,
        session: session ?? makeNotionDataSourceStubSession(),
        rateLimiter: NotionRateLimiter(minInterval: 0),
        fixtures: false)
}

/// MCP service: a fresh (unexpired) grant in the store, so the listing path
/// takes the tool without touching the token endpoint.
private func makeNotionDataSourceMCPService(
    store: InMemorySecretStore,
    session: URLSession
) throws -> NotionService {
    let grant = NotionMCPGrant(
        clientID: "client-1", refreshToken: "refresh-1",
        accessToken: "access-1", expiresAt: Date().addingTimeInterval(3600))
    let raw = String(data: try JSONEncoder().encode(grant), encoding: .utf8)!
    try store.write(
        raw, service: MokiKeychainIDs.service,
        account: MokiKeychainIDs.notionMCPGrantAccount)
    let auth = NotionMCPAuthService(
        secrets: store, session: session, clock: Date.init,
        openBrowser: { _ in }, makeServer: { NotionDataSourceTestLoopback() })
    return NotionService(
        secrets: store, session: session,
        rateLimiter: NotionRateLimiter(minInterval: 0), fixtures: false,
        mcpAuth: auth)
}

/// Body bytes however URLSession delivered them: `httpBody` when set, else
/// the `httpBodyStream` URLProtocol stubs receive (same pattern as the other
/// Notion suites' stubs).
private func notionDataSourceStubBody(_ request: URLRequest) -> Data {
    if let body = request.httpBody, !body.isEmpty { return body }
    guard let stream = request.httpBodyStream else { return Data() }
    stream.open()
    defer { stream.close() }
    var body = Data()
    var buffer = [UInt8](repeating: 0, count: 4096)
    while stream.hasBytesAvailable {
        let read = stream.read(&buffer, maxLength: buffer.count)
        if read <= 0 { break }
        body.append(buffer, count: read)
    }
    return body
}

private func notionDataSourceBodyMethod(_ request: URLRequest) -> String? {
    guard let json = try? JSONDecoder().decode(JSONValue.self, from: notionDataSourceStubBody(request)),
        case .object(let dict) = json,
        case .string(let method) = dict["method"]
    else { return nil }
    return method
}

private func notionDataSourceToolCall(_ request: URLRequest) -> (name: String, arguments: JSONValue)? {
    guard let json = try? JSONDecoder().decode(JSONValue.self, from: notionDataSourceStubBody(request)),
        case .object(let envelope) = json,
        case .object(let params) = envelope["params"],
        case .string(let name) = params["name"],
        let arguments = params["arguments"]
    else { return nil }
    return (name, arguments)
}

/// MCP handshake + `tools/call` script. The tool answer carries `text`
/// content (the documented `notion-query-data-sources` shape); handshake and
/// notification traffic get the minimal responses the transport needs.
private func answerNotionDataSourceMCP(
    log: NotionDataSourceRequestLog, text: String, toolStatus: Int = 200
) {
    NotionDataSourceStubURLProtocol.setHandler { request in
        log.append(request)
        let url = request.url!
        guard url.host == "mcp.notion.com" else {
            Issue.record("unexpected MCP host: \(url)")
            throw URLError(.badServerResponse)
        }
        switch notionDataSourceBodyMethod(request) {
        case "initialize":
            return (
                notionDataSourceHTTPResponse(url: url, status: 200),
                notionDataSourceJSONData([
                    "jsonrpc": "2.0", "id": 1,
                    "result": ["capabilities": [:]] as [String: Any],
                ]))
        case "notifications/initialized":
            return (notionDataSourceHTTPResponse(url: url, status: 202), Data())
        case "tools/call":
            if toolStatus != 200 {
                return (notionDataSourceHTTPResponse(url: url, status: toolStatus), Data())
            }
            return (
                notionDataSourceHTTPResponse(url: url, status: 200),
                notionDataSourceJSONData([
                    "jsonrpc": "2.0", "id": 1,
                    "result": [
                        "content": [
                            ["type": "text", "text": text]
                        ]
                    ],
                ]))
        default:
            Issue.record("unexpected MCP body: \(url)")
            throw URLError(.badServerResponse)
        }
    }
}

private func notionDataSourceMCPText(_ results: [[String: Any]]) -> String {
    String(
        data: notionDataSourceJSONData(["results": results, "has_more": false]),
        encoding: .utf8)!
}

@Suite(.serialized)
struct NotionDataSourceTests {
    // MARK: - Params validation

    @Test func invalidParamsThrowBeforeAnyNetwork() async {
        let log = NotionDataSourceRequestLog()
        NotionDataSourceStubURLProtocol.setHandler { request in
            log.append(request)
            throw URLError(.badServerResponse)
        }
        defer { NotionDataSourceStubURLProtocol.clear() }
        let service = makeNotionDataSourceRESTService()
        for bad in ["", "   ", "not-a-uuid", "41e27adf-afd7-81c3-9b69-zzz007e9de0c"] {
            do {
                _ = try await service.queryDataSource(dataSourceId: bad)
                Issue.record("expected InvalidParamsError for \(bad)")
            } catch is InvalidParamsError {
            } catch {
                Issue.record("wrong error for \(bad): \(error)")
            }
        }
        // Undashed 32-hex normalizes to the dashed form (still no network
        // without a credential — the envelope proves it validated).
        let normalized = try? await service.queryDataSource(
            dataSourceId: "41e27adfafd781c39b69000b07e9de0c")
        #expect(normalized?.status == .signedOut)
        #expect(log.all.isEmpty)
    }

    @Test func queryDataSourceViaRPCRejectsBadParams() async throws {
        let service = makeNotionDataSourceRESTService()
        let handler = notionQueryDataSourceHandler(service: service)
        do {
            _ = try await handler(.object(["dataSourceId": .string("nope")]))
            Issue.record("expected InvalidParamsError")
        } catch is InvalidParamsError {
        } catch {
            Issue.record("wrong error: \(error)")
        }
        do {
            _ = try await handler(.null)
            Issue.record("expected InvalidParamsError")
        } catch is InvalidParamsError {
        } catch {
            Issue.record("wrong error: \(error)")
        }
    }

    // MARK: - Signed-out state

    @Test func signedOutWithNoCredential() async throws {
        let log = NotionDataSourceRequestLog()
        NotionDataSourceStubURLProtocol.setHandler { request in
            log.append(request)
            throw URLError(.badServerResponse)
        }
        defer { NotionDataSourceStubURLProtocol.clear() }
        let result = try await makeNotionDataSourceRESTService().queryDataSource(
            dataSourceId: notionDataSourceTestID)
        #expect(result.status == .signedOut)
        #expect(result.rows.isEmpty)
        #expect(log.all.isEmpty)
    }

    // MARK: - MCP path

    @Test func mcpResultParsesRowsAndRelations() async throws {
        let session = makeNotionDataSourceStubSession()
        let log = NotionDataSourceRequestLog()
        answerNotionDataSourceMCP(
            log: log,
            text: notionDataSourceMCPText([
                [
                    "id": "41e27adf-afd7-81d4-ace0-e8b8ff9e9110",
                    "url": "https://app.notion.com/41e27adfafd781d4ace0e8b8ff9e9110",
                    "createdTime": "2026-11-20T10:00:00.000Z",
                    "Component": "Product flows",
                    "Order": 1,
                    "Budget": 12.5,
                    "Done": true,
                    "Notes": NSNull(),
                    "Depends on":
                        "[\"https://app.notion.com/41e27adfafd7818bb90edffb6fed36c2\"]",
                ],
                // No id → skipped, never handed to the renderer.
                ["url": "https://app.notion.com/ghost", "Component": "Ghost"],
                [
                    // Uppercase id normalizes; missing url falls back.
                    "id": "41E27ADF-AFD7-818B-B90E-DFFB6FED36C2",
                    "createdTime": "2026-11-20T10:00:00.000Z",
                    "Component": "Vouching and check-out",
                    "Order": 2,
                ],
            ]))
        defer { NotionDataSourceStubURLProtocol.clear() }

        let store = InMemorySecretStore()
        let service = try makeNotionDataSourceMCPService(store: store, session: session)
        let result = try await service.queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.status == .ok)
        #expect(result.rows.count == 2)

        let first = result.rows[0]
        #expect(first.id == "41e27adf-afd7-81d4-ace0-e8b8ff9e9110")
        #expect(first.lastEditedTime == nil)
        #expect(first.url == "https://app.notion.com/41e27adfafd781d4ace0e8b8ff9e9110")
        #expect(first.properties["createdTime"] == nil)
        #expect(first.properties["Component"] == .string("Product flows"))
        #expect(first.properties["Order"] == .number(1))
        #expect(first.properties["Budget"] == .number(12.5))
        #expect(first.properties["Done"] == .bool(true))
        #expect(first.properties["Notes"] == .null)
        #expect(
            first.properties["Depends on"]
                == .strings(["41e27adf-afd7-818b-b90e-dffb6fed36c2"]))

        let second = result.rows[1]
        #expect(second.id == "41e27adf-afd7-818b-b90e-dffb6fed36c2")
        #expect(second.url == "https://app.notion.com/41e27adfafd7818bb90edffb6fed36c2")

        // Tool identity + arguments shape on the wire.
        let calls = log.all.compactMap(notionDataSourceToolCall)
        #expect(calls.count == 1)
        #expect(calls.first?.name == "notion-query-data-sources")
        guard case .object(let data) = calls.first?.arguments["data"],
            case .array(let urls) = data["data_source_urls"],
            case .string(let query) = data["query"]
        else {
            Issue.record("unexpected MCP arguments shape")
            return
        }
        #expect(urls == [.string("collection://\(notionDataSourceTestID)")])
        #expect(query == "SELECT * FROM \"collection://\(notionDataSourceTestID)\"")
    }

    @Test func mcpNonRelationStringsStayStrings() async throws {
        let session = makeNotionDataSourceStubSession()
        let log = NotionDataSourceRequestLog()
        answerNotionDataSourceMCP(
            log: log,
            text: notionDataSourceMCPText([
                [
                    "id": "41e27adf-afd7-81d4-ace0-e8b8ff9e9110",
                    "url": "https://app.notion.com/x",
                    // Valid JSON but not page URLs → kept as the plain string.
                    "Summary": "[\"a\", \"b\"]",
                    "Snippet": "just [brackets] in prose",
                ]
            ]))
        defer { NotionDataSourceStubURLProtocol.clear() }

        let store = InMemorySecretStore()
        let service = try makeNotionDataSourceMCPService(store: store, session: session)
        let result = try await service.queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.rows.count == 1)
        #expect(result.rows[0].properties["Summary"] == .string("[\"a\", \"b\"]"))
        #expect(result.rows[0].properties["Snippet"] == .string("just [brackets] in prose"))
    }

    @Test func mcpAuthFailureReadsAsAuthExpiredEnvelope() async throws {
        let session = makeNotionDataSourceStubSession()
        let log = NotionDataSourceRequestLog()
        answerNotionDataSourceMCP(log: log, text: "", toolStatus: 401)
        defer { NotionDataSourceStubURLProtocol.clear() }

        let store = InMemorySecretStore()
        let service = try makeNotionDataSourceMCPService(store: store, session: session)
        let result = try await service.queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.status == .authExpired)
        #expect(result.rows.isEmpty)
    }

    @Test func mcpTokenNeverAppearsInResult() async throws {
        let session = makeNotionDataSourceStubSession()
        let log = NotionDataSourceRequestLog()
        answerNotionDataSourceMCP(
            log: log,
            text: notionDataSourceMCPText([
                [
                    "id": "41e27adf-afd7-81d4-ace0-e8b8ff9e9110",
                    "url": "https://app.notion.com/x",
                    "Component": "Product flows",
                ]
            ]))
        defer { NotionDataSourceStubURLProtocol.clear() }

        let store = InMemorySecretStore()
        let service = try makeNotionDataSourceMCPService(store: store, session: session)
        let result = try await service.queryDataSource(dataSourceId: notionDataSourceTestID)
        let encoded = String(data: try JSONEncoder().encode(result), encoding: .utf8) ?? ""
        #expect(!encoded.contains("refresh-1"))
        #expect(!encoded.contains("access-1"))
    }

    // MARK: - REST path

    private func restPage(
        id: String = "41e27adf-afd7-81d4-ace0-e8b8ff9e9110",
        properties: [String: Any]? = nil,
        lastEditedTime: String? = "2026-11-20T10:00:00.000Z"
    ) -> [String: Any] {
        var page: [String: Any] = [
            "object": "page",
            "id": id,
            "url": "https://app.notion.com/\(id.replacingOccurrences(of: "-", with: ""))",
            "properties": properties ?? [:],
        ]
        if let lastEditedTime { page["last_edited_time"] = lastEditedTime }
        return page
    }

    private func kitchenSinkProperties() -> [String: Any] {
        [
            "Name": [
                "id": "title", "type": "title",
                "title": [["plain_text": "Hello "], ["plain_text": "World"]],
            ],
            "Notes": [
                "id": "rich", "type": "rich_text",
                "rich_text": [["plain_text": "a"], ["plain_text": "b"]],
            ],
            "State": [
                "id": "sel", "type": "select", "select": ["name": "In progress"]
            ],
            "No state": ["id": "sel2", "type": "select", "select": NSNull()],
            "Stage": ["id": "st", "type": "status", "status": ["name": "Done"]],
            "Tags": [
                "id": "ms", "type": "multi_select",
                "multi_select": [["name": "a"], ["name": "b"]],
            ],
            "Count": ["id": "n", "type": "number", "number": 7],
            "Price": ["id": "p", "type": "number", "number": 12.5],
            "No number": ["id": "n2", "type": "number", "number": NSNull()],
            "Flag": ["id": "c", "type": "checkbox", "checkbox": true],
            "Parent": [
                "id": "rel", "type": "relation",
                "relation": [
                    ["id": "41e27adf-afd7-818b-b90e-dffb6fed36c2"],
                    ["id": "41E27ADF-AFD7-815D-B261-FCB1DEF55C4A"],
                ],
            ],
            "No parent": ["id": "rel2", "type": "relation", "relation": []],
            "Due": ["id": "d", "type": "date", "date": ["start": "2026-12-01"]],
            "No due": ["id": "d2", "type": "date", "date": NSNull()],
            "Link": ["id": "u", "type": "url", "url": "https://example.com/x"],
            "Mail": ["id": "e", "type": "email", "email": "a@b.c"],
            "Phone": ["id": "ph", "type": "phone_number", "phone_number": "+1555"],
            "Owners": [
                "id": "pe", "type": "people",
                "people": [["name": "Ann"], ["name": "Bob"]],
            ],
            "Files": ["id": "f", "type": "files", "files": [["name": "x.pdf"]]],
            "Formula": [
                "id": "fo", "type": "formula", "formula": ["string": "x"]
            ],
            "Empty": ["id": "r2", "type": "rich_text", "rich_text": []],
        ]
    }

    @Test func restParsesPropertyTypesAndFollowsPagination() async throws {
        let store = InMemorySecretStore()
        try store.write(
            "ntn_live", service: MokiKeychainIDs.service,
            account: MokiKeychainIDs.notionTokenAccount)
        let log = NotionDataSourceRequestLog()
        NotionDataSourceStubURLProtocol.setHandler { request in
            log.append(request)
            let body = (try? JSONSerialization.jsonObject(
                with: notionDataSourceStubBody(request)) as? [String: Any]) ?? [:]
            if body["start_cursor"] as? String == "cursor-1" {
                return (
                    notionDataSourceHTTPResponse(url: request.url!, status: 200),
                    notionDataSourceJSONData([
                        "object": "list",
                        "results": [self.restPage(id: "41e27adf-afd7-818b-b90e-dffb6fed36c2")],
                        "next_cursor": NSNull(), "has_more": false,
                    ]))
            }
            return (
                notionDataSourceHTTPResponse(url: request.url!, status: 200),
                notionDataSourceJSONData([
                    "object": "list",
                    "results": [self.restPage(properties: self.kitchenSinkProperties())],
                    "next_cursor": "cursor-1", "has_more": true,
                ]))
        }
        defer { NotionDataSourceStubURLProtocol.clear() }

        let result = try await makeNotionDataSourceRESTService(
            secrets: store, session: makeNotionDataSourceStubSession()
        ).queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.status == .ok)
        #expect(result.rows.count == 2)

        // Request shape: endpoint, version, credential, paging.
        #expect(log.all.count == 2)
        for request in log.all {
            #expect(
                request.url?.absoluteString
                    == "https://api.notion.com/v1/data_sources/\(notionDataSourceTestID)/query")
            #expect(request.httpMethod == "POST")
            #expect(request.value(forHTTPHeaderField: "Notion-Version") == "2025-09-03")
            #expect(
                request.value(forHTTPHeaderField: "Authorization") == "Bearer ntn_live")
        }
        let secondBody = try #require(
            JSONSerialization.jsonObject(with: notionDataSourceStubBody(log.all[1]))
                as? [String: Any])
        #expect(secondBody["start_cursor"] as? String == "cursor-1")
        #expect(secondBody["page_size"] as? Int == 100)

        let props = result.rows[0].properties
        #expect(result.rows[0].id == "41e27adf-afd7-81d4-ace0-e8b8ff9e9110")
        #expect(props["Name"] == .string("Hello World"))
        #expect(props["Notes"] == .string("ab"))
        #expect(props["State"] == .string("In progress"))
        #expect(props["No state"] == .null)
        #expect(props["Stage"] == .string("Done"))
        #expect(props["Tags"] == .string("a, b"))
        #expect(props["Count"] == .number(7))
        #expect(props["Price"] == .number(12.5))
        #expect(props["No number"] == .null)
        #expect(props["Flag"] == .bool(true))
        #expect(
            props["Parent"]
                == .strings([
                    "41e27adf-afd7-818b-b90e-dffb6fed36c2",
                    "41e27adf-afd7-815d-b261-fcb1def55c4a",
                ]))
        #expect(props["No parent"] == .null)
        #expect(props["Due"] == .string("2026-12-01"))
        #expect(props["No due"] == .null)
        #expect(props["Link"] == .string("https://example.com/x"))
        #expect(props["Mail"] == .string("a@b.c"))
        #expect(props["Phone"] == .string("+1555"))
        #expect(props["Owners"] == .string("Ann, Bob"))
        #expect(props["Files"] == .null)
        #expect(props["Formula"] == .null)
        #expect(props["Empty"] == .null)
        #expect(result.rows[1].id == "41e27adf-afd7-818b-b90e-dffb6fed36c2")
    }

    @Test func restMapsLastEditedTimeAndDefaultsToNil() async throws {
        let store = InMemorySecretStore()
        try store.write(
            "ntn_live", service: MokiKeychainIDs.service,
            account: MokiKeychainIDs.notionTokenAccount)
        NotionDataSourceStubURLProtocol.setHandler { request in
            (
                notionDataSourceHTTPResponse(url: request.url!, status: 200),
                notionDataSourceJSONData([
                    "object": "list",
                    "results": [
                        self.restPage(lastEditedTime: "2026-11-20T10:00:00.000Z"),
                        self.restPage(
                            id: "41e27adf-afd7-818b-b90e-dffb6fed36c2",
                            lastEditedTime: nil),
                    ],
                    "next_cursor": NSNull(), "has_more": false,
                ])
            )
        }
        defer { NotionDataSourceStubURLProtocol.clear() }

        let result = try await makeNotionDataSourceRESTService(
            secrets: store, session: makeNotionDataSourceStubSession()
        ).queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.rows.count == 2)
        #expect(result.rows[0].lastEditedTime == "2026-11-20T10:00:00.000Z")
        #expect(result.rows[1].lastEditedTime == nil)
    }

    @Test func restCapsPaginationAtFivePages() async throws {
        let store = InMemorySecretStore()
        try store.write(
            "ntn_live", service: MokiKeychainIDs.service,
            account: MokiKeychainIDs.notionTokenAccount)
        let log = NotionDataSourceRequestLog()
        NotionDataSourceStubURLProtocol.setHandler { request in
            log.append(request)
            return (
                notionDataSourceHTTPResponse(url: request.url!, status: 200),
                notionDataSourceJSONData([
                    "object": "list",
                    "results": [self.restPage()],
                    "next_cursor": "always-more", "has_more": true,
                ]))
        }
        defer { NotionDataSourceStubURLProtocol.clear() }

        let result = try await makeNotionDataSourceRESTService(
            secrets: store, session: makeNotionDataSourceStubSession()
        ).queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.status == .ok)
        #expect(log.all.count == 5)
        #expect(result.rows.count == 5)
    }

    @Test func restUnauthorizedReadsAsAuthExpiredEnvelope() async throws {
        let store = InMemorySecretStore()
        try store.write(
            "ntn_dead", service: MokiKeychainIDs.service,
            account: MokiKeychainIDs.notionTokenAccount)
        NotionDataSourceStubURLProtocol.setHandler { request in
            (
                notionDataSourceHTTPResponse(url: request.url!, status: 401),
                notionDataSourceJSONData(["message": "API token is invalid."])
            )
        }
        defer { NotionDataSourceStubURLProtocol.clear() }

        let result = try await makeNotionDataSourceRESTService(
            secrets: store, session: makeNotionDataSourceStubSession()
        ).queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.status == .authExpired)
        #expect(result.rows.isEmpty)
    }

    @Test func restNetworkFailureThrowsUnreachable() async {
        let store = InMemorySecretStore()
        try? store.write(
            "ntn_live", service: MokiKeychainIDs.service,
            account: MokiKeychainIDs.notionTokenAccount)
        NotionDataSourceStubURLProtocol.setHandler { _ in throw URLError(.notConnectedToInternet) }
        defer { NotionDataSourceStubURLProtocol.clear() }

        do {
            _ = try await makeNotionDataSourceRESTService(
                secrets: store, session: makeNotionDataSourceStubSession()
            ).queryDataSource(dataSourceId: notionDataSourceTestID)
            Issue.record("expected unreachable")
        } catch let error as AppError {
            #expect(error.code == "unreachable")
        } catch {
            Issue.record("wrong error: \(error)")
        }
    }

    @Test func restTokenNeverAppearsInResult() async throws {
        let token = "ntn_super_secret_token"
        let store = InMemorySecretStore()
        try store.write(
            token, service: MokiKeychainIDs.service,
            account: MokiKeychainIDs.notionTokenAccount)
        NotionDataSourceStubURLProtocol.setHandler { request in
            (
                notionDataSourceHTTPResponse(url: request.url!, status: 200),
                notionDataSourceJSONData([
                    "object": "list", "results": [self.restPage()],
                    "next_cursor": NSNull(), "has_more": false,
                ])
            )
        }
        defer { NotionDataSourceStubURLProtocol.clear() }

        let result = try await makeNotionDataSourceRESTService(
            secrets: store, session: makeNotionDataSourceStubSession()
        ).queryDataSource(dataSourceId: notionDataSourceTestID)
        let encoded = String(data: try JSONEncoder().encode(result), encoding: .utf8) ?? ""
        #expect(!encoded.contains(token))
    }

    // MARK: - Fixtures

    @Test func fixturesReturnThirteenRowsForAnyID() async throws {
        await NotionFixtureAuthState.shared.reset()
        let log = NotionDataSourceRequestLog()
        NotionDataSourceStubURLProtocol.setHandler { request in
            log.append(request)
            throw URLError(.notConnectedToInternet)
        }
        defer { NotionDataSourceStubURLProtocol.clear() }

        let service = NotionService(
            secrets: InMemorySecretStore(),
            session: makeNotionDataSourceStubSession(),
            rateLimiter: NotionRateLimiter(minInterval: 0),
            fixtures: true)
        let result = try await service.queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.status == .ok)
        #expect(result.rows.count == 13)
        #expect(log.all.isEmpty)

        // Any id answers the same shape.
        let other = try await service.queryDataSource(
            dataSourceId: "11111111-2222-4333-8444-555555555555")
        #expect(other.rows.count == 13)

        let build = try #require(
            result.rows.first { $0.id == "41e27adf-afd7-8110-8614-f74cc0e04e1f" })
        #expect(
            build.properties["Depends on"]
                == .strings([
                    "41e27adf-afd7-81d4-ace0-e8b8ff9e9110",
                    "41e27adf-afd7-8152-846f-d3a20a1af371",
                    "41e27adf-afd7-81dd-98bd-c1251fb604ec",
                    "41e27adf-afd7-81c6-85d7-d0351b048e3a",
                ]))
        #expect(build.properties["Order"] == .number(6))
        #expect(build.properties["Area"] == .string("Engineering"))
        #expect(build.lastEditedTime != nil)
        #expect(build.url == "https://app.notion.com/41e27adfafd781108614f74cc0e04e1f")
        await NotionFixtureAuthState.shared.reset()
    }

    @Test func fixturesSignedOutReadsAsEnvelope() async throws {
        await NotionFixtureAuthState.shared.reset()
        let service = NotionService(
            secrets: InMemorySecretStore(),
            session: makeNotionDataSourceStubSession(),
            rateLimiter: NotionRateLimiter(minInterval: 0),
            fixtures: true)
        _ = try await service.signOut()
        let result = try await service.queryDataSource(dataSourceId: notionDataSourceTestID)
        #expect(result.status == .signedOut)
        #expect(result.rows.isEmpty)
        await NotionFixtureAuthState.shared.reset()
    }

    // MARK: - RPC wiring

    @Test func queryDataSourceOverRPC() async throws {
        let store = InMemorySecretStore()
        try store.write(
            "ntn_live", service: MokiKeychainIDs.service,
            account: MokiKeychainIDs.notionTokenAccount)
        NotionDataSourceStubURLProtocol.setHandler { request in
            (
                notionDataSourceHTTPResponse(url: request.url!, status: 200),
                notionDataSourceJSONData([
                    "object": "list", "results": [self.restPage()],
                    "next_cursor": NSNull(), "has_more": false,
                ])
            )
        }
        defer { NotionDataSourceStubURLProtocol.clear() }

        let transport = InMemoryTransport()
        let server = RPCServer(transport: transport)
        await server.registerNotionMethods(
            session: makeNotionDataSourceStubSession(), secrets: store, environment: [:])
        let okReply = await server.handleLine(
            #"{"jsonrpc":"2.0","id":1,"method":"notion.queryDataSource","params":{"dataSourceId":"41e27adf-afd7-81c3-9b69-000b07e9de0c"}}"#)
        let ok = try #require(okReply)
        #expect(ok.contains("\"status\":\"ok\""))
        #expect(ok.contains("41e27adf-afd7-81d4-ace0-e8b8ff9e9110"))

        let badReply = await server.handleLine(
            #"{"jsonrpc":"2.0","id":2,"method":"notion.queryDataSource","params":{"dataSourceId":"nope"}}"#)
        #expect((try #require(badReply)).contains("-32602"))
    }
}
