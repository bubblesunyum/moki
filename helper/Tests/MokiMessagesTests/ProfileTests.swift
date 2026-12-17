import Foundation
import SQLite3
import XCTest
@testable import MokiMessages

// AgentRequest.profile against throwaway fixtures: phases and arms are
// reported, arm row counts add up, the schema report reads the fixture's
// real indexes and flags, and no message text, name or handle leaks into
// the encoded profile. Never touches the real chat.db or AddressBook.
final class ProfileTests: XCTestCase {
    private var chat: Fixtures.ChatFixture!
    private var addressBook: Fixtures.AddressBookFixture!
    private var handler: AgentHandler!

    override func setUpWithError() throws {
        chat = try Fixtures.makeChatDB()
        addressBook = try Fixtures.makeAddressBook()
        let db = try Fixtures.openWritable(at: chat.dbURL)
        defer { _ = sqlite3_close(db) }
        try Fixtures.exec(db, "CREATE INDEX cmj_chat_date ON chat_message_join (chat_id, message_date, message_id)")
        try Fixtures.exec(db, "CREATE INDEX message_idx_date ON message (date)")
        try Fixtures.exec(db, "CREATE INDEX message_idx_handle ON message (handle_id, date)")
        handler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [addressBook.root], version: "test-profile")
        addTeardownBlock { [chat, addressBook] in
            if let chat { try? FileManager.default.removeItem(at: chat.dir) }
            if let addressBook { try? FileManager.default.removeItem(at: addressBook.dir) }
        }
    }

    private func profile(_ query: MessageQuery, file: StaticString = #filePath, line: UInt = #line) throws -> SearchProfile {
        try XCTUnwrap(Fixtures.profile(handler, query), "expected a profile reply", file: file, line: line)
    }

    private func assertPhases(_ profile: SearchProfile, include names: [String], file: StaticString = #filePath, line: UInt = #line) {
        let present = Set(profile.phases.map(\.name))
        for name in names {
            XCTAssertTrue(present.contains(name), "missing phase \(name) in \(present.sorted())", file: file, line: line)
        }
        for phase in profile.phases {
            XCTAssertGreaterThanOrEqual(phase.milliseconds, 0, phase.name, file: file, line: line)
        }
        XCTAssertGreaterThanOrEqual(profile.totalMilliseconds, 0, file: file, line: line)
        XCTAssertEqual(Set(profile.phases.map(\.name)).count, profile.phases.count, "phases are unique", file: file, line: line)
    }

    // MARK: - Phases

    func testPlainSearchReportsEveryPhase() throws {
        let profile = try profile(MessageQuery(limit: 50))
        assertPhases(profile, include: [
            "contacts.load", "database.open", "handles.load", "plan", "sql", "decode",
            "records.chats", "records.attachments", "records.build", "schema.report",
        ])
        XCTAssertEqual(profile.resultCount, 5, "reactions excluded")
        XCTAssertEqual(profile.rowsDecoded, 1, "only the attributedBody-only row decodes")
        XCTAssertGreaterThan(profile.attributedBodyBytes, 0)
        XCTAssertEqual(profile.phases.first { $0.name == "contacts.load" }?.count, 4)
        XCTAssertEqual(profile.phases.first { $0.name == "handles.load" }?.count, 2)
        XCTAssertEqual(profile.arms.map(\.label), ["all · both"])
        XCTAssertFalse(profile.arms[0].plan.isEmpty, "EXPLAIN QUERY PLAN detail lines")
    }

    func testPersonSearchReportsResolutionAndPerChatArms() throws {
        let profile = try profile(MessageQuery(person: "Sam Rivera", limit: 50))
        assertPhases(profile, include: ["person.resolve", "chats.containing", "person.chats", "sql"])
        // The 1:1 chat per chat; the group "Weekend Crew" through Sam's handle.
        XCTAssertEqual(profile.arms.map(\.label), ["chat 1 · both", "handle 1 · both"])
        XCTAssertTrue(profile.arms.allSatisfy { $0.queries >= 1 && !$0.plan.isEmpty })
        XCTAssertTrue(profile.arms[1].plan.contains { $0.contains("message_idx_handle") }, "\(profile.arms[1].plan)")
        let groups = try self.profile(MessageQuery(person: "Sam Rivera", includeGroups: true, limit: 50))
        XCTAssertEqual(groups.arms.map(\.label), ["chat 1 · both", "chat 2 · both"])
    }

    func testPersonKeywordSearchReportsKeywordMatching() throws {
        let profile = try profile(MessageQuery(person: "Sam Rivera", keyword: "lunch", limit: 50))
        assertPhases(profile, include: ["person.resolve", "chats.containing", "sql", "keyword.match"])
        XCTAssertEqual(profile.resultCount, 1)
        XCTAssertGreaterThanOrEqual(profile.phases.first { $0.name == "keyword.match" }?.count ?? 0, 1)
        // The one attributedBody row ("The Café menu…") has a non-ASCII
        // letter, so the prefilter cannot rule it out: it decodes.
        XCTAssertEqual(profile.phases.first { $0.name == "decode.prefilter" }?.count, 1)
        XCTAssertNil(profile.counters["decode.skipped"])
        XCTAssertFalse(profile.phases.contains { $0.name == "decode.skipped" }, "a counter, not a phase")
        XCTAssertEqual(profile.rowsDecoded, 1)
    }

    func testArmRowsAddUpToRowsTheSearchFetched() throws {
        for query in [MessageQuery(limit: 50), MessageQuery(person: "Sam Rivera", keyword: "e", limit: 2)] {
            let db = try ChatDatabase(url: chat.dbURL, contacts: try ContactBook.load(roots: [addressBook.root]))
            let profiler = SearchProfiler()
            _ = try db.search(query, profiler: profiler)
            #if DEBUG
            XCTAssertEqual(profiler.arms.map(\.rowsFetched).reduce(0, +), db.rowsFetched)
            #endif
            let sql = profiler.phases.first { $0.name == "sql" }
            XCTAssertEqual(sql?.count, profiler.arms.map(\.queries).reduce(0, +))
        }
    }

    func testProfileFailuresMapLikeSearch() throws {
        let missing = chat.dir.appendingPathComponent("absent.db")
        let reply = AgentHandler(chatDatabaseURL: missing, contactRoots: [addressBook.root], version: "t")
            .handle(.profile(MessageQuery()))
        guard case .failure(let failure) = reply else { return XCTFail("expected failure, got \(reply)") }
        XCTAssertEqual(failure, AgentFailure(code: .notFound, message: "not found"))
    }

    // MARK: - Schema report

    func testSchemaReportListsIndexesAndFlags() throws {
        let report = try profile(MessageQuery()).schema
        XCTAssertTrue(report.indexes.contains(IndexInfo(
            table: "chat_message_join", name: "cmj_chat_date", columns: ["chat_id", "message_date", "message_id"])))
        XCTAssertTrue(report.indexes.contains(IndexInfo(table: "message", name: "message_idx_date", columns: ["date"])))
        XCTAssertTrue(report.hasJoinMessageDate)
        XCTAssertFalse(report.hasSecondsScaleRows)
        XCTAssertEqual(report.approximateRows["message"], 6)
        XCTAssertEqual(report.approximateRows["handle"], 2)
        XCTAssertEqual(report.approximateRows["attachment"], 1, "the fixture's one attachment row")
        XCTAssertGreaterThan(report.pageSize, 0)
        XCTAssertFalse(report.journalMode.isEmpty)
        XCTAssertGreaterThan(report.databaseBytes, 0)
    }

    func testSchemaReportSeesSecondsScaleRows() throws {
        let seconds = try Fixtures.makeSecondsScaleDB()
        defer { try? FileManager.default.removeItem(at: seconds.dir) }
        let report = try ChatDatabase(url: seconds.dbURL).schemaReport()
        XCTAssertTrue(report.hasSecondsScaleRows)
        XCTAssertTrue(report.indexes.isEmpty)
    }

    func testCountersDecodeAsEmptyWhenAbsent() throws {
        let profile = try profile(MessageQuery(person: "Sam Rivera", keyword: "zebra", limit: 50))
        var object = try XCTUnwrap(
            JSONSerialization.jsonObject(with: try WireCoding.encoder.encode(profile)) as? [String: Any])
        XCTAssertNotNil(object.removeValue(forKey: "counters"))
        let decoded = try WireCoding.decoder.decode(
            SearchProfile.self, from: try JSONSerialization.data(withJSONObject: object))
        XCTAssertEqual(decoded.counters, [:])
        XCTAssertEqual(decoded.phases, profile.phases)
        XCTAssertEqual(decoded.arms, profile.arms)
    }

    // MARK: - Privacy

    func testEncodedProfileCarriesNoTextNamesOrHandles() throws {
        let profile = try profile(MessageQuery(person: "Sam Rivera", keyword: "lunch", limit: 50))
        let json = String(decoding: try WireCoding.encoder.encode(AgentReply.profile(profile)), as: UTF8.self)
        for secret in [
            "lunch", "Café", "trailhead", "Running late", "noon",
            "Sam", "Rivera", "Weekend Crew", "José", "Sparky",
            "+14155551234", "4155551234", "4155559999", "555-1234",
        ] {
            XCTAssertFalse(json.contains(secret), "profile JSON leaks \(secret)")
        }
    }
}
