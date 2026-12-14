import Foundation
import SQLite3
import XCTest
@testable import MokiMessages

final class ContactBookTests: XCTestCase {
    private var fixture: Fixtures.AddressBookFixture!
    private var book: ContactBook!

    override func setUpWithError() throws {
        fixture = try Fixtures.makeAddressBook()
        book = try ContactBook.load(roots: [fixture.root])
        addTeardownBlock { [fixture] in
            if let fixture { try? FileManager.default.removeItem(at: fixture.dir) }
        }
    }

    func testLoadMergesRootAndSourcesDatabases() throws {
        XCTAssertEqual(book.count, 4)
    }

    func testPhoneMatchesAcrossFormats() throws {
        XCTAssertEqual(book.name(for: "+14155551234"), "Sam Rivera")
        XCTAssertEqual(book.name(for: "(415) 555-1234"), "Sam Rivera")
        XCTAssertEqual(book.name(for: "4155551234"), "Sam Rivera")
        XCTAssertEqual(book.name(for: "+1-415-555-1234"), "Sam Rivera")
        XCTAssertEqual(book.name(for: "555-0199"), "Acme Corp")
    }

    func testEmailMatchesCaseInsensitively() throws {
        XCTAssertEqual(book.name(for: "jose.garcia@example.com"), "José García")
        XCTAssertEqual(book.name(for: "JOSE.GARCIA@EXAMPLE.COM"), "José García")
    }

    func testUnknownHandleReturnsNil() throws {
        XCTAssertNil(book.name(for: "+19999999999"))
        XCTAssertNil(book.name(for: ""))
    }

    func testHandlesMatchingByNameNicknameAndOrg() throws {
        XCTAssertEqual(book.handles(matching: "sam"), ["+1 (415) 555-1234"])
        XCTAssertEqual(book.handles(matching: "Sam Rivera"), ["+1 (415) 555-1234"])
        // Diacritic-insensitive: "JOSE" finds "José".
        XCTAssertEqual(book.handles(matching: "JOSE"), ["Jose.Garcia@Example.com"])
        XCTAssertEqual(book.handles(matching: "acme"), ["555-0199"])
        XCTAssertEqual(book.handles(matching: "spark"), ["+14155550000"])
        XCTAssertEqual(book.handles(matching: "nobody here"), [])
        XCTAssertEqual(book.handles(matching: ""), [])
    }

    func testNameFallsBackToNicknameThenOrganization() throws {
        XCTAssertEqual(book.name(for: "+14155550000"), "Sparky")
        XCTAssertEqual(book.name(for: "555-0199"), "Acme Corp")
    }

    func testMissingFolderLoadsAsEmpty() throws {
        let missing = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-missing-\(UUID().uuidString)", isDirectory: true)
        let loaded = try ContactBook.load(roots: [missing])
        XCTAssertEqual(loaded.count, 0)
    }

    func testHandlesMatchingUsesWordPrefix() throws {
        let book = ContactBook(contacts: [
            Contact(name: "Al Green", handles: ["+10000000001"]),
            Contact(name: "Sal Patel", handles: ["sal@example.com"]),
            Contact(name: "Alice Wong", handles: ["alice@example.com"]),
            Contact(name: "Sam Rivera", handles: ["+10000000002"]),
        ])
        // "Al" prefixes "Al" and "Alice", but not "Sal".
        XCTAssertEqual(
            Set(book.handles(matching: "Al")),
            Set(["+10000000001", "alice@example.com"]))
        XCTAssertEqual(book.handles(matching: "sal"), ["sal@example.com"])
        // Every token must prefix some word: "sam riv" finds Sam Rivera.
        XCTAssertEqual(book.handles(matching: "sam riv"), ["+10000000002"])
        XCTAssertEqual(book.handles(matching: "riv sam"), ["+10000000002"])
        XCTAssertEqual(book.handles(matching: "al green"), ["+10000000001"])
        // A token no word starts with matches nothing.
        XCTAssertEqual(book.handles(matching: "al xyz"), [])
        XCTAssertEqual(book.handles(matching: "Channel 4"), [])
    }

    func testResolveUsesBestTierOnly() throws {
        let book = try tieredBook()
        // Full-name prefix beats a nickname/organization mention.
        XCTAssertEqual(try book.resolve(person: "Rameen").map(\.name), ["rameen chahine"])
        XCTAssertEqual(try book.resolve(person: "  RAMEEN   chahine ").map(\.name), ["rameen chahine"])
        // Exact full name wins over another contact's prefix match.
        XCTAssertEqual(try book.resolve(person: "sam rivera").map(\.name), ["Sam Rivera"])
        // Nickname/organization only when nothing matches a full name.
        XCTAssertEqual(try book.resolve(person: "wife").map(\.name), ["Samantha"])
        XCTAssertEqual(try book.resolve(person: "nobody"), [])
        // The same person in two address books is one name, not ambiguous.
        let twice = ContactBook(contacts: [
            Contact(name: "Al Green", handles: ["+10000000001"]),
            Contact(name: "Al Green", handles: ["al@example.com"]),
        ])
        XCTAssertEqual(try twice.resolve(person: "al").flatMap(\.handles),
                       ["+10000000001", "al@example.com"])
    }

    func testResolveAmbiguousTierThrowsSortedCandidates() throws {
        let book = try tieredBook()
        XCTAssertThrowsError(try book.resolve(person: "Sam")) { error in
            guard case MessagesError.ambiguousPerson(let candidates) = error else {
                return XCTFail("expected ambiguousPerson, got \(error)")
            }
            XCTAssertEqual(candidates, ["Sam Rivera", "Samantha"])
        }
    }

    func testPersonSplitAcrossCardsResolvesToEveryCard() throws {
        // iCloud has the full name and phone; Google only "Rameen" and email.
        let book = ContactBook(contacts: [
            Contact(name: "Rameen Chahine", handles: ["+10000000001"]),
            Contact(name: "Rameen", handles: ["rameen@example.com"]),
            Contact(name: "Sam Rivera", handles: ["+10000000002"]),
        ])
        for query in ["Rameen", "rameen chahine", "Ram", "chahine"] {
            XCTAssertEqual(Set(try book.resolve(person: query).flatMap(\.handles)),
                           ["+10000000001", "rameen@example.com"], query)
        }
    }

    func testCardsLinkOnWholeWordsOnly() throws {
        let book = ContactBook(contacts: [
            Contact(name: "John Smith", handles: ["+10000000101"]),
            Contact(name: "John Smithson", handles: ["+10000000102"]),
            Contact(name: "Al", handles: ["+10000000103"]),
            Contact(name: "Alice Smith", handles: ["+10000000104"]),
        ])
        XCTAssertEqual(try book.resolve(person: "John Smith").map(\.name), ["John Smith"])
        XCTAssertEqual(try book.resolve(person: "Al").map(\.name), ["Al"])
        XCTAssertEqual(try book.resolve(person: "Alice Smith").map(\.name), ["Alice Smith"])
        XCTAssertThrowsError(try book.resolve(person: "John")) { error in
            XCTAssertEqual(error as? MessagesError,
                           .ambiguousPerson(candidates: ["John Smith", "John Smithson"]))
        }
    }

    func testSparseCardSharedByTwoPeopleStaysApart() throws {
        let book = ContactBook(contacts: [
            Contact(name: "Rameen Chahine", handles: ["+10000000001"]),
            Contact(name: "Rameen Smith", handles: ["+10000000002"]),
            Contact(name: "Rameen", handles: ["rameen@example.com"]),
        ])
        // "Rameen" could be either, so it joins neither.
        XCTAssertEqual(try book.resolve(person: "Rameen Chahine").flatMap(\.handles), ["+10000000001"])
        // The exact name still wins its own query.
        XCTAssertEqual(try book.resolve(person: "Rameen").flatMap(\.handles), ["rameen@example.com"])
    }

    func testSameNameInTwoBooksIsOnePersonAcrossCaseAndDiacritics() throws {
        let book = ContactBook(contacts: [
            Contact(name: "José Díaz", handles: ["+10000000001"]),
            Contact(name: "Jose  Diaz", handles: ["jose@example.com"]),
            Contact(name: "rameen chahine", handles: ["+10000000002"]),
            Contact(name: "Rameen Chahine", handles: ["rameen@example.com"]),
        ])
        XCTAssertEqual(try book.resolve(person: "jose").flatMap(\.handles),
                       ["+10000000001", "jose@example.com"])
        XCTAssertEqual(try book.resolve(person: "Rameen").flatMap(\.handles),
                       ["+10000000002", "rameen@example.com"])
    }

    func testAmbiguityNamesEachPersonOnce() throws {
        let book = ContactBook(contacts: [
            Contact(name: "José Díaz", handles: ["+10000000001"]),
            Contact(name: "Jose Diaz", handles: ["jose@example.com"]),
            Contact(name: "Josh Lee", handles: ["+10000000003"]),
        ])
        XCTAssertThrowsError(try book.resolve(person: "jos")) { error in
            guard case MessagesError.ambiguousPerson(let candidates) = error else {
                return XCTFail("expected ambiguousPerson, got \(error)")
            }
            XCTAssertEqual(candidates, ["José Díaz", "Josh Lee"])
        }
    }

    func testHandlesMatchingListsBestTierFirst() throws {
        let book = try tieredBook()
        XCTAssertEqual(book.handles(matching: "Rameen"), ["+10000000010", "+10000000011", "+10000000012"])
    }

    /// rameen chahine; Samantha (nickname "Rameen's wife"); Sam Rivera; and
    /// an organization-only "Rameen Co".
    private func tieredBook() throws -> ContactBook {
        let root = fixture.dir.appendingPathComponent("Tiered", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let db = try Fixtures.openWritable(at: root.appendingPathComponent("AddressBook-v22.abcddb"))
        defer { _ = sqlite3_close(db) }
        try Fixtures.exec(db, """
            CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME TEXT,
                                      ZLASTNAME TEXT, ZNICKNAME TEXT, ZORGANIZATION TEXT)
            """)
        try Fixtures.exec(db, "CREATE TABLE ZABCDPHONENUMBER (ZOWNER INTEGER, ZFULLNUMBER TEXT)")
        let rows: [(Int64, String?, String?, String?, String?, String)] = [
            (1, "Samantha", nil, "Rameen's wife", nil, "+10000000011"),
            (2, nil, nil, nil, "Rameen Co", "+10000000012"),
            (3, "rameen", "chahine", nil, nil, "+10000000010"),
            (4, "Sam", "Rivera", nil, nil, "+10000000013"),
        ]
        for (pk, first, last, nick, org, phone) in rows {
            try Fixtures.run(db, """
                INSERT INTO ZABCDRECORD (Z_PK, ZFIRSTNAME, ZLASTNAME, ZNICKNAME, ZORGANIZATION)
                VALUES (?, ?, ?, ?, ?)
                """, [.integer(pk)] + [first, last, nick, org].map { $0.map(SQLite.Value.text) ?? .null })
            try Fixtures.run(db, "INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZFULLNUMBER) VALUES (?, ?)",
                             [.integer(pk), .text(phone)])
        }
        return try ContactBook.load(roots: [root])
    }

    func testUnreadableRootMapsToAccessDenied() throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MokiMessagesTests-deny-\(UUID().uuidString)", isDirectory: true)
        let root = dir.appendingPathComponent("AddressBook", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        addTeardownBlock {
            try? FileManager.default.setAttributes(
                [.posixPermissions: NSNumber(value: 0o700)], ofItemAtPath: root.path)
            try? FileManager.default.removeItem(at: dir)
        }
        try FileManager.default.setAttributes(
            [.posixPermissions: NSNumber(value: 0o000)], ofItemAtPath: root.path)
        if (try? FileManager.default.contentsOfDirectory(atPath: root.path)) != nil {
            throw XCTSkip("directory permissions are not enforced for this user")
        }
        XCTAssertThrowsError(try ContactBook.load(roots: [root])) { error in
            guard case .accessDenied = error as? MessagesError else {
                return XCTFail("expected accessDenied, got \(error)")
            }
        }
    }

    func testEmptyBookMatchesNothing() throws {
        XCTAssertNil(ContactBook.empty.name(for: "+14155551234"))
        XCTAssertEqual(ContactBook.empty.handles(matching: "sam"), [])
        XCTAssertEqual(ContactBook.empty.count, 0)
    }
}
