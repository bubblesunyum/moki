import Foundation
import SQLite3
import XCTest
@testable import MokiMessages

final class ChatDatabaseTests: XCTestCase {
    private var chat: Fixtures.ChatFixture!
    private var addressBook: Fixtures.AddressBookFixture!
    private var contacts: ContactBook!
    private var db: ChatDatabase!

    override func setUpWithError() throws {
        chat = try Fixtures.makeChatDB()
        addressBook = try Fixtures.makeAddressBook()
        contacts = try ContactBook.load(roots: [addressBook.root])
        db = try ChatDatabase(url: chat.dbURL, contacts: contacts)
        addTeardownBlock { [chat, addressBook] in
            if let chat { try? FileManager.default.removeItem(at: chat.dir) }
            if let addressBook { try? FileManager.default.removeItem(at: addressBook.dir) }
        }
    }

    func testSearchAllExcludesReactionsByDefaultNewestFirst() throws {
        let results = try db.search(MessageQuery())
        XCTAssertEqual(results.map(\.id), [5, 4, 3, 2, 1])
        XCTAssertEqual(results.first?.sender, "+14155559999")
        XCTAssertEqual(results.first?.chat, "Weekend Crew")
        XCTAssertTrue(results.first?.isGroup ?? false)
    }

    func testReactionsIncludedWithFlag() throws {
        let results = try db.search(MessageQuery(includeReactions: true))
        XCTAssertEqual(results.map(\.id), [5, 6, 4, 3, 2, 1])
        XCTAssertEqual(results.first(where: { $0.id == 6 })?.text,
                       "Loved \u{201C}Hey, are we still on for lunch?\u{201D}")
    }

    func testPersonByNameFindsOneToOnePlusOwnGroupMessages() throws {
        let results = try db.search(MessageQuery(person: "sam"))
        // 1:1 chat with Sam (including my own reply) plus what Sam sent in groups.
        XCTAssertEqual(results.map(\.id), [4, 3, 2, 1])
        XCTAssertEqual(results.first(where: { $0.id == 4 })?.sender, "Sam Rivera")
        XCTAssertEqual(results.first(where: { $0.id == 2 })?.sender, "me")
        XCTAssertNil(results.first(where: { $0.id == 2 })?.handle)
        XCTAssertEqual(results.first(where: { $0.id == 1 })?.handle, "+14155551234")
        XCTAssertEqual(results.first(where: { $0.id == 1 })?.attachmentCount, 1)
        XCTAssertEqual(results.first(where: { $0.id == 2 })?.attachmentCount, 0)
    }

    func testPersonByRawNumberFragmentWithoutContacts() throws {
        let bare = try ChatDatabase(url: chat.dbURL, contacts: .empty)
        let results = try bare.search(MessageQuery(person: "+14155551234"))
        XCTAssertEqual(results.map(\.id), [4, 3, 2, 1])
    }

    func testPersonIncludeGroupsReturnsEverythingInSharedChats() throws {
        let results = try db.search(MessageQuery(person: "Sam Rivera", includeGroups: true))
        XCTAssertEqual(results.map(\.id), [5, 4, 3, 2, 1])
    }

    func testPersonWithNoMatchReturnsEmpty() throws {
        XCTAssertEqual(try db.search(MessageQuery(person: "Nobody Here")).count, 0)
    }

    func testKeywordMatchesAttributedBodyOnlyTextCaseAndDiacriticInsensitively() throws {
        let results = try db.search(MessageQuery(keyword: "CAFE"))
        XCTAssertEqual(results.map(\.id), [3])
        XCTAssertEqual(results.first?.text, "The Café menu looks great")
    }

    func testKeywordLimitsAndStaysNewestFirst() throws {
        let results = try db.search(MessageQuery(keyword: "e", limit: 2))
        XCTAssertEqual(results.map(\.id), [5, 4])
    }

    func testSinceUntilBoundsAreInclusiveLowerExclusiveUpper() throws {
        let results = try db.search(MessageQuery(
            since: Fixtures.date(offset: 300), until: Fixtures.date(offset: 400)))
        XCTAssertEqual(results.map(\.id), [4])
    }

    func testChatFilterMatchesDisplayName() throws {
        let results = try db.search(MessageQuery(chat: "weekend"))
        XCTAssertEqual(results.map(\.id), [5, 4])
    }

    func testLimitCapsNewestFirst() throws {
        let results = try db.search(MessageQuery(limit: 2))
        XCTAssertEqual(results.map(\.id), [5, 4])
    }

    func testChatsOrderingAndNames() throws {
        let summaries = try db.chats(limit: 10)
        XCTAssertEqual(summaries.map(\.id), [2, 1])
        let group = summaries[0]
        XCTAssertEqual(group.name, "Weekend Crew")
        XCTAssertTrue(group.isGroup)
        XCTAssertEqual(group.participants, ["Sam Rivera", "+14155559999"])
        XCTAssertEqual(group.messageCount, 2)
        XCTAssertEqual(group.lastDate, Fixtures.date(offset: 400))
        let direct = summaries[1]
        XCTAssertEqual(direct.name, "Sam Rivera")
        XCTAssertFalse(direct.isGroup)
        XCTAssertEqual(direct.participants, ["Sam Rivera"])
        XCTAssertEqual(direct.messageCount, 4)
        XCTAssertEqual(direct.lastDate, Fixtures.date(offset: 350))
    }

    func testReaderConnectionRefusesWrites() throws {
        let connection = try SQLite(path: chat.dbURL.path)
        XCTAssertFalse(connection.openedImmutable)
        XCTAssertThrowsError(
            try connection._execForTesting("INSERT INTO message (guid) VALUES ('nope')"))
        // The read path still works on the same connection style.
        XCTAssertEqual(try db.search(MessageQuery(limit: 1)).count, 1)
    }

    func testPersonNameDoesNotMatchHandleSubstring() throws {
        let person = try Fixtures.makePersonSearchDB()
        addTeardownBlock { try? FileManager.default.removeItem(at: person.dir) }
        let alOnly = ContactBook(contacts: [Contact(name: "Al Green", handles: ["+10000000001"])])
        let peopleDB = try ChatDatabase(url: person.dbURL, contacts: alOnly)
        // "Al" is a name: it must match Al Green's phone only, not the
        // "sal@example.com" handle that merely contains "al".
        XCTAssertEqual(try peopleDB.search(MessageQuery(person: "Al")).map(\.id), [1])
        // The same string as a handle still matches the raw email handle.
        XCTAssertEqual(try peopleDB.search(MessageQuery(person: "sal@example.com")).map(\.id), [2])
    }

    func testPersonSplitAcrossCardsFindsPhoneAndEmailThreads() throws {
        let person = try Fixtures.makePersonSearchDB()
        addTeardownBlock { try? FileManager.default.removeItem(at: person.dir) }
        // One person, two cards: the phone thread (1) and the email thread (2).
        let split = ContactBook(contacts: [
            Contact(name: "Rameen Chahine", handles: ["+10000000001"]),
            Contact(name: "Rameen", handles: ["sal@example.com"]),
        ])
        let peopleDB = try ChatDatabase(url: person.dbURL, contacts: split)
        XCTAssertEqual(try peopleDB.search(MessageQuery(person: "Rameen")).map(\.id), [2, 1])
        XCTAssertEqual(try peopleDB.search(MessageQuery(person: "Rameen Chahine")).map(\.id), [2, 1])
    }

    func testPersonNameDoesNotMatchPhoneDigits() throws {
        // "Channel 4" is a name query (not all digits); its lone digit must
        // not fall back to matching every phone handle.
        XCTAssertEqual(try db.search(MessageQuery(person: "Channel 4")).count, 0)
    }

    func testSecondsScaleRowIncludedBySinceAndOrdered() throws {
        let scales = try Fixtures.makeSecondsScaleDB()
        addTeardownBlock { try? FileManager.default.removeItem(at: scales.dir) }
        let scalesDB = try ChatDatabase(url: scales.dbURL, contacts: .empty)
        // Both rows are inside [300, 500): seconds-scale at offset 400 and
        // nanoseconds-scale at offset 350. The seconds row proves the
        // two-scale bound; a nanoseconds-only bound would return only [2].
        let bounded = try scalesDB.search(MessageQuery(
            since: Fixtures.date(offset: 300), until: Fixtures.date(offset: 500)))
        XCTAssertEqual(Set(bounded.map(\.id)), [1, 2])
        XCTAssertEqual(bounded.first { $0.id == 1 }?.date, Fixtures.date(offset: 400))
        // A bound that excludes the seconds row still finds the nano row.
        let narrow = try scalesDB.search(MessageQuery(
            since: Fixtures.date(offset: 300), until: Fixtures.date(offset: 360)))
        XCTAssertEqual(narrow.map(\.id), [2])
        // Ordering is by the raw value so the date index serves it: every
        // seconds-scale row sorts below every nanosecond row. Real seconds
        // rows are all pre-2017, so that is newest-first in practice; this
        // fixture's seconds row is artificially newer, and comes second.
        XCTAssertEqual(try scalesDB.search(MessageQuery()).map(\.id), [2, 1])
    }

    func testAccessDeniedClassification() {
        XCTAssertTrue(SQLite.isAccessDenied(sqliteCode: SQLITE_AUTH, errno: 0))
        XCTAssertTrue(SQLite.isAccessDenied(sqliteCode: SQLITE_PERM, errno: 0))
        XCTAssertTrue(SQLite.isAccessDenied(sqliteCode: SQLITE_IOERR | (2 << 8), errno: 0))
        XCTAssertTrue(SQLite.isAccessDenied(sqliteCode: SQLITE_CANTOPEN, errno: EPERM))
        XCTAssertTrue(SQLite.isAccessDenied(sqliteCode: SQLITE_CANTOPEN, errno: EACCES))
        XCTAssertTrue(SQLite.isAccessDenied(sqliteCode: SQLITE_OK, errno: EACCES))
        XCTAssertFalse(SQLite.isAccessDenied(sqliteCode: SQLITE_CANTOPEN, errno: 0))
        XCTAssertFalse(SQLite.isAccessDenied(sqliteCode: SQLITE_CANTOPEN, errno: ENOENT))
        XCTAssertFalse(SQLite.isAccessDenied(sqliteCode: SQLITE_BUSY, errno: 0))
        XCTAssertFalse(SQLite.isAccessDenied(sqliteCode: SQLITE_READONLY, errno: 0))
        XCTAssertFalse(SQLite.isAccessDenied(sqliteCode: SQLITE_OK, errno: 0))
    }

    func testUnreadableDirectoryMapsToAccessDenied() throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-deny-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent("chat.db", isDirectory: false)
        FileManager.default.createFile(atPath: file.path, contents: Data("x".utf8))
        addTeardownBlock {
            try? FileManager.default.setAttributes(
                [.posixPermissions: NSNumber(value: 0o700)], ofItemAtPath: dir.path)
            try? FileManager.default.removeItem(at: dir)
        }
        try FileManager.default.setAttributes(
            [.posixPermissions: NSNumber(value: 0o000)], ofItemAtPath: dir.path)
        if SQLite.probeOpenErrno(path: file.path) == 0 {
            throw XCTSkip("directory permissions are not enforced for this user")
        }
        XCTAssertThrowsError(try SQLite(path: file.path)) { error in
            guard case .accessDenied = error as? MessagesError else {
                return XCTFail("expected accessDenied, got \(error)")
            }
        }
    }
}
