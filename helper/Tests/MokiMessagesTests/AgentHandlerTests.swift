import Foundation
import SQLite3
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

    // MARK: - Warm cache

    private func profile(_ handler: AgentHandler) throws -> SearchProfile {
        try XCTUnwrap(Fixtures.profile(handler, MessageQuery()), "expected a profile reply")
    }

    private func cacheCounters(_ profile: SearchProfile) -> [String: Int] {
        profile.counters.filter { $0.key.hasPrefix("cache.") }
    }

    private func phase(_ name: String, in profile: SearchProfile) throws -> PhaseTiming {
        try XCTUnwrap(profile.phases.first { $0.name == name }, "missing phase \(name)")
    }

    private func searchIDs(_ handler: AgentHandler) throws -> [Int64] {
        guard case .messages(let records, _) = handler.handle(try requestData(.search(MessageQuery()))) else {
            XCTFail("expected messages")
            return []
        }
        return records.map(\.id)
    }

    private func insertMessage7(into dbURL: URL) throws {
        let db = try Fixtures.openWritable(at: dbURL)
        defer { _ = sqlite3_close(db) }
        try Fixtures.run(db, """
            INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date,
                                 is_from_me, service, associated_message_type, cache_has_attachments)
            VALUES (7, 'm7', 'Brand new message', NULL, 1, ?, 0, 'iMessage', 0, 0)
            """, [.integer(Fixtures.appleNS(offset: 500))])
        try Fixtures.run(db, "INSERT INTO chat_message_join (chat_id, message_id) VALUES (1, 7)")
        try Fixtures.syncMessageDates(db)
    }

    func testSecondProfileIsServedFromCache() throws {
        let cold = try profile(handler)
        XCTAssertEqual(cacheCounters(cold), ["cache.hit": 0, "cache.miss": 2])
        XCTAssertEqual(try phase("contacts.load", in: cold).count, 4)
        XCTAssertEqual(try phase("database.open", in: cold).count, 1)

        let warm = try profile(handler)
        XCTAssertEqual(cacheCounters(warm), ["cache.hit": 2, "cache.miss": 0])
        XCTAssertEqual(try phase("contacts.load", in: warm).count, 0)
        XCTAssertEqual(try phase("database.open", in: warm).count, 0)
        XCTAssertEqual(warm.resultCount, cold.resultCount)
    }

    func testCachedHandlerSeesMessagesWrittenAfterItOpened() throws {
        XCTAssertEqual(try searchIDs(handler), [5, 4, 3, 2, 1])
        try insertMessage7(into: chat.dbURL)
        XCTAssertEqual(try searchIDs(handler), [7, 5, 4, 3, 2, 1])
        // Still the same warm connection: no reopen was needed to see it.
        XCTAssertEqual(try phase("database.open", in: try profile(handler)).count, 0)
    }

    func testAddressBookChangeReloadsContactsAndReopensDatabase() throws {
        _ = try profile(handler)
        let nested = addressBook.root.appendingPathComponent("Sources/abc123/AddressBook-v22.abcddb")
        let db = try Fixtures.openWritable(at: nested)
        try Fixtures.run(db, "INSERT INTO ZABCDRECORD (Z_PK, ZFIRSTNAME, ZLASTNAME) VALUES (9, 'Nova', 'Quill')")
        try Fixtures.run(db, "INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZFULLNUMBER) VALUES (9, '+14155557777')")
        _ = sqlite3_close(db)
        // Same-instant writes could leave mtime unchanged on a coarse clock.
        try FileManager.default.setAttributes(
            [.modificationDate: Date().addingTimeInterval(60)], ofItemAtPath: nested.path)

        let reloaded = try profile(handler)
        XCTAssertEqual(cacheCounters(reloaded), ["cache.hit": 0, "cache.miss": 2])
        XCTAssertEqual(try phase("contacts.load", in: reloaded).count, 5)
        // The database holds the book it was built with, so it reopens too.
        XCTAssertEqual(try phase("database.open", in: reloaded).count, 1)
        guard case .contacts(let matches) = handler.handle(try requestData(.contacts(name: "nova"))) else {
            return XCTFail("expected contacts")
        }
        XCTAssertEqual(matches.map(\.name), ["Nova Quill"])

        XCTAssertEqual(cacheCounters(try profile(handler)), ["cache.hit": 2, "cache.miss": 0])
    }

    func testReplacedChatDatabaseIsReopened() throws {
        XCTAssertEqual(try searchIDs(handler), [5, 4, 3, 2, 1])
        let replacement = chat.dir.appendingPathComponent("replacement.db")
        try FileManager.default.copyItem(at: chat.dbURL, to: replacement)
        try insertMessage7(into: replacement)
        try FileManager.default.removeItem(at: chat.dbURL)
        try FileManager.default.moveItem(at: replacement, to: chat.dbURL)

        let after = try profile(handler)
        XCTAssertEqual(cacheCounters(after), ["cache.hit": 1, "cache.miss": 1])  // contacts hit, database miss
        XCTAssertEqual(try phase("database.open", in: after).count, 1)
        XCTAssertEqual(try searchIDs(handler), [7, 5, 4, 3, 2, 1])
    }

    func testSQLiteErrorDropsTheCachedDatabase() throws {
        XCTAssertEqual(try searchIDs(handler), [5, 4, 3, 2, 1])
        // Ruin the file in place (same inode), so the warm connection fails.
        let original = try Data(contentsOf: chat.dbURL)
        try Data(count: original.count).write(to: chat.dbURL)
        let broken = handler.handle(try requestData(.search(MessageQuery())))
        XCTAssertEqual(failure(broken).code, .internal)
        // Healed: the next request opens afresh instead of sticking to a dead connection.
        try original.write(to: chat.dbURL)
        XCTAssertEqual(try searchIDs(handler), [5, 4, 3, 2, 1])
        XCTAssertEqual(try phase("database.open", in: try profile(handler)).count, 0)
    }

    func testDeniedContactsAreNotCachedAsEmpty() throws {
        let denied = try makeDeniedDir()
        let flaky = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [denied], version: "test-9")
        _ = try profile(flaky)
        XCTAssertEqual(cacheCounters(try profile(flaky)), ["cache.hit": 1, "cache.miss": 1])  // database only
        XCTAssertEqual(try phase("contacts.load", in: try profile(flaky)).count, 0)
        // Access arrives later: the very next request loads contacts.
        try FileManager.default.setAttributes(
            [.posixPermissions: NSNumber(value: 0o700)], ofItemAtPath: denied.path)
        let granted = try profile(flaky)
        XCTAssertEqual(cacheCounters(granted), ["cache.hit": 0, "cache.miss": 2])
    }

    // MARK: - Agent startup

    func testAgentStartupReportsOnceThenZero() throws {
        handler.recordAgentStartup(.milliseconds(250))
        let first = try profile(handler)
        XCTAssertEqual(try phase(PhaseTiming.agentStartup, in: first).milliseconds, 250, accuracy: 1)
        XCTAssertEqual(first.phases.first?.name, PhaseTiming.agentStartup)
        XCTAssertEqual(try phase(PhaseTiming.agentStartup, in: try profile(handler)).milliseconds, 0)
    }

    func testAnyFirstRequestConsumesAgentStartup() throws {
        handler.recordAgentStartup(.milliseconds(250))
        _ = handler.handle(try requestData(.status))
        XCTAssertEqual(try phase(PhaseTiming.agentStartup, in: try profile(handler)).milliseconds, 0)
    }

    func testNoAgentStartupPhaseWhenNeverRecorded() throws {
        XCTAssertNil(try profile(handler).phases.first { $0.name == PhaseTiming.agentStartup })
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
