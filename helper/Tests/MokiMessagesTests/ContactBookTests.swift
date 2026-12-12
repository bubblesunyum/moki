import Foundation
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
