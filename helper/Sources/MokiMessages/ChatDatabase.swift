import Foundation

/// Read-only view of `~/Library/Messages/chat.db` with contact-name mapping.
///
/// Opens the database strictly read-only (see `SQLite`) and never writes
/// anywhere. All filters combine with AND; results are newest-first.
public final class ChatDatabase {
    public static let defaultURL: URL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Messages/chat.db")

    /// Largest page a keyword search reads from one arm. attributedBody
    /// cannot be LIKE'd, so keyword matching happens here, page by page.
    static let keywordPageSize = 2000
    /// Smallest first page an arm of a many-chat merge reads, so rare
    /// keywords do not cost a query per handful of rows.
    static let minimumArmPage = 16

    let db: SQLite
    let url: URL
    private let contacts: ContactBook
    public private(set) var openedImmutable: Bool = false

    /// Builds each arm's page query.
    let sql: MessageSQL
    // Attachment schema facts, read by ChatDatabase+Attachments.swift.
    let hasAttachmentJoin: Bool
    let hasAttachmentTable: Bool
    let attachmentColumns: AttachmentColumns
    /// Attachment bytes live under `<this database's directory>/Attachments`.
    let attachmentStore: AttachmentStore
    /// Some rows store message.date in seconds (pre-2017 history).
    let hasSecondsScaleDates: Bool

    #if DEBUG
    /// Message rows fetched by every arm so far; tests use it to prove
    /// each row is read at most once.
    private(set) var rowsFetched = 0
    #endif

    public init(url: URL = ChatDatabase.defaultURL, contacts: ContactBook = .empty) throws {
        let connection = try SQLite(path: url.path)
        self.db = connection
        self.url = url
        self.contacts = contacts
        self.openedImmutable = connection.openedImmutable
        self.attachmentStore = AttachmentStore(databaseDirectory: url.deletingLastPathComponent())
        let columns = try Self.columnNames("message", connection)
        let attachmentColumnNames = try Self.columnNames("attachment", connection)
        self.attachmentColumns = AttachmentColumns(
            filename: attachmentColumnNames.contains("filename"),
            transferName: attachmentColumnNames.contains("transfer_name"),
            mimeType: attachmentColumnNames.contains("mime_type"),
            uti: attachmentColumnNames.contains("uti"),
            totalBytes: attachmentColumnNames.contains("total_bytes"))
        self.hasAttachmentJoin = try connection.tableExists("message_attachment_join")
        self.hasAttachmentTable = try connection.tableExists("attachment")
        self.sql = MessageSQL(
            hasAssociatedType: columns.contains("associated_message_type"),
            hasCacheAttachments: columns.contains("cache_has_attachments"),
            hasJoinMessageDate: try Self.columnNames("chat_message_join", connection)
                .contains("message_date"),
            hasJoinMessageIDIndex: try !connection.query("""
                SELECT 1 FROM pragma_index_list('chat_message_join') AS list,
                              pragma_index_info(list.name) AS info
                WHERE info.seqno = 0 AND info.name = 'message_id' LIMIT 1
                """).isEmpty,
            hasAttachmentJoin: self.hasAttachmentJoin)
        self.hasSecondsScaleDates = try !connection.query(
            "SELECT 1 FROM message WHERE date > 0 AND date < ? LIMIT 1",
            parameters: [.integer(AppleTime.secondsThreshold)]).isEmpty
    }

    // MARK: - Search

    public func search(_ query: MessageQuery) throws -> [MessageRecord] {
        try search(query, profiler: nil)
    }

    /// `search`, timing each phase into `profiler` when one is given.
    /// "plan" is inclusive of "person.resolve", "chats.containing",
    /// "person.chats" and "chats.filter", which it calls.
    func search(_ query: MessageQuery, profiler: SearchProfiler?) throws -> [MessageRecord] {
        let limit = max(0, query.limit)
        guard limit > 0 else { return [] }
        let handleMap = try profiler.measure("handles.load") { try loadHandles() }
        profiler?.add("handles.load", milliseconds: 0, count: handleMap.count)
        let arms = try profiler.measure("plan") { try plan(query, handleMap: handleMap, profiler: profiler) }
        let trimmedKeyword = query.keyword?.trimmingCharacters(in: .whitespacesAndNewlines)
        let keyword = trimmedKeyword?.isEmpty == false ? trimmedKeyword : nil

        let matched = try collect(query, arms: arms, keyword: keyword, limit: limit, profiler: profiler)
        guard !matched.isEmpty else { return [] }

        let ids = matched.map(\.raw.id)
        let (chatByMessage, chats) = try profiler.measure("records.chats") {
            let chatByMessage = try messageChats(for: ids)
            return (chatByMessage, try loadChats(ids: Array(Set(chatByMessage.values)), handleMap: handleMap))
        }
        let loadedAttachments = try profiler.measure("records.attachments") {
            try loadAttachments(for: ids)
        }

        return profiler.measure("records.build", count: matched.count) {
            matched.map { entry in
                buildRecord(raw: entry.raw, text: entry.text, handleMap: handleMap,
                            chatByMessage: chatByMessage, chats: chats,
                            loadedAttachments: loadedAttachments)
            }
        }
    }

    /// The arms `search` reads, in the order it reads them: one per source
    /// in scope (see `sources(for:handleMap:profiler:)`) for each date
    /// scale the database holds, nanoseconds before seconds. Empty when the
    /// person or chat filter matches nothing.
    func plan(
        _ query: MessageQuery, handleMap: [Int64: String], profiler: SearchProfiler? = nil
    ) throws -> [MessageArm] {
        let sources = try sources(for: query, handleMap: handleMap, profiler: profiler)
        let scales: [DateScale] = hasSecondsScaleDates ? [.nanoseconds, .seconds] : [.both]
        return scales.flatMap { scale in sources.map { MessageArm(source: $0, scale: scale) } }
    }

    // MARK: - Chats

    public func chats(limit: Int) throws -> [ChatSummary] {
        guard limit > 0 else { return [] }
        let handleMap = try loadHandles()
        // Raw MAX(m.date): seconds-scale rows are all pre-2017 and smaller
        // than any nanosecond value, so raw order is newest-first in practice.
        let rows = try db.query(
            """
            SELECT c.ROWID, c.chat_identifier, c.display_name, c.style,
                   COUNT(cmj.message_id), MAX(m.date)
            FROM chat c
            LEFT JOIN chat_message_join cmj ON cmj.chat_id = c.ROWID
            LEFT JOIN message m ON m.ROWID = cmj.message_id
            GROUP BY c.ROWID
            ORDER BY MAX(m.date) DESC, c.ROWID DESC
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
        /// The raw value the arm is ordered by (`message_date` or `date`).
        var orderDate: Int64

        /// Newest-first order: (date, id) descending.
        func isNewer(than other: RawMessage) -> Bool {
            (orderDate, id) > (other.orderDate, other.id)
        }
    }

    private struct LoadedChat {
        var name: String
        var participants: [String]
        var isGroup: Bool
    }

    /// The person's chats, and how their group chats are read.
    private struct PersonScope {
        /// Every chat the person is in, by chat id. Without
        /// `includeGroups`, a group chat reads only the person's own
        /// messages (`senders`).
        var chats: [ChatSource]
        /// Handles whose own messages stand in for the group chats: one
        /// arm per handle on message_idx_handle instead of one arm per
        /// group walking the whole group. Empty with `includeGroups` or
        /// when the person is in no group.
        var senders: [Int64]

        /// One-to-one chats per chat (so my side of them comes too), then
        /// the person's own messages in their current group chats, per
        /// handle. A message filed in both kinds comes twice; `collect`
        /// dedupes by id.
        var sources: [ArmSource] {
            guard !senders.isEmpty else { return chats.map(ArmSource.chat) }
            let groups = Set(chats.filter { $0.senders != nil }.map(\.chatID))
            return chats.filter { $0.senders == nil }.map(ArmSource.chat)
                + senders.map { .sender(handle: $0, chats: groups) }
        }
    }

    /// What the person and chat filters narrow the search to: the whole
    /// table with neither, else the arms that cover the matching messages.
    /// With both, the person's chats are read per chat and kept only when
    /// the chat filter names them.
    private func sources(
        for query: MessageQuery, handleMap: [Int64: String], profiler: SearchProfiler?
    ) throws -> [ArmSource] {
        switch (try personScope(query, handleMap: handleMap, profiler: profiler),
                try chatIDs(matching: query.chat, profiler: profiler)) {
        case (nil, nil):
            return [.everything]
        case let (person?, nil):
            return person.sources
        case let (nil, ids?):
            return ids.sorted().map { .chat(ChatSource(chatID: $0, senders: nil)) }
        case let (person?, ids?):
            return person.chats.filter { ids.contains($0.chatID) }.map(ArmSource.chat)
        }
    }

    /// The chats the person filter reads; nil without a person filter.
    private func personScope(
        _ query: MessageQuery, handleMap: [Int64: String], profiler: SearchProfiler?
    ) throws -> PersonScope? {
        guard let person = Self.nonEmpty(query.person) else { return nil }
        let wanted = try profiler.measure("person.resolve") {
            try resolveHandles(matching: person, handleMap: handleMap)
        }
        guard !wanted.isEmpty else { return PersonScope(chats: [], senders: []) }
        let containing = try profiler.measure("chats.containing") { try chatsContaining(handles: wanted).sorted() }
        if query.includeGroups {
            return PersonScope(chats: containing.map { ChatSource(chatID: $0, senders: nil) }, senders: [])
        }
        let chats = try profiler.measure("person.chats") { try loadChats(ids: containing, handleMap: handleMap) }
        let sources = containing.map { ChatSource(chatID: $0, senders: chats[$0]?.isGroup == true ? wanted : nil) }
        let inGroups = sources.contains { $0.senders != nil }
        return PersonScope(chats: sources, senders: inGroups ? wanted.sorted() : [])
    }

    /// Chats whose display name or identifier contains `chat`; nil without
    /// a chat filter.
    private func chatIDs(matching chat: String?, profiler: SearchProfiler?) throws -> Set<Int64>? {
        guard let chat = Self.nonEmpty(chat) else { return nil }
        let pattern = Self.likePattern(chat)
        return try profiler.measure("chats.filter") { Set(try db.query(
            "SELECT ROWID FROM chat WHERE display_name LIKE ? ESCAPE '\\' OR chat_identifier LIKE ? ESCAPE '\\'",
            parameters: [.text(pattern), .text(pattern)]).compactMap { $0.integer(at: 0) }) }
    }

    private static func nonEmpty(_ string: String?) -> String? {
        let trimmed = string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }

    // MARK: - Fetching

    /// One arm's keyset pager: a buffer of rows newest-first, refilled from
    /// the arm's own cursor only once it drains, so no row is read twice.
    private struct ArmReader {
        let arm: MessageArm
        var buffer: [RawMessage] = []
        var next = 0
        var cursor: Cursor?
        var exhausted = false
        var pageSize: Int
        let maxPageSize: Int

        var head: RawMessage? { next < buffer.count ? buffer[next] : nil }
        var needsPage: Bool { head == nil && !exhausted }
    }

    /// Newest-first matches, up to `limit`. Arms of one scale are k-way
    /// merged on (date, id); the next scale is read only once every arm of
    /// the one before is exhausted, since all its rows sort below.
    private func collect(
        _ query: MessageQuery, arms: [MessageArm], keyword: String?, limit: Int, profiler: SearchProfiler?
    ) throws -> [(raw: RawMessage, text: String)] {
        let maxPageSize = keyword == nil ? limit : Self.keywordPageSize
        let matcher = keyword.map(KeywordMatcher.init)
        var matched: [(raw: RawMessage, text: String)] = []
        // A message filed in two of the chats arrives once per chat.
        var seen = Set<Int64>()
        for scale in DateScale.allCases where matched.count < limit {
            let stage = arms.filter { $0.scale == scale }
            guard !stage.isEmpty else { continue }
            // Each arm starts with its share of the page and doubles as it
            // drains, so a merge over many chats reads about one page up front.
            let firstPage = max(min(limit, Self.minimumArmPage), min(limit, maxPageSize) / stage.count)
            var readers = stage.map { ArmReader(arm: $0, pageSize: firstPage, maxPageSize: maxPageSize) }
            while matched.count < limit, let raw = try popNewest(&readers, query: query, profiler: profiler) {
                guard seen.insert(raw.id).inserted else { continue }
                guard case .text(let text) = text(of: raw, matching: matcher, profiler: profiler) else { continue }
                if let matcher, !profiler.measure("keyword.match", count: 1, { matcher.matches(text) }) { continue }
                matched.append((raw, text))
            }
        }
        return matched
    }

    /// Takes the newest head across the readers, paging any drained one.
    private func popNewest(
        _ readers: inout [ArmReader], query: MessageQuery, profiler: SearchProfiler?
    ) throws -> RawMessage? {
        var newest: Int?
        for index in readers.indices {
            if readers[index].needsPage { try fetchPage(&readers[index], query: query, profiler: profiler) }
            guard let head = readers[index].head else { continue }
            if let current = newest, let best = readers[current].head, !head.isNewer(than: best) { continue }
            newest = index
        }
        guard let newest else { return nil }
        defer { readers[newest].next += 1 }
        return readers[newest].head
    }

    private func fetchPage(_ reader: inout ArmReader, query: MessageQuery, profiler: SearchProfiler?) throws {
        let statement = sql.statement(for: reader.arm, query: query, after: reader.cursor, limit: reader.pageSize)
        let rows = try profiler.measureArm(Self.label(reader.arm), explain: { try explain(statement) }) {
            try runMessages(statement)
        }
        #if DEBUG
        rowsFetched += rows.count
        #endif
        reader.buffer = rows
        reader.next = 0
        reader.exhausted = rows.count < reader.pageSize
        if let last = rows.last { reader.cursor = Cursor(date: last.orderDate, id: last.id) }
        reader.pageSize = min(reader.pageSize * 2, reader.maxPageSize)
    }

    private func runMessages(_ statement: (sql: String, parameters: [SQLite.Value])) throws -> [RawMessage] {
        try db.query(statement.sql, parameters: statement.parameters).map { row in
            RawMessage(
                id: row.integer(at: 0) ?? 0,
                text: row.string(at: 1),
                body: row.data(at: 2),
                handleROWID: row.integer(at: 3),
                dateValue: row.integer(at: 4) ?? 0,
                isFromMe: (row.integer(at: 5) ?? 0) != 0,
                service: row.string(at: 6),
                associatedType: row.integer(at: 7),
                cacheFlag: row.integer(at: 8),
                handleString: row.string(at: 9),
                orderDate: row.integer(at: 10) ?? 0)
        }
    }

    /// "chat <ROWID> · <scale>", "handle <ROWID> · <scale>" or
    /// "all · <scale>": ROWIDs only, never names or handles.
    static func label(_ arm: MessageArm) -> String {
        let source: String
        switch arm.source {
        case .everything: source = "all"
        case .chat(let chat): source = "chat \(chat.chatID)"
        case .sender(let handle, _): source = "handle \(handle)"
        }
        return source + " · \(arm.scale)"
    }

    /// EXPLAIN QUERY PLAN detail lines for one statement.
    private func explain(_ statement: (sql: String, parameters: [SQLite.Value])) throws -> [String] {
        try db.query("EXPLAIN QUERY PLAN " + statement.sql, parameters: statement.parameters)
            .compactMap { $0.string(at: 3) }
    }

    /// A row's text, or proof that it cannot hold the keyword.
    private enum RowText {
        case text(String)
        /// The keyword prefilter ruled the attributedBody out undecoded.
        case cannotMatch
    }

    /// The text column, cleaned as `AttributedBody` cleans decoded text,
    /// when that leaves any; else the decoded attributedBody; else "".
    /// `.cannotMatch` when `matcher` shows, without decoding, that the
    /// attributedBody cannot hold the keyword.
    private func text(of raw: RawMessage, matching matcher: KeywordMatcher?, profiler: SearchProfiler?) -> RowText {
        if let column = raw.text.map(Self.cleanedText), !column.isEmpty { return .text(column) }
        guard let body = raw.body, !body.isEmpty else { return .text("") }
        if let matcher, !profiler.measure("decode.prefilter", count: 1, { matcher.mayMatch(attributedBody: body) }) {
            profiler.count("decode.skipped", 1)
            return .cannotMatch
        }
        profiler.recordDecode(bytes: body.count)
        return .text(profiler.measure("decode", count: 1) { AttributedBody.text(from: body) } ?? "")
    }

    /// The text column with attachment placeholders (U+FFFC) removed and
    /// surrounding whitespace trimmed, exactly as `AttributedBody` cleans
    /// what it decodes; untouched (and uncopied) when there is neither.
    static func cleanedText(_ text: String) -> String {
        var cleaned = text
        if cleaned.utf8.contains(0xEF), cleaned.unicodeScalars.contains("\u{FFFC}") {
            cleaned = cleaned.replacingOccurrences(of: "\u{FFFC}", with: "")
        }
        guard let first = cleaned.unicodeScalars.first, let last = cleaned.unicodeScalars.last else { return "" }
        let space = CharacterSet.whitespacesAndNewlines
        guard space.contains(first) || space.contains(last) else { return cleaned }
        return cleaned.trimmingCharacters(in: space)
    }

    private func buildRecord(
        raw: RawMessage, text: String, handleMap: [Int64: String],
        chatByMessage: [Int64: Int64], chats: [Int64: LoadedChat],
        loadedAttachments: LoadedAttachments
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
        let attachments = loadedAttachments.infos[raw.id] ?? []
        let attachmentCount: Int
        if let fallbackCounts = loadedAttachments.fallbackCounts {
            attachmentCount = fallbackCounts[raw.id] ?? 0
        } else if hasAttachmentJoin {
            attachmentCount = attachments.count
        } else if sql.hasCacheAttachments, (raw.cacheFlag ?? 0) != 0 {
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
            attachments: attachments,
            service: raw.service)
    }

    // MARK: - Lookups

    /// All handle rows: ROWID to raw handle id.
    func loadHandles() throws -> [Int64: String] {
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
    /// handles belonging to contacts from `contacts.resolve(person:)` (which
    /// throws `ambiguousPerson` when the best tier names several people) —
    /// there is no raw-handle substring or digits fallback, so "Al" never
    /// matches "Sal Patel" and "Channel 4" never matches a phone number.
    private func resolveHandles(matching raw: String, handleMap: [Int64: String]) throws -> Set<Int64> {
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
        for handle in try contacts.resolve(person: query).flatMap(\.handles) {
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


    // MARK: - Schema helpers

    private static func columnNames(_ table: String, _ db: SQLite) throws -> Set<String> {
        var names = Set<String>()
        for row in try db.query("PRAGMA table_info(\(table))") {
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

}

// MARK: - Arms

/// One chat a scoped search reads; `senders` limits it to messages from
/// those handles (a person's own messages in a group chat).
struct ChatSource: Equatable {
    var chatID: Int64
    var senders: Set<Int64>?
}

/// Which slice of the date column an arm reads. Pre-2017 rows store
/// seconds and later rows nanoseconds; every seconds value sorts below
/// every nanosecond one, so reading the cases in order is newest-first.
enum DateScale: CaseIterable {
    /// The database has no seconds rows: one unsplit range.
    case both
    case nanoseconds
    case seconds
}

/// What one arm reads.
enum ArmSource: Equatable {
    /// The whole message table, on message_idx_date.
    case everything
    /// One chat, on chat_message_join's (chat_id, message_date,
    /// message_id) index.
    case chat(ChatSource)
    /// The messages one handle sent in `chats` (the person's current group
    /// chats), on message_idx_handle (handle_id, date), each checked
    /// against chat_message_join by message id. Messages in groups the
    /// person left, and deleted messages, which keep their message row but
    /// lose their chat_message_join row, are not read.
    case sender(handle: Int64, chats: Set<Int64>)
}

/// One index range `search` walks newest-first: one source on one date
/// scale.
struct MessageArm: Equatable {
    var source: ArmSource
    var scale: DateScale

    var chatID: Int64? {
        if case .chat(let chat) = source { return chat.chatID }
        return nil
    }
}

/// Keyset position: the last row an arm returned, in (date, id) DESC order.
struct Cursor: Equatable {
    var date: Int64
    var id: Int64
}

/// Builds one arm's page query. Every condition on the ordering column is
/// a plain range on the raw value, so SQLite walks one index range in
/// order and stops at LIMIT: no CASE, OFFSET or sort.
struct MessageSQL {
    let hasAssociatedType: Bool
    let hasCacheAttachments: Bool
    /// chat_message_join carries a copy of message.date (modern macOS).
    let hasJoinMessageDate: Bool
    /// chat_message_join has an index led by message_id
    /// (chat_message_join_idx_message_id_only in the real chat.db).
    let hasJoinMessageIDIndex: Bool
    /// message_attachment_join exists, for the attachmentsOnly filter.
    let hasAttachmentJoin: Bool

    func statement(
        for arm: MessageArm, query: MessageQuery, after cursor: Cursor?, limit: Int
    ) -> (sql: String, parameters: [SQLite.Value]) {
        var params: [SQLite.Value] = []
        let from = source(arm.source, into: &params)
        var sql = "SELECT m.ROWID, m.text, m.attributedBody, m.handle_id, m.date, m.is_from_me, m.service"
        sql += hasAssociatedType ? ", m.associated_message_type" : ", NULL"
        sql += hasCacheAttachments ? ", m.cache_has_attachments" : ", NULL"
        sql += ", h.id, \(from.date) " + from.sql
        sql += Self.dateBounds(arm.scale, since: query.since, until: query.until,
                               column: from.date, into: &params)
        if let cursor {
            sql += Self.olderThan(cursor, date: from.date, id: from.id, into: &params)
        }
        if hasAssociatedType, !query.includeReactions {
            // Reactions are every non-plain row, including the 2000..3999 tapbacks.
            sql += " AND COALESCE(m.associated_message_type, 0) = 0"
        }
        if query.attachmentsOnly {
            // In SQL, in every arm, so an arm's page holds only matches:
            // the join when there is one, else the cache flag Messages
            // maintains. With neither there is nothing to match on.
            if hasAttachmentJoin {
                sql += " AND EXISTS (SELECT 1 FROM message_attachment_join maj"
                    + " WHERE maj.message_id = m.ROWID)"
            } else if hasCacheAttachments {
                sql += " AND COALESCE(m.cache_has_attachments, 0) = 1"
            } else {
                sql += " AND 1 = 0"
            }
        }
        sql += " ORDER BY \(from.date) DESC, \(from.id) DESC LIMIT ?"
        params.append(.integer(Int64(limit)))
        return (sql, params)
    }

    /// FROM and WHERE for an arm's source, and the columns it orders by. A
    /// chat with the date copy walks chat_message_join's (chat_id,
    /// message_date, message_id) index; a sender walks (handle_id, date),
    /// with a correlated chat_message_join lookup per row.
    private func source(
        _ source: ArmSource, into params: inout [SQLite.Value]
    ) -> (sql: String, date: String, id: String) {
        let messages = "FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id"
        let chat: ChatSource
        switch source {
        case .everything:
            return (messages + " WHERE 1 = 1", "m.date", "m.ROWID")
        case .sender(let handle, let chats):
            params.append(.integer(handle))
            // Left to itself SQLite probes the (chat_id, message_id) key once
            // per group per row; with the message_id index, the unary +
            // makes it one seek per row, about 40x less for 185 groups.
            let chatID = hasJoinMessageIDIndex ? "+j.chat_id" : "j.chat_id"
            let filed = " AND EXISTS (SELECT 1 FROM chat_message_join j WHERE j.message_id = m.ROWID"
                + " AND \(chatID) IN " + inPlaceholders(chats, into: &params) + ")"
            return (messages + " WHERE m.handle_id = ?" + filed, "m.date", "m.ROWID")
        case .chat(let only):
            chat = only
        }
        var sql = "FROM chat_message_join cmj JOIN message m ON m.ROWID = cmj.message_id"
        sql += " LEFT JOIN handle h ON h.ROWID = m.handle_id WHERE cmj.chat_id = ?"
        params.append(.integer(chat.chatID))
        if let senders = chat.senders {
            sql += " AND m.handle_id IN " + inPlaceholders(senders, into: &params)
        }
        return hasJoinMessageDate
            ? (sql, "cmj.message_date", "cmj.message_id")
            : (sql, "m.date", "m.ROWID")
    }

    /// `[lower, upper)` on one scale's column, in that scale's units.
    private static func dateBounds(
        _ scale: DateScale, since: Date?, until: Date?, column: String,
        into params: inout [SQLite.Value]
    ) -> String {
        let (lower, upper) = range(scale, since: since, until: until)
        var sql = ""
        if let lower {
            sql += " AND \(column) >= ?"
            params.append(.integer(lower))
        }
        if let upper {
            sql += " AND \(column) < ?"
            params.append(.integer(upper))
        }
        return sql
    }

    /// Tight bounds for one scale: the nanosecond range starts at the
    /// threshold, the seconds range ends there.
    static func range(_ scale: DateScale, since: Date?, until: Date?) -> (lower: Int64?, upper: Int64?) {
        let threshold = AppleTime.secondsThreshold
        let nanoseconds = { (date: Date) in AppleTime.appleNanoseconds(from: date) }
        switch scale {
        case .both:
            return (since.map(nanoseconds), until.map(nanoseconds))
        case .nanoseconds:
            return (max(since.map(nanoseconds) ?? threshold, threshold), until.map(nanoseconds))
        case .seconds:
            return (since.map(appleSeconds), min(until.map(appleSeconds) ?? threshold, threshold))
        }
    }

    /// A bound on the seconds scale. Rounded up: integer seconds satisfy
    /// `v >= t` and `v < t` exactly when they do against `ceil(t)`.
    private static func appleSeconds(from date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 - AppleTime.epochOffset).rounded(.up))
    }

    /// Rows after the cursor in (date, id) DESC order. The range keeps the
    /// index walk; the unindexed (+) residual only breaks date ties.
    private static func olderThan(
        _ cursor: Cursor, date: String, id: String, into params: inout [SQLite.Value]
    ) -> String {
        params += [.integer(cursor.date), .integer(cursor.date), .integer(cursor.id)]
        return " AND \(date) <= ? AND (+\(date) < ? OR +\(id) < ?)"
    }
}

/// `(?, ?, …)` for `ids`, appending them sorted to `params`.
func inPlaceholders(_ ids: Set<Int64>, into params: inout [SQLite.Value]) -> String {
    let sorted = ids.sorted()
    params.append(contentsOf: sorted.map { SQLite.Value.integer($0) })
    return "(" + sorted.map { _ in "?" }.joined(separator: ", ") + ")"
}
