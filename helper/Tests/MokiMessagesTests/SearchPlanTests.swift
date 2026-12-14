import Foundation
import SQLite3
import XCTest
@testable import MokiMessages

/// Search against a chat.db with the real one's indexes, built twice: all
/// nanosecond dates, and with the oldest rows on the seconds scale. Every
/// arm `search` plans walks one index range in order, and paging and
/// merging read each row at most once.
final class SearchPlanTests: XCTestCase {
    static let messageCount = 12_000
    /// Chats 1...50 are one-to-one with handle N; chat 51 is a group of
    /// handles 1, 2, 3. Message i lives in chat (i % 51) + 1.
    static let directChats = 50
    static let groupChat: Int64 = 51
    /// Message 51 (chat 1) is also filed in the group chat, to prove dedupe.
    static let duplicatedMessage: Int64 = 51
    /// In the mixed fixture, messages 1...secondsRows store seconds.
    static let secondsRows = 2_000

    /// Built once, lazily, for the whole class.
    private static let uniform: Result<URL, any Error> = Result { try build(secondsRows: 0) }
    private static let mixed: Result<URL, any Error> = Result { try build(secondsRows: secondsRows) }

    private let sam = ContactBook(contacts: [Contact(name: "Sam Rivera", handles: ["+10000000001"])])

    override class func tearDown() {
        for fixture in [uniform, mixed] {
            if let url = try? fixture.get() {
                try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
            }
        }
        super.tearDown()
    }

    // MARK: - Plans

    func testEveryArmWalksOneIndexRangeWithoutSortOffsetOrCase() throws {
        for (name, url) in try Self.fixtures() {
            let db = try open(url)
            let handleMap = try db.loadHandles()
            let cursor = Cursor(date: Fixtures.appleNS(offset: -100), id: 11_900)
            let queries: [(String, MessageQuery, Cursor?)] = [
                ("plain", MessageQuery(limit: 50), nil),
                ("plain bounded", MessageQuery(since: Self.date(ofMessage: 1_000),
                                               until: Self.date(ofMessage: 11_000), limit: 50), nil),
                ("plain since", MessageQuery(since: Self.date(ofMessage: 1_000), limit: 50), nil),
                ("plain until", MessageQuery(until: Self.date(ofMessage: 11_000), limit: 50), nil),
                ("plain page 2", MessageQuery(keyword: "x", limit: 50), cursor),
                ("person", MessageQuery(person: "Sam Rivera", limit: 50), nil),
                ("person groups", MessageQuery(person: "Sam Rivera", includeGroups: true, limit: 50), nil),
                ("person bounded page 2", MessageQuery(person: "Sam Rivera", keyword: "x",
                                                       since: Self.date(ofMessage: 1_000),
                                                       until: Self.date(ofMessage: 11_000), limit: 50), cursor),
                ("chat", MessageQuery(chat: "Group", limit: 50), nil),
                ("chats", MessageQuery(keyword: "x", chat: "iMessage;-;", limit: 50), cursor),
            ]
            for (label, query, cursor) in queries {
                let arms = try db.plan(query, handleMap: handleMap)
                XCTAssertFalse(arms.isEmpty, "\(name) \(label)")
                let scales = Set(arms.map(\.scale))
                XCTAssertEqual(scales, name == "mixed" ? [.nanoseconds, .seconds] : [.both], "\(name) \(label)")
                for arm in arms {
                    let (sql, params) = db.sql.statement(for: arm, query: query, after: cursor, limit: 50)
                    let context = "\(name) \(label) \(arm): \(sql)"
                    XCTAssertFalse(sql.uppercased().contains("OFFSET"), context)
                    XCTAssertFalse(sql.uppercased().contains("CASE"), context)
                    let plan = try explain(url, sql, params)
                    XCTAssertFalse(plan.contains("TEMP B-TREE"), "\(context)\n\(plan)")
                    XCTAssertFalse(plan.contains("MULTI-INDEX OR"), "\(context)\n\(plan)")
                    XCTAssertTrue(plan.contains(Self.index(for: arm)), "\(context)\n\(plan)")
                }
            }
        }
    }

    func testSinceOnlyWalksOnlyItsOwnScaleRange() throws {
        let url = try Self.mixed.get()
        let db = try open(url)
        let since = Self.date(ofMessage: 11_900)
        let query = MessageQuery(since: since, limit: 50)
        let arms = try db.plan(query, handleMap: db.loadHandles())
        XCTAssertEqual(arms.map(\.scale), [.nanoseconds, .seconds])

        let nano = db.sql.statement(for: arms[0], query: query, after: nil, limit: 1_000_000)
        let seconds = db.sql.statement(for: arms[1], query: query, after: nil, limit: 1_000_000)
        // A single range per arm: no residual on the other scale.
        XCTAssertFalse(nano.sql.contains("+"), nano.sql)
        XCTAssertFalse(seconds.sql.contains("+"), seconds.sql)
        let sinceNanoseconds = AppleTime.appleNanoseconds(from: since)
        XCTAssertTrue(nano.parameters.contains {
            if case .integer(sinceNanoseconds) = $0 { return true } else { return false }
        })
        XCTAssertTrue(try explain(url, nano.sql, nano.parameters)
            .contains("USING INDEX message_idx_date (date>?)"))
        XCTAssertTrue(try explain(url, seconds.sql, seconds.parameters)
            .contains("USING INDEX message_idx_date (date>? AND date<?)"))

        // The walk is proportional to the 101 rows since, not the 10,000
        // nanosecond rows a seconds-scale lower bound would cover.
        let whole = db.sql.statement(for: MessageArm(source: .everything, scale: .nanoseconds),
                                     query: MessageQuery(), after: nil, limit: 1_000_000)
        let sinceSteps = try Fixtures.vmSteps(at: url, nano.sql, nano.parameters)
        let wholeSteps = try Fixtures.vmSteps(at: url, whole.sql, whole.parameters)
        XCTAssertLessThan(sinceSteps * 20, wholeSteps)
    }

    func testPersonReadsOneToOneChatsAndOwnMessagesPerHandle() throws {
        for (name, url) in try Self.fixtures() {
            let db = try open(url)
            let handleMap = try db.loadHandles()
            let scales: [DateScale] = name == "mixed" ? [.nanoseconds, .seconds] : [.both]

            // Sam's 1:1 chat per chat; the group only through Sam's handle.
            let own = try db.plan(MessageQuery(person: "Sam Rivera"), handleMap: handleMap)
            XCTAssertEqual(own, scales.flatMap { scale in
                [MessageArm(source: .chat(ChatSource(chatID: 1, senders: nil)), scale: scale),
                 MessageArm(source: .sender(handle: 1, chats: [Self.groupChat]), scale: scale)]
            }, name)
            // With groups, every chat stays its own arm.
            let groups = try db.plan(MessageQuery(person: "Sam Rivera", includeGroups: true), handleMap: handleMap)
            XCTAssertEqual(groups.map(\.chatID), scales.flatMap { _ in [1, Self.groupChat] }, name)
            // With a chat filter, the group is read per chat, Sam's messages only.
            let filtered = try db.plan(MessageQuery(person: "Sam Rivera", chat: "Group"), handleMap: handleMap)
            XCTAssertEqual(filtered.map(\.source), scales.map { _ in .chat(ChatSource(chatID: Self.groupChat, senders: [1])) }, name)

            let cursor = Cursor(date: Fixtures.appleNS(offset: -100), id: 11_900)
            let query = MessageQuery(person: "Sam Rivera", since: Self.date(ofMessage: 500), limit: 3)
            for arm in own + groups {
                let (sql, params) = db.sql.statement(for: arm, query: query, after: cursor, limit: 3)
                let plan = try explain(url, sql, params)
                let context = "\(name) \(arm)\n\(plan)"
                XCTAssertFalse(plan.contains("TEMP B-TREE"), context)
                XCTAssertFalse(plan.contains("MULTI-INDEX OR"), context)
                // A single range: the equality prefix plus the date bounds.
                switch arm.source {
                case .sender:
                    XCTAssertTrue(plan.contains("USING INDEX message_idx_handle (handle_id=? AND date"), context)
                    // Driven from the handle index; filed in one of the
                    // person's groups is one message_id seek per row.
                    XCTAssertTrue(plan.hasPrefix("SEARCH m USING INDEX message_idx_handle"), context)
                    XCTAssertTrue(plan.contains("CORRELATED SCALAR SUBQUERY") || plan.contains("SEARCH j EXISTS"), context)
                    XCTAssertTrue(plan.contains("SEARCH j USING INDEX chat_message_join_idx_message_id_only (message_id=?)")
                                  || plan.contains("SEARCH j EXISTS USING INDEX chat_message_join_idx_message_id_only"),
                                  context)
                case .chat:
                    XCTAssertTrue(plan.contains(
                        "INDEX chat_message_join_idx_message_date_id_chat_id (chat_id=? AND message_date"), context)
                case .everything:
                    XCTFail(context)
                }
            }
        }
    }

    /// A person with four handles in 189 chats, 185 of them groups (the
    /// real profile's shape): eight arms without groups, 189 with.
    func testManyGroupPersonPlansOneArmPerHandleAndSameResults() throws {
        let built = try Self.buildManyGroups()
        defer { try? FileManager.default.removeItem(at: built.url.deletingLastPathComponent()) }
        let rameen = ContactBook(contacts: [Contact(name: "Rameen", handles: built.handles)])
        let db = try ChatDatabase(url: built.url, contacts: rameen)
        let handleMap = try db.loadHandles()

        let own = try db.plan(MessageQuery(person: "Rameen"), handleMap: handleMap)
        XCTAssertEqual(own.count, 8)
        let senders = own.compactMap { arm -> Set<Int64>? in
            if case .sender(_, let chats) = arm.source { chats } else { nil }
        }
        XCTAssertEqual(senders, Array(repeating: Set(5...189), count: 4), "his current groups only")
        let groups = try db.plan(MessageQuery(person: "Rameen", includeGroups: true), handleMap: handleMap)
        XCTAssertEqual(groups.count, 189)

        let found = try db.search(MessageQuery(person: "Rameen", limit: 1_000_000))
        XCTAssertEqual(found.map(\.id), built.expectedOwn)
        XCTAssertEqual(found.map(\.id), try Self.bruteForceOwn(built.url, handles: 1...4))
        XCTAssertFalse(found.contains { built.notHis.contains($0.id) })
        let everything = try db.search(MessageQuery(person: "Rameen", includeGroups: true, limit: 1_000_000))
        XCTAssertEqual(everything.map(\.id), built.expectedWithGroups)
        XCTAssertFalse(everything.contains { built.notHis.contains($0.id) })
        let newest = try db.search(MessageQuery(person: "Rameen", limit: 3))
        XCTAssertEqual(newest.map(\.id), Array(built.expectedOwn.prefix(3)))
    }

    // MARK: - Correctness

    func testDateBoundsAcrossTheScaleBoundary() throws {
        let db = try open(try Self.mixed.get())
        let since = try db.search(MessageQuery(since: Self.date(ofMessage: 1_500), limit: 1_000_000))
        XCTAssertEqual(since.map(\.id), Self.ids(1_500...Self.messageCount))

        let window = try db.search(MessageQuery(
            since: Self.date(ofMessage: 1_500), until: Self.date(ofMessage: 2_500), limit: 1_000_000))
        XCTAssertEqual(window.map(\.id), Self.ids(1_500...2_499))
        XCTAssertEqual(window.last?.date, Self.date(ofMessage: 1_500))
        XCTAssertEqual(window.first?.date, Self.date(ofMessage: 2_499))

        let until = try db.search(MessageQuery(until: Self.date(ofMessage: 2_001), limit: 50))
        XCTAssertEqual(until.map(\.id), Self.ids(1_951...2_000))

        // The seconds arm is read only once the nanosecond arm runs dry.
        let fresh = try open(try Self.mixed.get())
        XCTAssertEqual(try fresh.search(MessageQuery(since: Self.date(ofMessage: 1_500), limit: 10)).count, 10)
        XCTAssertEqual(fresh.rowsFetched, 10)
    }

    func testChatScopedKeywordMergeReadsEachRowOnce() throws {
        let directRows = (1...Self.messageCount).filter { $0 % 51 != 50 }.count
        let samRows = (1...Self.messageCount).filter { $0 % 51 == 0 || $0 % 51 == 50 }.count + 1
        for (name, url) in try Self.fixtures() {
            // A keyword nobody said reads every row of the 50 chats, once.
            let db = try open(url)
            let query = MessageQuery(keyword: "zebra", chat: "iMessage;-;", limit: 50)
            let chats = Set(try db.plan(query, handleMap: db.loadHandles()).compactMap(\.chatID))
            XCTAssertEqual(chats.count, Self.directChats, name)
            XCTAssertEqual(try db.search(query), [], name)
            XCTAssertEqual(db.rowsFetched, directRows, name)

            // Same for a person with their group chats.
            let groups = try open(url)
            XCTAssertEqual(try groups.search(MessageQuery(
                person: "Sam Rivera", keyword: "zebra", includeGroups: true, limit: 50)), [], name)
            XCTAssertEqual(groups.rowsFetched, samRows, name)

            // A keyword that matches stops early, newest-first across chats.
            let some = try open(url)
            let found = try some.search(MessageQuery(keyword: "number", chat: "iMessage;-;", limit: 500))
            let expected = (1...Self.messageCount).reversed().filter { $0 % 51 != 50 }.prefix(500)
            XCTAssertEqual(found.map(\.id), expected.map(Int64.init), name)
            // About one page up front, not a page per chat.
            XCTAssertLessThan(some.rowsFetched, directRows / 4, name)
        }
    }

    func testKeywordPagesAcrossKeysetBoundariesNewestFirst() throws {
        for (name, url) in try Self.fixtures() {
            let db = try open(url)
            // "number 1" matches more than one 2000-row page holds; in the
            // mixed fixture the last ~1000 matches are seconds-scale rows.
            let found = try db.search(MessageQuery(keyword: "number 1", limit: 3000))
            let expected = (1...Self.messageCount).reversed().filter { String($0).hasPrefix("1") }.prefix(3000)
            XCTAssertEqual(found.map(\.id), expected.map(Int64.init), name)
            XCTAssertTrue(found.allSatisfy { $0.text.contains("number 1") }, name)
        }
    }

    func testPersonMergesChatsAndDedupes() throws {
        for (name, url) in try Self.fixtures() {
            let db = try open(url)
            let all = try db.search(MessageQuery(person: "Sam Rivera", includeGroups: true, limit: 1_000_000))
            let direct = (1...Self.messageCount).filter { $0 % 51 == 0 }.count
            let group = (1...Self.messageCount).filter { $0 % 51 == 50 }.count
            XCTAssertEqual(all.count, direct + group, name)
            XCTAssertEqual(Set(all.map(\.id)).count, all.count, name)
            XCTAssertEqual(all.map(\.id), all.map(\.id).sorted(by: >), name)

            // Without groups: the 1:1 chat plus only Sam's own group messages.
            let own = try db.search(MessageQuery(person: "Sam Rivera", limit: 1_000_000))
            let ownGroup = (1...Self.messageCount).filter { $0 % 51 == 50 && $0 % 3 == 0 }.count
            XCTAssertEqual(own.count, direct + ownGroup, name)
            XCTAssertEqual(own.map(\.id), own.map(\.id).sorted(by: >), name)
        }
    }

    // MARK: - Helpers

    private static func fixtures() throws -> [(String, URL)] {
        [("uniform", try uniform.get()), ("mixed", try mixed.get())]
    }

    private static func index(for arm: MessageArm) -> String {
        switch arm.source {
        case .everything: return "message_idx_date"
        case .chat: return "chat_message_join_idx_message_date_id_chat_id"
        case .sender: return "message_idx_handle"
        }
    }

    private func open(_ url: URL) throws -> ChatDatabase {
        try ChatDatabase(url: url, contacts: sam)
    }

    /// Message i is `messageCount - i` seconds before the base date.
    private static func date(ofMessage i: Int) -> Date {
        Fixtures.date(offset: -Double(messageCount - i))
    }

    /// Newest-first ids.
    private static func ids(_ range: ClosedRange<Int>) -> [Int64] {
        range.reversed().map(Int64.init)
    }

    private func explain(_ url: URL, _ sql: String, _ params: [SQLite.Value]) throws -> String {
        let reader = try SQLite(path: url.path)
        return try reader.query("EXPLAIN QUERY PLAN " + sql, parameters: params)
            .compactMap { $0.string(at: 3) }
            .joined(separator: "\n")
    }

    /// Rameen (handles 1...4) has a 1:1 chat per handle (chats 1...4) and
    /// is in groups 5...189 alongside two of handles 5...20; group 190 is
    /// without him. Every chat holds six messages, one of them mine; in a
    /// 1:1 chat mine carries his handle, as the real chat.db does. Message
    /// 1 is also filed in group 5. `notHis` are two of his messages that
    /// no person search returns: one in group 191, which he has left, and
    /// one deleted (no chat_message_join row).
    private static func buildManyGroups() throws -> (
        url: URL, handles: [String], expectedOwn: [Int64], expectedWithGroups: [Int64], notHis: Set<Int64>
    ) {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-groups-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("chat.db", isDirectory: false)
        let db = try Fixtures.openWritable(at: url)
        defer { _ = sqlite3_close(db) }
        for statement in schema { try Fixtures.exec(db, statement) }
        try Fixtures.exec(db, "BEGIN")
        let phone = { (handle: Int64) in String(format: "+1222%07d", handle) }
        for handle in Int64(1)...20 {
            try Fixtures.run(db, "INSERT INTO handle VALUES (?, ?, 'iMessage')", [.integer(handle), .text(phone(handle))])
        }
        var id: Int64 = 0
        let insertMessage = { (handle: Int64, chat: Int64?) in
            id += 1
            try Fixtures.run(db, """
                INSERT INTO message (ROWID, guid, text, handle_id, date, is_from_me, service,
                                     associated_message_type, cache_has_attachments)
                VALUES (?, ?, ?, ?, ?, ?, 'iMessage', 0, 0)
                """, [.integer(id), .text("g\(id)"), .text("message \(id)"), .integer(handle),
                      .integer(Fixtures.appleNS(offset: Double(id))), .integer(handle == 0 ? 1 : 0)])
            guard let chat else { return }
            try Fixtures.run(db, "INSERT INTO chat_message_join VALUES (?, ?, ?)",
                             [.integer(chat), .integer(id), .integer(Fixtures.appleNS(offset: Double(id)))])
        }
        var members: [Int64: [Int64]] = [:]
        for chat in Int64(1)...191 {
            let group = chat > 4
            members[chat] = !group ? [chat] : [5 + chat % 16, 5 + (chat + 1) % 16] + (chat < 190 ? [1 + chat % 4] : [])
            try Fixtures.run(db, "INSERT INTO chat VALUES (?, ?, ?, ?)",
                             [.integer(chat), .text(group ? "chat\(chat)" : "iMessage;-;" + phone(chat)),
                              group ? .text("Group \(chat)") : .null, .integer(group ? 43 : 45)])
            for handle in members[chat]! {
                try Fixtures.run(db, "INSERT INTO chat_handle_join VALUES (?, ?)", [.integer(chat), .integer(handle)])
            }
        }
        var own: Set<Int64> = [], all: Set<Int64> = []
        for chat in Int64(1)...190 {
            let group = chat > 4
            let people = members[chat]!
            for slot in 0 ..< 6 {
                let mine = slot == 5
                let handle = mine ? (group ? 0 : chat) : people[slot % people.count]
                try insertMessage(handle, chat)
                guard chat < 190 else { continue }
                all.insert(id)
                if !group || (1...4).contains(handle) { own.insert(id) }
            }
        }
        try insertMessage(1, 191)
        let left = id
        try insertMessage(2, nil)
        let deleted = id
        try Fixtures.exec(db, "INSERT INTO chat_message_join SELECT 5, ROWID, date FROM message WHERE ROWID = 1")
        try Fixtures.exec(db, "COMMIT")
        for statement in indexes { try Fixtures.exec(db, statement) }
        return (url, (1...4).map { phone(Int64($0)) }, own.sorted(by: >), all.sorted(by: >), [left, deleted])
    }

    /// The person's messages by definition, newest first: everything in
    /// their one-to-one chats, plus what their handles sent in the groups
    /// they are in. Joins every row; no arms, cursors or merging.
    private static func bruteForceOwn(_ url: URL, handles: ClosedRange<Int64>) throws -> [Int64] {
        let list = handles.map(String.init).joined(separator: ", ")
        return try SQLite(path: url.path).query("""
            SELECT DISTINCT m.ROWID, m.date FROM message m
            JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
            JOIN chat c ON c.ROWID = cmj.chat_id
            WHERE cmj.chat_id IN (SELECT chat_id FROM chat_handle_join WHERE handle_id IN (\(list)))
              AND (c.style = 45 OR m.handle_id IN (\(list)))
            ORDER BY m.date DESC, m.ROWID DESC
            """).compactMap { $0.integer(at: 0) }
    }

    private static let schema = [
        "CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT)",
        "CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, display_name TEXT, style INTEGER)",
        """
        CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT,
                              attributedBody BLOB, handle_id INTEGER, date INTEGER,
                              is_from_me INTEGER, service TEXT,
                              associated_message_type INTEGER, cache_has_attachments INTEGER)
        """,
        """
        CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER,
                                        message_date INTEGER DEFAULT 0,
                                        PRIMARY KEY (chat_id, message_id))
        """,
        "CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER, UNIQUE (chat_id, handle_id))",
        "CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER)",
    ]

    /// The real chat.db's indexes, including message_idx_handle.
    private static let indexes = [
        "CREATE INDEX message_idx_date ON message(date)",
        "CREATE INDEX message_idx_handle ON message(handle_id, date)",
        """
        CREATE INDEX chat_message_join_idx_message_date_id_chat_id
        ON chat_message_join(chat_id, message_date, message_id)
        """,
        "CREATE INDEX chat_message_join_idx_message_id_only ON chat_message_join(message_id)",
        "CREATE INDEX chat_handle_join_idx_handle_id ON chat_handle_join(handle_id)",
        "CREATE INDEX message_attachment_join_idx_message_id ON message_attachment_join(message_id)",
    ]

    /// The real chat.db's tables and indexes, filled in one transaction.
    private static func build(secondsRows: Int) throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-plan-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("chat.db", isDirectory: false)
        let db = try Fixtures.openWritable(at: url)
        defer { _ = sqlite3_close(db) }
        let baseSeconds = Int64(Fixtures.baseDate.timeIntervalSince1970 - AppleTime.epochOffset)
        let baseNanoseconds = Fixtures.appleNS(offset: 0)
        let statements = schema + [
            "BEGIN",
            """
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < \(directChats))
            INSERT INTO handle (ROWID, id, service)
            SELECT i, printf('+1%010d', i), 'iMessage' FROM n
            """,
            """
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < \(directChats))
            INSERT INTO chat (ROWID, chat_identifier, display_name, style)
            SELECT i, printf('iMessage;-;+1%010d', i), NULL, 45 FROM n
            """,
            "INSERT INTO chat VALUES (\(groupChat), 'chat0000\(groupChat)', 'Group', 43)",
            """
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < \(directChats))
            INSERT INTO chat_handle_join (chat_id, handle_id) SELECT i, i FROM n
            """,
            "INSERT INTO chat_handle_join VALUES (\(groupChat), 1), (\(groupChat), 2), (\(groupChat), 3)",
            """
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < \(messageCount))
            INSERT INTO message (ROWID, guid, text, handle_id, date, is_from_me, service,
                                 associated_message_type, cache_has_attachments)
            SELECT i, 'g' || i, 'message number ' || i,
                   CASE WHEN i % 51 = 50 THEN 1 + i % 3 ELSE 1 + i % 51 END,
                   CASE WHEN i <= \(secondsRows) THEN \(baseSeconds) - (\(messageCount) - i)
                        ELSE \(baseNanoseconds) - (\(messageCount) - i) * 1000000000 END,
                   0, 'iMessage', 0, 0
            FROM n
            """,
            "INSERT INTO chat_message_join SELECT (ROWID % 51) + 1, ROWID, date FROM message",
            """
            INSERT INTO chat_message_join
            SELECT \(groupChat), ROWID, date FROM message WHERE ROWID = \(duplicatedMessage)
            """,
            "COMMIT",
        ] + indexes
        for statement in statements { try Fixtures.exec(db, statement) }
        return url
    }
}
