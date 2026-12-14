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
                    let index = arm.source == nil
                        ? "message_idx_date" : "chat_message_join_idx_message_date_id_chat_id"
                    XCTAssertTrue(plan.contains(index), "\(context)\n\(plan)")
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
        let whole = db.sql.statement(for: MessageArm(source: nil, scale: .nanoseconds),
                                     query: MessageQuery(), after: nil, limit: 1_000_000)
        let sinceSteps = try Fixtures.vmSteps(at: url, nano.sql, nano.parameters)
        let wholeSteps = try Fixtures.vmSteps(at: url, whole.sql, whole.parameters)
        XCTAssertLessThan(sinceSteps * 20, wholeSteps)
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
            let chats = Set(try db.plan(query, handleMap: db.loadHandles()).compactMap(\.source?.chatID))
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
        let statements = [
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
        for statement in statements { try Fixtures.exec(db, statement) }
        return url
    }
}
