import Foundation
import XCTest
@testable import MokiMessages

// AgentHandler against throwaway fixture databases: every request kind,
// denial/absence mapping, limit clamping, and the no-message-text-in-failures
// rule. Never touches the real ~/Library/Messages/chat.db or AddressBook.
final class AgentHandlerTests: XCTestCase {
    private var chat: Fixtures.ChatFixture!
    private var addressBook: Fixtures.AddressBookFixture!
    private var handler: AgentHandler!

    override func setUpWithError() throws {
        chat = try Fixtures.makeChatDB()
        addressBook = try Fixtures.makeAddressBook()
        handler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [addressBook.root], version: "test-9")
        addTeardownBlock { [chat, addressBook] in
            if let chat { try? FileManager.default.removeItem(at: chat.dir) }
            if let addressBook { try? FileManager.default.removeItem(at: addressBook.dir) }
        }
    }

    // MARK: - Helpers

    private func requestData(_ request: AgentRequest) throws -> Data {
        try WireCoding.encoder.encode(request)
    }

    private func failure(_ reply: AgentReply, _ message: String = "") -> AgentFailure {
        guard case .failure(let failure) = reply else {
            XCTFail("expected failure, got \(reply) \(message)")
            return AgentFailure(code: .internal, message: "test")
        }
        return failure
    }

    /// A directory macOS refuses to list (chmod 000). Throws XCTSkip where
    /// permission bits are not enforced (e.g. root).
    private func makeDeniedDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("AgentHandlerTests-deny-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try FileManager.default.setAttributes(
            [.posixPermissions: NSNumber(value: 0o000)], ofItemAtPath: dir.path)
        addTeardownBlock {
            try? FileManager.default.setAttributes(
                [.posixPermissions: NSNumber(value: 0o700)], ofItemAtPath: dir.path)
            try? FileManager.default.removeItem(at: dir)
        }
        if (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) != nil {
            throw XCTSkip("directory permissions are not enforced for this user")
        }
        return dir
    }

    // MARK: - Request kinds

    func testSearchAllReturnsNewestFirst() throws {
        let reply = handler.handle(try requestData(.search(MessageQuery())))
        guard case .messages(let records, let openedImmutable) = reply else {
            return XCTFail("expected messages, got \(reply)")
        }
        XCTAssertEqual(records.map(\.id), [5, 4, 3, 2, 1])
        XCTAssertFalse(openedImmutable)
    }

    func testSearchByPersonUsesContactNames() throws {
        let reply = handler.handle(try requestData(.search(MessageQuery(person: "sam"))))
        guard case .messages(let records, _) = reply else {
            return XCTFail("expected messages, got \(reply)")
        }
        // 1:1 chat with Sam (including my own reply) plus what Sam sent in groups.
        XCTAssertEqual(records.map(\.id), [4, 3, 2, 1])
        XCTAssertEqual(records.first(where: { $0.id == 4 })?.sender, "Sam Rivera")
    }

    func testSearchKeywordFindsAttributedBodyText() throws {
        let reply = handler.handle(try requestData(.search(MessageQuery(keyword: "menu"))))
        guard case .messages(let records, _) = reply else {
            return XCTFail("expected messages, got \(reply)")
        }
        XCTAssertEqual(records.map(\.id), [3])
        XCTAssertEqual(records.first?.text, "The Café menu looks great")
    }

    func testChatsListsRecentFirst() throws {
        let reply = handler.handle(try requestData(.chats(limit: 10)))
        guard case .chats(let summaries, let openedImmutable) = reply else {
            return XCTFail("expected chats, got \(reply)")
        }
        XCTAssertEqual(summaries.map(\.name), ["Weekend Crew", "Sam Rivera"])
        XCTAssertFalse(openedImmutable)
    }

    func testContactsResolveName() throws {
        let reply = handler.handle(try requestData(.contacts(name: "sam")))
        guard case .contacts(let matches) = reply else {
            return XCTFail("expected contacts, got \(reply)")
        }
        XCTAssertEqual(matches, [ContactMatch(name: "Sam Rivera", handles: ["+1 (415) 555-1234"])])
    }

    func testContactsWithNoMatchReturnsEmpty() throws {
        let reply = handler.handle(try requestData(.contacts(name: "nobody here")))
        guard case .contacts(let matches) = reply else {
            return XCTFail("expected contacts, got \(reply)")
        }
        XCTAssertEqual(matches, [])
    }

    func testStatusReportsOk() throws {
        let reply = handler.handle(try requestData(.status))
        guard case .status(let status) = reply else {
            return XCTFail("expected status, got \(reply)")
        }
        XCTAssertEqual(status.chatDatabase, .ok)
        XCTAssertEqual(status.contactCount, 4)
        XCTAssertFalse(status.openedImmutable)
        XCTAssertEqual(status.version, "test-9")
    }

    // MARK: - Bad input

    func testBadJSONReturnsBadRequest() throws {
        XCTAssertEqual(failure(handler.handle(Data("not json{".utf8))).code, .badRequest)
        XCTAssertEqual(failure(handler.handle(Data())).code, .badRequest)
        // Valid JSON of the wrong shape is still a bad request.
        XCTAssertEqual(failure(handler.handle(Data("\"hello\"".utf8))).code, .badRequest)
    }

    // MARK: - Denial and absence

    func testDeniedChatDatabaseMapsToAccessDenied() throws {
        let denied = try makeDeniedDir()
        let deniedHandler = AgentHandler(
            chatDatabaseURL: denied.appendingPathComponent("chat.db"),
            contactRoots: [addressBook.root],
            version: "test-9")
        XCTAssertEqual(
            failure(deniedHandler.handle(try requestData(.search(MessageQuery())))).code,
            .accessDenied)
        XCTAssertEqual(
            failure(deniedHandler.handle(try requestData(.chats(limit: 10)))).code,
            .accessDenied)
    }

    func testDeniedContactsFallBackToEmptyForSearch() throws {
        let denied = try makeDeniedDir()
        let deniedHandler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [denied], version: "test-9")
        let reply = deniedHandler.handle(try requestData(.search(MessageQuery(limit: 1))))
        guard case .messages(let records, _) = reply else {
            return XCTFail("expected messages, got \(reply)")
        }
        XCTAssertEqual(records.count, 1)
        // Without contacts the raw handle shows instead of the name.
        XCTAssertEqual(records.first?.sender, "+14155559999")
    }

    func testDeniedContactsRequestMapsToAccessDenied() throws {
        let denied = try makeDeniedDir()
        let deniedHandler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [denied], version: "test-9")
        XCTAssertEqual(
            failure(deniedHandler.handle(try requestData(.contacts(name: "sam")))).code,
            .accessDenied)
    }

    func testMissingChatDatabaseMapsToNotFound() throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("AgentHandlerTests-missing-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        let missingHandler = AgentHandler(
            chatDatabaseURL: dir.appendingPathComponent("chat.db"),
            contactRoots: [addressBook.root],
            version: "test-9")
        XCTAssertEqual(
            failure(missingHandler.handle(try requestData(.search(MessageQuery())))).code,
            .notFound)
    }

    func testStatusReportsDenialAndAbsenceInBand() throws {
        let denied = try makeDeniedDir()
        let deniedStatus = AgentHandler(
            chatDatabaseURL: denied.appendingPathComponent("chat.db"),
            contactRoots: [addressBook.root],
            version: "test-9").handle(try requestData(.status))
        guard case .status(let deniedReport) = deniedStatus else {
            return XCTFail("expected status, got \(deniedStatus)")
        }
        XCTAssertEqual(deniedReport.chatDatabase, .accessDenied)

        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("AgentHandlerTests-missing-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        let missingStatus = AgentHandler(
            chatDatabaseURL: dir.appendingPathComponent("chat.db"),
            contactRoots: [addressBook.root],
            version: "test-9").handle(try requestData(.status))
        guard case .status(let missingReport) = missingStatus else {
            return XCTFail("expected status, got \(missingStatus)")
        }
        XCTAssertEqual(missingReport.chatDatabase, .notFound)
    }

    // MARK: - Limits

    func testLimitsAreClamped() throws {
        // Lower bound: without clamping these would return nothing.
        let zeroSearch = handler.handle(try requestData(.search(MessageQuery(limit: 0))))
        guard case .messages(let oneMessage, _) = zeroSearch else {
            return XCTFail("expected messages, got \(zeroSearch)")
        }
        XCTAssertEqual(oneMessage.count, 1)

        let negativeSearch = handler.handle(try requestData(.search(MessageQuery(limit: -5))))
        guard case .messages(let oneNegative, _) = negativeSearch else {
            return XCTFail("expected messages, got \(negativeSearch)")
        }
        XCTAssertEqual(oneNegative.count, 1)

        let zeroChats = handler.handle(try requestData(.chats(limit: 0)))
        guard case .chats(let oneChat, _) = zeroChats else {
            return XCTFail("expected chats, got \(zeroChats)")
        }
        XCTAssertEqual(oneChat.count, 1)

        // Upper bound: huge limits are accepted and return everything.
        let bigSearch = handler.handle(try requestData(.search(MessageQuery(limit: 5000))))
        guard case .messages(let allMessages, _) = bigSearch else {
            return XCTFail("expected messages, got \(bigSearch)")
        }
        XCTAssertEqual(allMessages.count, 5)

        let bigChats = handler.handle(try requestData(.chats(limit: 10_000)))
        guard case .chats(let allChats, _) = bigChats else {
            return XCTFail("expected chats, got \(bigChats)")
        }
        XCTAssertEqual(allChats.count, 2)
    }

    // MARK: - Failure hygiene

    func testFailureMessagesNeverContainMessageText() throws {
        let denied = try makeDeniedDir()
        let deniedHandler = AgentHandler(
            chatDatabaseURL: denied.appendingPathComponent("chat.db"),
            contactRoots: [denied],
            version: "test-9")
        let failures = [
            failure(handler.handle(Data("garbage".utf8))),
            failure(deniedHandler.handle(try requestData(.search(MessageQuery())))),
            failure(deniedHandler.handle(try requestData(.contacts(name: "sam")))),
            failure(deniedHandler.handle(try requestData(.chats(limit: 3)))),
        ]
        // Strings taken straight from the fixture messages.
        let fixtureText = [
            "Hey, are we still on for lunch?",
            "Café",
            "trailhead",
            "Running late",
            "Weekend Crew",
        ]
        for item in failures {
            for text in fixtureText {
                XCTAssertFalse(
                    item.message.contains(text),
                    "failure message leaks message text: \(item.message)")
            }
        }
    }

    // MARK: - Ambiguous person

    func testAmbiguousPersonMapsToCandidateNamesOnePerLine() {
        let mapped = AgentHandler.failure(
            for: MessagesError.ambiguousPerson(candidates: ["Sam Rivera", "Samantha"]))
        XCTAssertEqual(mapped.code, .ambiguousPerson)
        XCTAssertEqual(mapped.message, "Sam Rivera\nSamantha")
    }

    func testAmbiguousPersonLinesHeaderThenIndentedNames() {
        XCTAssertEqual(
            ambiguousPersonLines(query: "Sam", candidates: "Sam Rivera\nSamantha"),
            [
                "moki-imessage: \"Sam\" matches several contacts — use a fuller name:",
                "  Sam Rivera",
                "  Samantha",
            ])
    }
}
