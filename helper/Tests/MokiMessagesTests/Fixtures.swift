import Foundation
import SQLite3
@testable import MokiMessages

/// Builds throwaway chat.db and AddressBook fixtures in a temp dir using a
/// separate writable sqlite3 connection. Production code only ever reads.
enum Fixtures {
    /// Fixed reference date; every fixture timestamp derives from it.
    static let baseDate = Date(timeIntervalSince1970: 1_780_000_000)

    static func date(offset seconds: TimeInterval) -> Date {
        baseDate.addingTimeInterval(seconds)
    }

    static func appleNS(offset seconds: TimeInterval) -> Int64 {
        AppleTime.appleNanoseconds(from: date(offset: seconds))
    }

    /// Minimal real-shaped typedstream blob carrying `string`, matching the
    /// layout `AttributedBody.text(from:)` parses.
    static func attributedBodyBlob(for string: String) -> Data {
        let utf8 = Array(string.utf8)
        precondition(utf8.count < 256, "fixture string too long")
        var bytes: [UInt8] = [0x04, 0x0B]
        bytes += Array("streamtyped".utf8)
        bytes += [0x81, 0xE8, 0x03, 0x84, 0x01, 0x40, 0x84, 0x84, 0x84]
        bytes += Array("NSAttributedString".utf8)
        bytes += [0x00, 0x84, 0x84]
        bytes += Array("NSObject".utf8)
        bytes += [0x00, 0x85, 0x92, 0x84, 0x84, 0x84]
        bytes += Array("NSString".utf8)
        bytes += [0x01, 0x94, 0x84, 0x01, 0x2B, UInt8(utf8.count)]
        bytes += utf8
        return Data(bytes)
    }

    struct ChatFixture {
        var dir: URL
        var dbURL: URL
    }

    /// chat.db with a 1:1 chat (Sam), a group chat (Sam + Pat), plain-text
    /// rows, one attributedBody-only row, one reaction row, and one
    /// attachment link.
    ///
    /// Message dates (offsets from base, newest last): m1 +0s, m2 +100s,
    /// m3 +200s, m4 +300s, m6 (reaction) +350s, m5 +400s.
    static func makeChatDB() throws -> ChatFixture {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("chat.db", isDirectory: false)
        let db = try openWritable(at: url)
        defer { _ = sqlite3_close(db) }
        try exec(db, "CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT)")
        try exec(db, "CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, display_name TEXT, style INTEGER)")
        try exec(db, """
            CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT,
                                  attributedBody BLOB, handle_id INTEGER, date INTEGER,
                                  is_from_me INTEGER, service TEXT,
                                  associated_message_type INTEGER, cache_has_attachments INTEGER)
            """)
        try exec(db, "CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER DEFAULT 0)")
        try exec(db, "CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER)")
        try exec(db, "CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER)")
        try exec(db, """
            CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, filename TEXT,
                                     uti TEXT, mime_type TEXT, transfer_name TEXT,
                                     total_bytes INTEGER)
            """)
        // Message 1's photo, under this fixture's Attachments root:
        // 16 bytes on disk, a deliberately wrong total_bytes of 999.
        let photoDir = dir.appendingPathComponent("Attachments/aa", isDirectory: true)
        try FileManager.default.createDirectory(at: photoDir, withIntermediateDirectories: true)
        let photoURL = photoDir.appendingPathComponent("photo.txt", isDirectory: false)
        try Data("hello attachment".utf8).write(to: photoURL)
        try run(db, """
            INSERT INTO attachment (ROWID, filename, uti, mime_type, transfer_name, total_bytes)
            VALUES (?, ?, ?, ?, ?, ?)
            """, [.integer(1), .text(photoURL.path), .text("public.text"),
                  .text("text/plain"), .null, .integer(999)])

        try run(db, "INSERT INTO handle (ROWID, id, service) VALUES (?, ?, ?)",
                [.integer(1), .text("+14155551234"), .text("iMessage")])
        try run(db, "INSERT INTO handle (ROWID, id, service) VALUES (?, ?, ?)",
                [.integer(2), .text("+14155559999"), .text("iMessage")])

        try run(db, "INSERT INTO chat (ROWID, chat_identifier, display_name, style) VALUES (?, ?, ?, ?)",
                [.integer(1), .text("iMessage;-;+14155551234"), .null, .integer(45)])
        try run(db, "INSERT INTO chat (ROWID, chat_identifier, display_name, style) VALUES (?, ?, ?, ?)",
                [.integer(2), .text("iMessage;+14155551234;+14155559999"), .text("Weekend Crew"), .integer(43)])
        try run(db, "INSERT INTO chat_handle_join (chat_id, handle_id) VALUES (?, ?)",
                [.integer(1), .integer(1)])
        try run(db, "INSERT INTO chat_handle_join (chat_id, handle_id) VALUES (?, ?)",
                [.integer(2), .integer(1)])
        try run(db, "INSERT INTO chat_handle_join (chat_id, handle_id) VALUES (?, ?)",
                [.integer(2), .integer(2)])

        try insertMessage(db, rowID: 1, guid: "m1", text: "Hey, are we still on for lunch?",
                          handleID: 1, offset: 0, isFromMe: 0, associatedType: 0, cacheAttachments: 1)
        try insertMessage(db, rowID: 2, guid: "m2", text: "Yes! See you at noon",
                          handleID: 0, offset: 100, isFromMe: 1, associatedType: 0, cacheAttachments: 0)
        try run(db, """
            INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date,
                                 is_from_me, service, associated_message_type, cache_has_attachments)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, [.integer(3), .text("m3"), .null,
                  .blob(attributedBodyBlob(for: "The Café menu looks great")),
                  .integer(1), .integer(appleNS(offset: 200)),
                  .integer(0), .text("iMessage"), .integer(0), .integer(0)])
        try insertMessage(db, rowID: 4, guid: "m4", text: "Heading to the trailhead now",
                          handleID: 1, offset: 300, isFromMe: 0, associatedType: 0, cacheAttachments: 0)
        try insertMessage(db, rowID: 5, guid: "m5", text: "Running late, start without me",
                          handleID: 2, offset: 400, isFromMe: 0, associatedType: 0, cacheAttachments: 0)
        try insertMessage(db, rowID: 6, guid: "m6",
                          text: "Loved \u{201C}Hey, are we still on for lunch?\u{201D}",
                          handleID: 1, offset: 350, isFromMe: 0, associatedType: 2001, cacheAttachments: 0)

        for (chat, message) in [(1, 1), (1, 2), (1, 3), (1, 6), (2, 4), (2, 5)] as [(Int64, Int64)] {
            try run(db, "INSERT INTO chat_message_join (chat_id, message_id) VALUES (?, ?)",
                    [.integer(chat), .integer(message)])
        }
        try run(db, "INSERT INTO message_attachment_join (message_id, attachment_id) VALUES (?, ?)",
                [.integer(1), .integer(1)])
        try syncMessageDates(db)
        return ChatFixture(dir: dir, dbURL: url)
    }

    /// Two handles where naive substring search confuses them: Al Green's
    /// phone vs sal@example.com (which contains "al"). One 1:1 chat and one
    /// message per handle; chat/message ROWIDs mirror handle ROWIDs.
    static func makePersonSearchDB() throws -> ChatFixture {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("chat.db", isDirectory: false)
        let db = try openWritable(at: url)
        defer { _ = sqlite3_close(db) }
        try exec(db, "CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT)")
        try exec(db, "CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, display_name TEXT, style INTEGER)")
        try exec(db, """
            CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT,
                                  attributedBody BLOB, handle_id INTEGER, date INTEGER,
                                  is_from_me INTEGER, service TEXT,
                                  associated_message_type INTEGER, cache_has_attachments INTEGER)
            """)
        try exec(db, "CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER DEFAULT 0)")
        try exec(db, "CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER)")
        try run(db, "INSERT INTO handle (ROWID, id, service) VALUES (?, ?, ?)",
                [.integer(1), .text("+10000000001"), .text("iMessage")])
        try run(db, "INSERT INTO handle (ROWID, id, service) VALUES (?, ?, ?)",
                [.integer(2), .text("sal@example.com"), .text("iMessage")])
        try run(db, "INSERT INTO chat (ROWID, chat_identifier, display_name, style) VALUES (?, ?, ?, ?)",
                [.integer(1), .text("iMessage;-;+10000000001"), .null, .integer(45)])
        try run(db, "INSERT INTO chat (ROWID, chat_identifier, display_name, style) VALUES (?, ?, ?, ?)",
                [.integer(2), .text("iMessage;-;sal@example.com"), .null, .integer(45)])
        try run(db, "INSERT INTO chat_handle_join (chat_id, handle_id) VALUES (?, ?)",
                [.integer(1), .integer(1)])
        try run(db, "INSERT INTO chat_handle_join (chat_id, handle_id) VALUES (?, ?)",
                [.integer(2), .integer(2)])
        try insertMessage(db, rowID: 1, guid: "al1", text: "hey from al",
                          handleID: 1, offset: 0, isFromMe: 0, associatedType: 0, cacheAttachments: 0)
        try insertMessage(db, rowID: 2, guid: "sal1", text: "hey from sal",
                          handleID: 2, offset: 100, isFromMe: 0, associatedType: 0, cacheAttachments: 0)
        try run(db, "INSERT INTO chat_message_join (chat_id, message_id) VALUES (?, ?)",
                [.integer(1), .integer(1)])
        try run(db, "INSERT INTO chat_message_join (chat_id, message_id) VALUES (?, ?)",
                [.integer(2), .integer(2)])
        try syncMessageDates(db)
        return ChatFixture(dir: dir, dbURL: url)
    }

    /// Messages on both date scales: id 1 stored seconds-scale at
    /// `date(offset: 400)`, id 2 stored nanoseconds-scale at
    /// `date(offset: 350)`. Search orders by the raw value, so this
    /// (unrealistically newer) seconds row sorts last.
    static func makeSecondsScaleDB() throws -> ChatFixture {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("chat.db", isDirectory: false)
        let db = try openWritable(at: url)
        defer { _ = sqlite3_close(db) }
        try exec(db, "CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT)")
        try exec(db, "CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, display_name TEXT, style INTEGER)")
        try exec(db, """
            CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT,
                                  attributedBody BLOB, handle_id INTEGER, date INTEGER,
                                  is_from_me INTEGER, service TEXT,
                                  associated_message_type INTEGER, cache_has_attachments INTEGER)
            """)
        try exec(db, "CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER DEFAULT 0)")
        try exec(db, "CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER)")
        try run(db, "INSERT INTO handle (ROWID, id, service) VALUES (?, ?, ?)",
                [.integer(1), .text("+10000000001"), .text("iMessage")])
        try run(db, "INSERT INTO chat (ROWID, chat_identifier, display_name, style) VALUES (?, ?, ?, ?)",
                [.integer(1), .text("iMessage;-;+10000000001"), .null, .integer(45)])
        try run(db, "INSERT INTO chat_handle_join (chat_id, handle_id) VALUES (?, ?)",
                [.integer(1), .integer(1)])
        let secondsDate = Int64((date(offset: 400).timeIntervalSince1970 - AppleTime.epochOffset))
        try run(db, """
            INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date,
                                 is_from_me, service, associated_message_type, cache_has_attachments)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, [.integer(1), .text("s1"), .text("seconds-scale row"), .null,
                  .integer(1), .integer(secondsDate),
                  .integer(0), .text("iMessage"), .integer(0), .integer(0)])
        try insertMessage(db, rowID: 2, guid: "n1", text: "nanoseconds-scale row",
                          handleID: 1, offset: 350, isFromMe: 0, associatedType: 0, cacheAttachments: 0)
        try run(db, "INSERT INTO chat_message_join (chat_id, message_id) VALUES (?, ?)",
                [.integer(1), .integer(1)])
        try run(db, "INSERT INTO chat_message_join (chat_id, message_id) VALUES (?, ?)",
                [.integer(1), .integer(2)])
        try syncMessageDates(db)
        return ChatFixture(dir: dir, dbURL: url)
    }

    struct AddressBookFixture {
        var dir: URL
        var root: URL
    }
    /// An AddressBook folder with the database at the top level (Sam) and a
    /// second database under `Sources/<uuid>/` (Jose, Acme, Sparky).
    static func makeAddressBook() throws -> AddressBookFixture {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-\(UUID().uuidString)", isDirectory: true)
        let root = dir.appendingPathComponent("AddressBook", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)

        let top = root.appendingPathComponent("AddressBook-v22.abcddb", isDirectory: false)
        let db = try openWritable(at: top)
        defer { _ = sqlite3_close(db) }
        try createAddressBookSchema(db)
        try run(db, "INSERT INTO ZABCDRECORD (Z_PK, ZFIRSTNAME, ZLASTNAME) VALUES (?, ?, ?)",
                [.integer(1), .text("Sam"), .text("Rivera")])
        try run(db, "INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZFULLNUMBER) VALUES (?, ?)",
                [.integer(1), .text("+1 (415) 555-1234")])

        let nested = root.appendingPathComponent("Sources/abc123", isDirectory: true)
        try FileManager.default.createDirectory(at: nested, withIntermediateDirectories: true)
        let nestedURL = nested.appendingPathComponent("AddressBook-v22.abcddb", isDirectory: false)
        let db2 = try openWritable(at: nestedURL)
        defer { _ = sqlite3_close(db2) }
        try createAddressBookSchema(db2)
        try run(db2, "INSERT INTO ZABCDRECORD (Z_PK, ZFIRSTNAME, ZLASTNAME) VALUES (?, ?, ?)",
                [.integer(1), .text("José"), .text("García")])
        try run(db2, "INSERT INTO ZABCDEMAILADDRESS (ZOWNER, ZADDRESS) VALUES (?, ?)",
                [.integer(1), .text("Jose.Garcia@Example.com")])
        try run(db2, "INSERT INTO ZABCDRECORD (Z_PK, ZORGANIZATION) VALUES (?, ?)",
                [.integer(2), .text("Acme Corp")])
        try run(db2, "INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZFULLNUMBER) VALUES (?, ?)",
                [.integer(2), .text("555-0199")])
        try run(db2, "INSERT INTO ZABCDRECORD (Z_PK, ZNICKNAME) VALUES (?, ?)",
                [.integer(3), .text("Sparky")])
        try run(db2, "INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZFULLNUMBER) VALUES (?, ?)",
                [.integer(3), .text("+14155550000")])
        return AddressBookFixture(dir: dir, root: root)
    }

    // MARK: - Profiles

    /// Sends `query` through `handler` as an encoded `AgentRequest.profile`,
    /// as the agent receives it; nil when the reply is not a profile.
    static func profile(_ handler: AgentHandler, _ query: MessageQuery) -> SearchProfile? {
        guard let request = try? WireCoding.encoder.encode(AgentRequest.profile(query)),
              case .profile(let profile) = handler.handle(request)
        else { return nil }
        return profile
    }

    // MARK: - Writable sqlite helpers (tests only)

    /// chat.db mirrors `message.date` into `chat_message_join.message_date`.
    static func syncMessageDates(_ db: OpaquePointer) throws {
        try exec(db, """
            UPDATE chat_message_join
            SET message_date = (SELECT date FROM message WHERE message.ROWID = chat_message_join.message_id)
            """)
    }

    static func openWritable(at url: URL) throws -> OpaquePointer {
        var db: OpaquePointer?
        let rc: Int32 = url.path.withCString { sqlite3_open($0, &db) }
        guard rc == SQLITE_OK, let db else {
            throw NSError(domain: "Fixtures", code: Int(rc),
                          userInfo: [NSLocalizedDescriptionKey: "could not create fixture db"])
        }
        return db
    }

    static func exec(_ db: OpaquePointer, _ sql: String) throws {
        var err: UnsafeMutablePointer<CChar>?
        let rc: Int32 = sql.withCString { sqlite3_exec(db, $0, nil, nil, &err) }
        defer { sqlite3_free(err) }
        if rc != SQLITE_OK {
            let message = err.map { String(cString: $0) } ?? "sqlite error \(rc)"
            throw NSError(domain: "Fixtures", code: Int(rc),
                          userInfo: [NSLocalizedDescriptionKey: message])
        }
    }

    static func run(_ db: OpaquePointer, _ sql: String, _ params: [SQLite.Value] = []) throws {
        let stmt = try prepare(db, sql, params)
        defer { _ = sqlite3_finalize(stmt) }
        let rc = sqlite3_step(stmt)
        guard rc == SQLITE_DONE || rc == SQLITE_ROW else { throw fixtureError(db, "step failed: \(sql)") }
    }

    /// Runs a read to completion on its own read-only connection and
    /// returns the VM steps it took: a deterministic measure of how much
    /// of an index the query walked.
    static func vmSteps(at url: URL, _ sql: String, _ params: [SQLite.Value]) throws -> Int32 {
        var db: OpaquePointer?
        let rc: Int32 = url.path.withCString { sqlite3_open_v2($0, &db, SQLITE_OPEN_READONLY, nil) }
        guard rc == SQLITE_OK, let db else {
            throw NSError(domain: "Fixtures", code: Int(rc),
                          userInfo: [NSLocalizedDescriptionKey: "could not open fixture db"])
        }
        defer { _ = sqlite3_close(db) }
        let stmt = try prepare(db, sql, params)
        defer { _ = sqlite3_finalize(stmt) }
        while sqlite3_step(stmt) == SQLITE_ROW {}
        return sqlite3_stmt_status(stmt, SQLITE_STMTSTATUS_VM_STEP, 0)
    }

    private static func prepare(
        _ db: OpaquePointer, _ sql: String, _ params: [SQLite.Value]
    ) throws -> OpaquePointer {
        var stmt: OpaquePointer?
        guard sql.withCString({ sqlite3_prepare_v2(db, $0, -1, &stmt, nil) }) == SQLITE_OK,
              let stmt
        else {
            throw fixtureError(db, "prepare failed: \(sql)")
        }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (offset, param) in params.enumerated() {
            let index = Int32(offset + 1)
            let rc: Int32
            switch param {
            case .null:
                rc = sqlite3_bind_null(stmt, index)
            case .integer(let v):
                rc = sqlite3_bind_int64(stmt, index, v)
            case .real(let v):
                rc = sqlite3_bind_double(stmt, index, v)
            case .text(let s):
                rc = s.withCString { sqlite3_bind_text(stmt, index, $0, -1, transient) }
            case .blob(let d):
                rc = d.withUnsafeBytes {
                    sqlite3_bind_blob(stmt, index, $0.baseAddress, Int32($0.count), transient)
                }
            }
            guard rc == SQLITE_OK else {
                _ = sqlite3_finalize(stmt)
                throw fixtureError(db, "bind failed")
            }
        }
        return stmt
    }

    private static func insertMessage(
        _ db: OpaquePointer, rowID: Int64, guid: String, text: String,
        handleID: Int64, offset seconds: TimeInterval, isFromMe: Int64,
        associatedType: Int64, cacheAttachments: Int64
    ) throws {
        try run(db, """
            INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date,
                                 is_from_me, service, associated_message_type, cache_has_attachments)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, [.integer(rowID), .text(guid), .text(text), .null,
                  .integer(handleID), .integer(appleNS(offset: seconds)),
                  .integer(isFromMe), .text("iMessage"),
                  .integer(associatedType), .integer(cacheAttachments)])
    }

    private static func createAddressBookSchema(_ db: OpaquePointer) throws {
        try exec(db, """
            CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME TEXT,
                                      ZLASTNAME TEXT, ZNICKNAME TEXT, ZORGANIZATION TEXT)
            """)
        try exec(db, "CREATE TABLE ZABCDPHONENUMBER (ZOWNER INTEGER, ZFULLNUMBER TEXT)")
        try exec(db, "CREATE TABLE ZABCDEMAILADDRESS (ZOWNER INTEGER, ZADDRESS TEXT)")
    }

    private static func fixtureError(_ db: OpaquePointer, _ what: String) -> Error {
        let message: String
        if let ptr = sqlite3_errmsg(db) {
            message = "\(what): \(String(cString: ptr))"
        } else {
            message = what
        }
        return NSError(domain: "Fixtures", code: -1,
                       userInfo: [NSLocalizedDescriptionKey: message])
    }
}
