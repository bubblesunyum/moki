import Foundation

/// Read-only view of `~/Library/Messages/chat.db` with contact-name mapping.
///
/// Opens the database strictly read-only (see `SQLite`) and never writes
/// anywhere. All filters combine with AND; results are newest-first.
public final class ChatDatabase {
    public static let defaultURL: URL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Messages/chat.db")

    private let db: SQLite
    private let contacts: ContactBook
    public private(set) var openedImmutable: Bool = false

    private let hasAssociatedType: Bool
    private let hasCacheAttachments: Bool
    private let hasAttachmentJoin: Bool

    public init(url: URL = ChatDatabase.defaultURL, contacts: ContactBook = .empty) throws {
        let connection = try SQLite(path: url.path)
        self.db = connection
        self.contacts = contacts
        self.openedImmutable = connection.openedImmutable
        let columns = try Self.messageColumnNames(connection)
        self.hasAssociatedType = columns.contains("associated_message_type")
        self.hasCacheAttachments = columns.contains("cache_has_attachments")
        self.hasAttachmentJoin = try connection.tableExists("message_attachment_join")
    }

    // MARK: - Search

    public func search(_ query: MessageQuery) throws -> [MessageRecord] {
        let limit = max(0, query.limit)
        guard limit > 0 else { return [] }
        let handleMap = try loadHandles()

        var personFilter = PersonFilter.none
        if let person = query.person?.trimmingCharacters(in: .whitespacesAndNewlines),
           !person.isEmpty
        {
            let wanted = resolveHandles(matching: person, handleMap: handleMap)
            guard !wanted.isEmpty else { return [] }
            let containing = try chatsContaining(handles: wanted)
            guard !containing.isEmpty else { return [] }
            if query.includeGroups {
                personFilter = .anyChats(containing)
            } else {
                var oneOnOne = Set<Int64>()
                var groups = Set<Int64>()
                for (chatID, chat) in try loadChats(ids: Array(containing), handleMap: handleMap) {
                    if chat.isGroup { groups.insert(chatID) } else { oneOnOne.insert(chatID) }
                }
                personFilter = .split(oneOnOne: oneOnOne, groups: groups, handles: wanted)
            }
        }

        let trimmedKeyword = query.keyword?.trimmingCharacters(in: .whitespacesAndNewlines)
        let keyword = trimmedKeyword?.isEmpty == false ? trimmedKeyword : nil

        var matched: [(raw: RawMessage, text: String)] = []
        if let keyword {
            // attributedBody cannot be LIKE'd, so filter in Swift, paging
            // through SQL newest-first in batches to bound memory.
            var offset = 0
            let pageSize = 2000
            while matched.count < limit {
                let batch = try fetchMessages(
                    query: query, person: personFilter, limit: pageSize, offset: offset)
                if batch.isEmpty { break }
                offset += batch.count
                for raw in batch {
                    let text = Self.decodedText(raw)
                    if text.range(of: keyword, options: [.caseInsensitive, .diacriticInsensitive]) != nil {
                        matched.append((raw, text))
                        if matched.count == limit { break }
                    }
                }
                if batch.count < pageSize { break }
            }
        } else {
            let batch = try fetchMessages(query: query, person: personFilter, limit: limit, offset: 0)
            matched = batch.map { ($0, Self.decodedText($0)) }
        }
        guard !matched.isEmpty else { return [] }

        let ids = matched.map(\.raw.id)
        let chatByMessage = try messageChats(for: ids)
        let chats = try loadChats(ids: Array(Set(chatByMessage.values)), handleMap: handleMap)
        let attachmentCounts = try attachmentCounts(for: ids)

        return matched.map { entry in
            buildRecord(raw: entry.raw, text: entry.text, handleMap: handleMap,
                        chatByMessage: chatByMessage, chats: chats,
                        attachmentCounts: attachmentCounts)
        }
    }

    // MARK: - Chats

    public func chats(limit: Int) throws -> [ChatSummary] {
        guard limit > 0 else { return [] }
        let handleMap = try loadHandles()
        let rows = try db.query(
            """
            SELECT c.ROWID, c.chat_identifier, c.display_name, c.style,
                   COUNT(cmj.message_id), MAX((CASE WHEN ABS(m.date) < 100000000000 THEN m.date * 1000000000 ELSE m.date END))
            FROM chat c
            LEFT JOIN chat_message_join cmj ON cmj.chat_id = c.ROWID
            LEFT JOIN message m ON m.ROWID = cmj.message_id
            GROUP BY c.ROWID
            ORDER BY MAX((CASE WHEN ABS(m.date) < 100000000000 THEN m.date * 1000000000 ELSE m.date END)) DESC, c.ROWID DESC
            LIMIT ?
            """,
            parameters: [.integer(Int64(limit))])
        var summaries: [ChatSummary] = []
        let chatIDs = rows.compactMap { $0.integer(at: 0) }
        let chats = try loadChats(ids: chatIDs, handleMap: handleMap)
        for row in rows {
            guard let chatID = row.integer(at: 0) else { continue }
            let chat = chats[chatID]
            let name: String
            let participants: [String]
            let isGroup: Bool
            if let chat {
                name = chat.name
                participants = chat.participants
                isGroup = chat.isGroup
            } else {
                name = (row.string(at: 2) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                participants = []
                isGroup = (row.integer(at: 3) ?? 0) == 43
            }
            let resolvedName = name.isEmpty ? (row.string(at: 1) ?? "") : name
            summaries.append(ChatSummary(
                id: chatID,
                name: resolvedName,
                participants: participants,
                isGroup: isGroup,
                messageCount: Int(row.integer(at: 4) ?? 0),
                lastDate: row.integer(at: 5).map { AppleTime.date(fromAppleValue: $0) }))
        }
        return summaries
    }

    // MARK: - Private types

    private struct RawMessage {
        var id: Int64
        var text: String?
        var body: Data?
        var handleROWID: Int64?
        var dateValue: Int64
        var isFromMe: Bool
        var service: String?
        var associatedType: Int64?
        var cacheFlag: Int64?
        var handleString: String?
    }

    private struct LoadedChat {
        var name: String
        var participants: [String]
        var isGroup: Bool
    }

    private enum PersonFilter {
        case none
        case anyChats(Set<Int64>)
        case split(oneOnOne: Set<Int64>, groups: Set<Int64>, handles: Set<Int64>)
    }

    // MARK: - Fetching

    private func fetchMessages(query: MessageQuery, person: PersonFilter, limit: Int, offset: Int) throws -> [RawMessage] {
        var select = "SELECT m.ROWID, m.text, m.attributedBody, m.handle_id, m.date, m.is_from_me, m.service"
        var associatedIndex: Int?
        var cacheIndex: Int?
        var nextIndex = 7
        if hasAssociatedType {
            select += ", m.associated_message_type"
            associatedIndex = nextIndex
            nextIndex += 1
        }
        if hasCacheAttachments {
            select += ", m.cache_has_attachments"
            cacheIndex = nextIndex
            nextIndex += 1
        }
        let handleIndex = nextIndex
        select += ", h.id FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id"

        var sql = select + " WHERE 1 = 1"
        var params: [SQLite.Value] = []

        // Very old rows store seconds in `m.date`; normalize both scales to
        // nanoseconds so one bound covers them. Must match AppleTime's
        // seconds threshold (1e11).
        if let since = query.since {
            sql += " AND (CASE WHEN ABS(m.date) < 100000000000 THEN m.date * 1000000000 ELSE m.date END) >= ?"
            params.append(.integer(AppleTime.appleNanoseconds(from: since)))
        }
        if let until = query.until {
            sql += " AND (CASE WHEN ABS(m.date) < 100000000000 THEN m.date * 1000000000 ELSE m.date END) < ?"
            params.append(.integer(AppleTime.appleNanoseconds(from: until)))
        }
        if hasAssociatedType, !query.includeReactions {
            // Reactions are every non-plain row, including the 2000..3999 tapbacks.
            sql += " AND (m.associated_message_type IS NULL OR m.associated_message_type = 0)"
        }
        if let chat = query.chat?.trimmingCharacters(in: .whitespacesAndNewlines), !chat.isEmpty {
            sql += """
             AND EXISTS (SELECT 1 FROM chat_message_join cfilter
                         JOIN chat cfilter_chat ON cfilter_chat.ROWID = cfilter.chat_id
                         WHERE cfilter.message_id = m.ROWID
                         AND (cfilter_chat.display_name LIKE ? ESCAPE '\\'
                              OR cfilter_chat.chat_identifier LIKE ? ESCAPE '\\'))
            """
            let pattern = Self.likePattern(chat)
            params.append(.text(pattern))
            params.append(.text(pattern))
        }
        switch person {
        case .none:
            break
        case .anyChats(let ids):
            sql += " AND EXISTS (SELECT 1 FROM chat_message_join pjoin WHERE pjoin.message_id = m.ROWID"
            sql += " AND pjoin.chat_id IN " + inPlaceholders(ids, into: &params) + ")"
        case .split(let oneOnOne, let groups, let handles):
            var parts: [String] = []
            if !oneOnOne.isEmpty {
                parts.append("EXISTS (SELECT 1 FROM chat_message_join pjoin WHERE pjoin.message_id = m.ROWID"
                    + " AND pjoin.chat_id IN " + inPlaceholders(oneOnOne, into: &params) + ")")
            }
            if !groups.isEmpty, !handles.isEmpty {
                parts.append("(m.handle_id IN " + inPlaceholders(handles, into: &params)
                    + " AND EXISTS (SELECT 1 FROM chat_message_join pjoin WHERE pjoin.message_id = m.ROWID"
                    + " AND pjoin.chat_id IN " + inPlaceholders(groups, into: &params) + "))")
            }
            if parts.isEmpty { return [] }
            sql += " AND (" + parts.joined(separator: " OR ") + ")"
        }

        sql += " ORDER BY (CASE WHEN ABS(m.date) < 100000000000 THEN m.date * 1000000000 ELSE m.date END) DESC, m.ROWID DESC LIMIT ? OFFSET ?"
        params.append(.integer(Int64(limit)))
        params.append(.integer(Int64(offset)))

        return try db.query(sql, parameters: params).map { row in
            RawMessage(
                id: row.integer(at: 0) ?? 0,
                text: row.string(at: 1),
                body: row.data(at: 2),
                handleROWID: row.integer(at: 3),
                dateValue: row.integer(at: 4) ?? 0,
                isFromMe: (row.integer(at: 5) ?? 0) != 0,
                service: row.string(at: 6),
                associatedType: associatedIndex.flatMap { row.integer(at: $0) },
                cacheFlag: cacheIndex.flatMap { row.integer(at: $0) },
                handleString: row.string(at: handleIndex))
        }
    }

    private static func decodedText(_ raw: RawMessage) -> String {
        if let text = raw.text, !text.isEmpty { return text }
        if let body = raw.body, !body.isEmpty,
           let decoded = AttributedBody.text(from: body), !decoded.isEmpty
        {
            return decoded
        }
        return raw.text ?? ""
    }

    private func buildRecord(
        raw: RawMessage, text: String, handleMap: [Int64: String],
        chatByMessage: [Int64: Int64], chats: [Int64: LoadedChat],
        attachmentCounts: [Int64: Int]
    ) -> MessageRecord {
        let handleString = (raw.handleString ?? "").isEmpty ? nil : raw.handleString
        let sender: String
        if let handleString {
            sender = contacts.name(for: handleString) ?? handleString
        } else {
            sender = raw.isFromMe ? "me" : "Unknown"
        }
        var chatName: String?
        var isGroup = false
        if let chatID = chatByMessage[raw.id], let chat = chats[chatID] {
            chatName = chat.name
            isGroup = chat.isGroup
        }
        let attachmentCount: Int
        if hasAttachmentJoin {
            attachmentCount = attachmentCounts[raw.id] ?? 0
        } else if hasCacheAttachments, (raw.cacheFlag ?? 0) != 0 {
            attachmentCount = 1
        } else {
            attachmentCount = 0
        }
        return MessageRecord(
            id: raw.id,
            date: AppleTime.date(fromAppleValue: raw.dateValue),
            isFromMe: raw.isFromMe,
            handle: raw.isFromMe ? nil : handleString,
            sender: sender,
            chat: chatName,
            isGroup: isGroup,
            text: text,
            attachmentCount: attachmentCount,
            service: raw.service)
    }

    // MARK: - Lookups

    /// All handle rows: ROWID to raw handle id.
    private func loadHandles() throws -> [Int64: String] {
        var out: [Int64: String] = [:]
        for row in try db.query("SELECT ROWID, id FROM handle") {
            if let rowID = row.integer(at: 0), let id = row.string(at: 1) {
                out[rowID] = id
            }
        }
        return out
    }

    /// Resolve a person query to handle ROWIDs.
    ///
    /// A query that looks like a handle (contains "@", or is all digits with
    /// at least 4 digits after stripping spaces and "+-().") matches raw
    /// handles directly: case-insensitive substring for emails,
    /// digits-contains for phones. Anything else is a name and matches only
    /// handles belonging to contacts from `contacts.handles(matching:)` —
    /// there is no raw-handle substring or digits fallback, so "Al" never
    /// matches "Sal Patel" and "Channel 4" never matches a phone number.
    private func resolveHandles(matching raw: String, handleMap: [Int64: String]) -> Set<Int64> {
        let query = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return [] }
        if Self.isHandleLike(query) {
            let lowered = query.lowercased()
            let queryDigits = ContactBook.digitsOnly(query)
            var out = Set<Int64>()
            for (rowID, handleID) in handleMap {
                let trimmed = handleID.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.contains("@") {
                    if trimmed.lowercased().contains(lowered) { out.insert(rowID) }
                } else {
                    let digits = ContactBook.digitsOnly(trimmed)
                    if !digits.isEmpty, !queryDigits.isEmpty, digits.contains(queryDigits) {
                        out.insert(rowID)
                    }
                }
            }
            return out
        }
        var phoneKeys = Set<String>()
        var emailKeys = Set<String>()
        var exactKeys = Set<String>()
        for handle in contacts.handles(matching: query) {
            let trimmed = handle.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            if trimmed.contains("@") {
                emailKeys.insert(trimmed.lowercased())
            } else if let key = ContactBook.phoneKey(trimmed) {
                phoneKeys.insert(key)
            } else {
                exactKeys.insert(trimmed.lowercased())
            }
        }
        guard !phoneKeys.isEmpty || !emailKeys.isEmpty || !exactKeys.isEmpty else { return [] }
        var out = Set<Int64>()
        for (rowID, handleID) in handleMap {
            let trimmed = handleID.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.contains("@") {
                if emailKeys.contains(trimmed.lowercased()) { out.insert(rowID) }
            } else if let key = ContactBook.phoneKey(trimmed) {
                if phoneKeys.contains(key) { out.insert(rowID) }
            } else if exactKeys.contains(trimmed.lowercased()) {
                out.insert(rowID)
            }
        }
        return out
    }

    /// True when the query should match raw handles rather than contact names.
    private static func isHandleLike(_ query: String) -> Bool {
        if query.contains("@") { return true }
        let stripped = query.filter { !($0.isWhitespace || "+-().".contains($0)) }
        // Three digits so short codes (911, 611) count as handles.
        return stripped.count >= 3 && stripped.allSatisfy(\.isWholeNumber)
    }

    private func chatsContaining(handles: Set<Int64>) throws -> Set<Int64> {
        var params: [SQLite.Value] = []
        let rows = try db.query(
            "SELECT DISTINCT chat_id FROM chat_handle_join WHERE handle_id IN "
                + inPlaceholders(handles, into: &params),
            parameters: params)
        return Set(rows.compactMap { $0.integer(at: 0) })
    }

    private func loadChats(ids: [Int64], handleMap: [Int64: String]) throws -> [Int64: LoadedChat] {
        guard !ids.isEmpty else { return [:] }
        var params: [SQLite.Value] = []
        var infos: [Int64: (identifier: String, displayName: String, style: Int64)] = [:]
        for row in try db.query(
            "SELECT ROWID, chat_identifier, display_name, style FROM chat WHERE ROWID IN "
                + inPlaceholders(Set(ids), into: &params),
            parameters: params)
        {
            if let chatID = row.integer(at: 0) {
                infos[chatID] = (row.string(at: 1) ?? "", row.string(at: 2) ?? "", row.integer(at: 3) ?? 0)
            }
        }
        var joinParams: [SQLite.Value] = []
        let joinRows = try db.query(
            "SELECT chat_id, handle_id FROM chat_handle_join WHERE chat_id IN "
                + inPlaceholders(Set(ids), into: &joinParams)
                + " ORDER BY chat_id, handle_id",
            parameters: joinParams)
        var members: [Int64: [Int64]] = [:]
        for row in joinRows {
            if let chatID = row.integer(at: 0), let handleID = row.integer(at: 1) {
                members[chatID, default: []].append(handleID)
            }
        }
        var out: [Int64: LoadedChat] = [:]
        for chatID in ids {
            let info = infos[chatID]
            let handleIDs = members[chatID] ?? []
            let handleStrings = handleIDs.compactMap { handleMap[$0] }
            let participants = handleStrings.map { contacts.name(for: $0) ?? $0 }
            let displayName = (info?.displayName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let name = displayName.isEmpty ? participants.joined(separator: ", ") : displayName
            out[chatID] = LoadedChat(
                name: name,
                participants: participants,
                isGroup: (info?.style ?? 0) == 43 || handleStrings.count > 1)
        }
        return out
    }

    private func messageChats(for messageIDs: [Int64]) throws -> [Int64: Int64] {
        guard !messageIDs.isEmpty else { return [:] }
        var params: [SQLite.Value] = []
        let rows = try db.query(
            "SELECT message_id, chat_id FROM chat_message_join WHERE message_id IN "
                + inPlaceholders(Set(messageIDs), into: &params)
                + " ORDER BY message_id, chat_id",
            parameters: params)
        var out: [Int64: Int64] = [:]
        for row in rows {
            if let messageID = row.integer(at: 0), let chatID = row.integer(at: 1),
               out[messageID] == nil
            {
                out[messageID] = chatID
            }
        }
        return out
    }

    private func attachmentCounts(for messageIDs: [Int64]) throws -> [Int64: Int] {
        guard hasAttachmentJoin, !messageIDs.isEmpty else { return [:] }
        var params: [SQLite.Value] = []
        let rows = try db.query(
            "SELECT message_id, COUNT(*) FROM message_attachment_join WHERE message_id IN "
                + inPlaceholders(Set(messageIDs), into: &params)
                + " GROUP BY message_id",
            parameters: params)
        var out: [Int64: Int] = [:]
        for row in rows {
            if let messageID = row.integer(at: 0), let count = row.integer(at: 1) {
                out[messageID] = Int(count)
            }
        }
        return out
    }

    // MARK: - Schema helpers

    private static func messageColumnNames(_ db: SQLite) throws -> Set<String> {
        var names = Set<String>()
        for row in try db.query("PRAGMA table_info(message)") {
            if let name = row.string(at: 1) { names.insert(name.lowercased()) }
        }
        return names
    }

    private static func likePattern(_ string: String) -> String {
        let escaped = string
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "%", with: "\\%")
            .replacingOccurrences(of: "_", with: "\\_")
        return "%" + escaped + "%"
    }

    private func inPlaceholders(_ ids: Set<Int64>, into params: inout [SQLite.Value]) -> String {
        let sorted = ids.sorted()
        params.append(contentsOf: sorted.map { SQLite.Value.integer($0) })
        return "(" + sorted.map { _ in "?" }.joined(separator: ", ") + ")"
    }
}
