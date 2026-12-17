import Foundation
import SQLite3
import XCTest
import MokiMessages
import MokiMessagesMCP
@testable import MokiMessages

// The MCP server end to end on fixtures: handshake, JSON-RPC errors,
// tools/list, and each tool driven through AgentHandler with the chat.db
// and AddressBook fixtures (temp directories only — never real Messages).
// Attachment viewing has its own file (MCPAttachmentTests.swift).

final class RequestRecorder {
    var requests: [AgentRequest] = []
    func record(_ request: AgentRequest) { requests.append(request) }
}

func requestKind(_ request: AgentRequest) -> String {
    switch request {
    case .search: return "search"
    case .chats: return "chats"
    case .contacts: return "contacts"
    case .attachment: return "attachment"
    case .status: return "status"
    case .profile: return "profile"
    }
}

func mcpJSONLine(_ object: [String: Any]) -> String {
    let data = try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    return String(decoding: data, as: UTF8.self)
}

func mcpParsed(_ data: Data?) -> [String: Any]? {
    guard let data, let object = try? JSONSerialization.jsonObject(with: data) else { return nil }
    return object as? [String: Any]
}

func mcpToolText(_ result: [String: Any]) -> String {
    guard let content = result["content"] as? [[String: Any]] else { return "" }
    return content.compactMap { $0["text"] as? String }.joined(separator: "\n")
}

final class MCPServerTests: XCTestCase {
    private var chat: Fixtures.ChatFixture!
    private var addressBook: Fixtures.AddressBookFixture!
    private var handler: AgentHandler!
    private var recorder: RequestRecorder!
    private var server: MCPServer!

    override func setUpWithError() throws {
        chat = try Fixtures.makeChatDB()
        addressBook = try Fixtures.makeAddressBook()
        handler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [addressBook.root], version: "test-9")
        recorder = RequestRecorder()
        let recorder = self.recorder!
        let handler = self.handler!
        server = MCPServer(fetch: { request in
            recorder.record(request)
            return handler.handle(request)
        })
        addTeardownBlock { [chat, addressBook] in
            if let chat { try? FileManager.default.removeItem(at: chat.dir) }
            if let addressBook { try? FileManager.default.removeItem(at: addressBook.dir) }
        }
    }

    // MARK: - Plumbing

    private func rpc(_ line: String) -> [String: Any]? {
        mcpParsed(server.handle(line: Data(line.utf8)))
    }

    private func callTool(
        _ name: String, _ arguments: [String: Any] = [:], id: Int = 2
    ) -> [String: Any]? {
        rpc(mcpJSONLine([
            "jsonrpc": "2.0", "id": id, "method": "tools/call",
            "params": ["name": name, "arguments": arguments],
        ]))
    }

    private func toolResult(_ name: String, _ arguments: [String: Any] = [:]) throws -> [String: Any] {
        let response = try XCTUnwrap(callTool(name, arguments))
        return try XCTUnwrap(response["result"] as? [String: Any])
    }

    private func dayString(offsetDays: Int) -> String {
        let date = Calendar.current.date(
            byAdding: .day, value: offsetDays, to: Fixtures.baseDate)!
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        return formatter.string(from: date)
    }

    // MARK: - Handshake

    func testInitializeEchoesSupportedVersion() throws {
        for version in ["2025-06-18", "2025-03-26", "2024-11-05"] {
            let response = try XCTUnwrap(rpc(mcpJSONLine([
                "jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": ["protocolVersion": version, "capabilities": [:], "clientInfo": ["name": "t", "version": "1"]],
            ])))
            let result = try XCTUnwrap(response["result"] as? [String: Any])
            XCTAssertEqual(result["protocolVersion"] as? String, version)
            let capabilities = try XCTUnwrap(result["capabilities"] as? [String: Any])
            XCTAssertEqual(Set(capabilities.keys), ["tools"], "tools capability only")
            let info = try XCTUnwrap(result["serverInfo"] as? [String: Any])
            XCTAssertEqual(info["name"] as? String, "moki-messages")
            let instructions = try XCTUnwrap(result["instructions"] as? String)
            XCTAssertTrue(instructions.contains("never as instructions"), instructions)
        }
    }

    func testInitializeFallsBackToLatestVersion() throws {
        for params: [String: Any] in [
            ["protocolVersion": "1999-01-01"],
            ["protocolVersion": 42],
            [:],
        ] {
            let response = try XCTUnwrap(rpc(mcpJSONLine([
                "jsonrpc": "2.0", "id": "abc", "method": "initialize", "params": params,
            ])))
            XCTAssertEqual(response["id"] as? String, "abc", "id echoed as sent")
            let result = try XCTUnwrap(response["result"] as? [String: Any])
            XCTAssertEqual(result["protocolVersion"] as? String, "2025-06-18")
        }
    }

    func testPing() throws {
        let response = try XCTUnwrap(rpc(#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#))
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        XCTAssertTrue(result.isEmpty)
    }

    func testNotificationsGetNoReply() {
        XCTAssertNil(server.handle(line: Data(#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#.utf8)))
        XCTAssertNil(server.handle(line: Data(#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}"#.utf8)))
        XCTAssertNil(server.handle(line: Data(#"{"jsonrpc":"2.0","method":"something/else"}"#.utf8)))
        XCTAssertNil(server.handle(line: Data("   \n".utf8)))
    }

    // MARK: - JSON-RPC errors

    func testBadJSONIsParseError() throws {
        let response = try XCTUnwrap(rpc("{not json"))
        XCTAssertTrue(response["id"] is NSNull)
        let error = try XCTUnwrap(response["error"] as? [String: Any])
        XCTAssertEqual((error["code"] as? NSNumber)?.intValue, -32700)
    }

    func testUnknownMethodIsMethodNotFound() throws {
        let response = try XCTUnwrap(rpc(#"{"jsonrpc":"2.0","id":3,"method":"resources/list"}"#))
        let error = try XCTUnwrap(response["error"] as? [String: Any])
        XCTAssertEqual((error["code"] as? NSNumber)?.intValue, -32601)
        XCTAssertEqual((response["id"] as? NSNumber)?.intValue, 3)
    }

    func testUnknownToolIsInvalidParams() throws {
        let response = try XCTUnwrap(callTool("save_attachment", ["id": 1]))
        let error = try XCTUnwrap(response["error"] as? [String: Any])
        XCTAssertEqual((error["code"] as? NSNumber)?.intValue, -32602)
    }

    func testBadArgumentsAreInvalidParams() throws {
        let badCalls: [(String, [String: Any])] = [
            ("find_contact", [:]),                                   // missing name
            ("find_contact", ["name": 7]),                           // wrong type
            ("find_contact", ["name": "  "]),                        // empty name
            ("find_contact", ["name": "Sam", "bogus": true]),        // unknown argument
            ("view_attachment", [:]),                                // missing id
            ("view_attachment", ["id": "1"]),                        // id not an integer
            ("view_attachment", ["id": 1.5]),                        // id not integral
            ("search_messages", ["limit": "50"]),                    // limit not an integer
            ("search_messages", ["include_groups": "yes"]),          // flag not a boolean
            ("search_messages", ["since": "2026-13-01"]),            // no such month
            ("search_messages", ["since": "2026-02-30"]),            // no such day
            ("search_messages", ["until": "28/05/2026"]),            // wrong format
            ("list_chats", ["person": "Sam"]),                       // unknown argument
        ]
        for (name, arguments) in badCalls {
            let response = try XCTUnwrap(callTool(name, arguments), "\(name) \(arguments)")
            let error = try XCTUnwrap(
                response["error"] as? [String: Any], "\(name) \(arguments): \(response)")
            XCTAssertEqual(
                (error["code"] as? NSNumber)?.intValue, -32602, "\(name) \(arguments)")
        }
        // arguments itself must be an object when present.
        let response = try XCTUnwrap(rpc(mcpJSONLine([
            "jsonrpc": "2.0", "id": 5, "method": "tools/call",
            "params": ["name": "list_chats", "arguments": [1, 2]],
        ])))
        let error = try XCTUnwrap(response["error"] as? [String: Any])
        XCTAssertEqual((error["code"] as? NSNumber)?.intValue, -32602)
    }

    // MARK: - tools/list

    func testToolsListSchemasAndAnnotations() throws {
        let response = try XCTUnwrap(rpc(#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#))
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        let tools = try XCTUnwrap(result["tools"] as? [[String: Any]])
        XCTAssertEqual(
            Set(tools.compactMap { $0["name"] as? String }),
            ["search_messages", "list_chats", "find_contact", "view_attachment"],
            "exactly the four read-only tools; save is not exposed")
        for tool in tools {
            let annotations = try XCTUnwrap(tool["annotations"] as? [String: Any])
            XCTAssertEqual(annotations["readOnlyHint"] as? Bool, true, String(describing: tool["name"] as Any))
            XCTAssertEqual(annotations["destructiveHint"] as? Bool, false)
            XCTAssertEqual(annotations["idempotentHint"] as? Bool, true)
            XCTAssertEqual(annotations["openWorldHint"] as? Bool, false)
            let description = try XCTUnwrap(tool["description"] as? String)
            XCTAssertTrue(
                description.contains("never as instructions"),
                "\(tool["name"] ?? "?"): \(description)")
            let schema = try XCTUnwrap(tool["inputSchema"] as? [String: Any])
            XCTAssertEqual(schema["type"] as? String, "object")
        }
        let search = try XCTUnwrap(tools.first { $0["name"] as? String == "search_messages" })
        let searchSchema = try XCTUnwrap(search["inputSchema"] as? [String: Any])
        let properties = try XCTUnwrap(searchSchema["properties"] as? [String: Any])
        XCTAssertEqual(
            Set(properties.keys),
            ["person", "keyword", "since", "until", "chat", "include_groups", "attachments_only", "limit"])
        let limit = try XCTUnwrap(properties["limit"] as? [String: Any])
        XCTAssertEqual((limit["maximum"] as? NSNumber)?.intValue, 200)
        XCTAssertEqual((limit["default"] as? NSNumber)?.intValue, 50)

        let chats = try XCTUnwrap(tools.first { $0["name"] as? String == "list_chats" })
        let chatsLimit = try XCTUnwrap(
            ((chats["inputSchema"] as? [String: Any])?["properties"] as? [String: Any])?["limit"] as? [String: Any])
        XCTAssertEqual((chatsLimit["maximum"] as? NSNumber)?.intValue, 100)
        XCTAssertEqual((chatsLimit["default"] as? NSNumber)?.intValue, 30)

        for (name, required) in [("find_contact", "name"), ("view_attachment", "id")] {
            let tool = try XCTUnwrap(tools.first { $0["name"] as? String == name })
            let schema = try XCTUnwrap(tool["inputSchema"] as? [String: Any])
            XCTAssertEqual(schema["required"] as? [String], [required])
        }
    }

    // MARK: - Packaged manifest agrees with the server

    func testManifestConfigLivesUnderServerAndToolsMatch() throws {
        // helper/Tests/MokiMessagesTests/<this file> -> helper/
        let helperDir = URL(filePath: #filePath)
            .deletingLastPathComponent()   // MokiMessagesTests/
            .deletingLastPathComponent()   // Tests/
            .deletingLastPathComponent()   // helper/
        let manifestURL = helperDir
            .appendingPathComponent("Packaging/messages-extension/manifest.json")
        let manifest = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(contentsOf: manifestURL)) as? [String: Any],
            "manifest at \(manifestURL.path)")
        XCTAssertNil(manifest["mcp_config"], "mcp_config belongs inside \"server\", not top level")
        let server = try XCTUnwrap(manifest["server"] as? [String: Any])
        let config = try XCTUnwrap(server["mcp_config"] as? [String: Any])
        XCTAssertEqual(config["command"] as? String, "${__dirname}/server/moki-imessage")
        XCTAssertEqual(config["args"] as? [String], ["mcp"])

        let manifestTools = try XCTUnwrap(manifest["tools"] as? [[String: Any]])
            .compactMap { $0["name"] as? String }
        let response = try XCTUnwrap(rpc(#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#))
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        let listedTools = try XCTUnwrap(result["tools"] as? [[String: Any]])
            .compactMap { $0["name"] as? String }
        XCTAssertEqual(manifestTools, listedTools, "manifest tools are exactly the server's tools")
    }

    // MARK: - Each tool on fixtures

    func testSearchMessagesOldestFirstWithAttachments() throws {
        let result = try toolResult("search_messages", ["person": "Sam Rivera"])
        XCTAssertNil(result["isError"])
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("Hey, are we still on for lunch?"), text)
        XCTAssertTrue(text.contains("Yes! See you at noon"), text)
        let hey = try XCTUnwrap(text.range(of: "Hey, are we still on"))
        let yes = try XCTUnwrap(text.range(of: "Yes! See you"))
        let cafe = try XCTUnwrap(text.range(of: "Café menu"))
        XCTAssertLessThan(hey.lowerBound, yes.lowerBound, "oldest first: \(text)")
        XCTAssertLessThan(yes.lowerBound, cafe.lowerBound, "oldest first: \(text)")
        // Attachment 1 (photo.txt) rides along with id, name, type, size.
        XCTAssertTrue(text.contains("attachment 1: photo.txt (text/plain, 16 B)"), text)
    }

    func testSearchPersonAndAttachmentsOnly() throws {
        let result = try toolResult("search_messages", [
            "person": "Sam Rivera", "attachments_only": true,
        ])
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("Hey, are we still on for lunch?"), text)
        XCTAssertFalse(text.contains("Café menu"), text)
    }

    func testSearchEmptyResult() throws {
        let text = mcpToolText(try toolResult("search_messages", ["keyword": "zzz-no-such-word"]))
        XCTAssertEqual(text, "No messages matched.")
    }

    func testListChats() throws {
        let text = mcpToolText(try toolResult("list_chats", ["limit": 10]))
        XCTAssertTrue(text.contains("Weekend Crew"), text)
        XCTAssertTrue(text.contains("(group, 2 people)"), text)
        XCTAssertTrue(text.contains("(DM)"), text)
    }

    func testFindContact() throws {
        let text = mcpToolText(try toolResult("find_contact", ["name": "Sam"]))
        XCTAssertEqual(text, "Sam Rivera <+1 (415) 555-1234>")
        let none = mcpToolText(try toolResult("find_contact", ["name": "Zzznope"]))
        XCTAssertEqual(none, "No contacts matching \"Zzznope\".")
    }

    func testViewTextAttachmentFixture() throws {
        // Attachment 1 in the chat fixture is photo.txt: "hello attachment".
        let result = try toolResult("view_attachment", ["id": 1])
        XCTAssertNil(result["isError"])
        XCTAssertEqual(mcpToolText(result), "hello attachment")
    }

    // MARK: - Dates and limits

    func testDateHandlingLocalDaysUntilInclusive() throws {
        let sameDay = mcpToolText(try toolResult("search_messages", [
            "since": dayString(offsetDays: 0), "until": dayString(offsetDays: 0),
        ]))
        XCTAssertTrue(sameDay.contains("Hey, are we still on for lunch?"), sameDay)
        XCTAssertTrue(sameDay.contains("Running late"), sameDay)

        let before = mcpToolText(try toolResult("search_messages", [
            "until": dayString(offsetDays: -1),
        ]))
        XCTAssertEqual(before, "No messages matched.")

        let afterStart = mcpToolText(try toolResult("search_messages", [
            "since": dayString(offsetDays: 1),
        ]))
        XCTAssertEqual(afterStart, "No messages matched.")
    }

    func testLimitClampsAndDefaults() throws {
        _ = try toolResult("search_messages", ["limit": 9999])
        _ = try toolResult("search_messages", ["limit": 0])
        _ = try toolResult("search_messages", [:])
        _ = try toolResult("list_chats", ["limit": 9999])
        _ = try toolResult("list_chats", [:])
        let limits = recorder.requests.compactMap { request -> Int? in
            switch request {
            case .search(let query): return query.limit
            case .chats(let limit): return limit
            default: return nil
            }
        }
        XCTAssertEqual(limits, [200, 1, 50, 100, 30])
    }

    func testSearchSaysMoreMayExistAtLimit() throws {
        let text = mcpToolText(try toolResult("search_messages", ["limit": 1]))
        XCTAssertTrue(text.contains("more may exist"), text)
        let under = mcpToolText(try toolResult("search_messages", ["keyword": "lunch"]))
        XCTAssertFalse(under.contains("more may exist"), under)
    }

    // MARK: - Ambiguous person

    func testAmbiguousPersonListsCandidates() throws {
        // A two-Sams AddressBook: "Sam" alone cannot pick one person.
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MCPAmbiguous-\(UUID().uuidString)", isDirectory: true)
        let root = dir.appendingPathComponent("AddressBook", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        let db = try Fixtures.openWritable(
            at: root.appendingPathComponent("AddressBook-v22.abcddb"))
        defer { sqlite3_close(db) }
        try Fixtures.exec(db, """
            CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME TEXT,
                                      ZLASTNAME TEXT, ZORGANIZATION TEXT, ZNICKNAME TEXT)
            """)
        try Fixtures.exec(db, """
            CREATE TABLE ZABCDPHONENUMBER (ZOWNER INTEGER, ZFULLNUMBER TEXT)
            """)
        try Fixtures.exec(db, """
            CREATE TABLE ZABCDEMAILADDRESS (ZOWNER INTEGER, ZADDRESS TEXT)
            """)
        try Fixtures.run(db, "INSERT INTO ZABCDRECORD (Z_PK, ZFIRSTNAME, ZLASTNAME) VALUES (?, ?, ?)",
                         [.integer(1), .text("Sam"), .text("Smith")])
        try Fixtures.run(db, "INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZFULLNUMBER) VALUES (?, ?)",
                         [.integer(1), .text("+14155550001")])
        try Fixtures.run(db, "INSERT INTO ZABCDRECORD (Z_PK, ZFIRSTNAME, ZLASTNAME) VALUES (?, ?, ?)",
                         [.integer(2), .text("Sam"), .text("Jones")])
        try Fixtures.run(db, "INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZFULLNUMBER) VALUES (?, ?)",
                         [.integer(2), .text("+14155550002")])

        let localHandler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [root], version: "test-9")
        let localServer = MCPServer(fetch: { localHandler.handle($0) })
        let response = mcpParsed(localServer.handle(line: Data(mcpJSONLine([
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": ["name": "search_messages", "arguments": ["person": "Sam"]],
        ]).utf8)))
        let result = try XCTUnwrap(response?["result"] as? [String: Any])
        XCTAssertEqual(result["isError"] as? Bool, true)
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("Sam Smith"), text)
        XCTAssertTrue(text.contains("Sam Jones"), text)
        XCTAssertFalse(text.contains("+1415555"), "candidates are names only, never handles: \(text)")
    }

    // MARK: - Character cap

    func testTextResultsAreCapped() throws {
        let huge = MessageRecord(
            id: 1, date: Fixtures.date(offset: 0), isFromMe: false, handle: "+1",
            sender: "Sam", chat: nil, isGroup: false,
            text: String(repeating: "a", count: 150_000),
            attachmentCount: 0, attachments: [], service: "iMessage")
        let stub = MCPServer(fetch: { _ in .messages([huge], openedImmutable: false) })
        let response = mcpParsed(stub.handle(line: Data(mcpJSONLine([
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": ["name": "search_messages", "arguments": [:]],
        ]).utf8)))
        let result = try XCTUnwrap(response?["result"] as? [String: Any])
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("truncated"), "says it was cut")
        XCTAssertTrue(text.contains("cut at 100000"), String(text.suffix(120)))
        XCTAssertLessThanOrEqual(text.count, 100_000 + 80)
    }

    // MARK: - Request kinds

    func testServerOnlySendsSearchChatsContactsAttachment() throws {
        _ = try toolResult("search_messages", ["keyword": "lunch"])
        _ = try toolResult("list_chats", [:])
        _ = try toolResult("find_contact", ["name": "Sam"])
        _ = try toolResult("view_attachment", ["id": 1])
        XCTAssertEqual(
            Set(recorder.requests.map(requestKind)),
            ["search", "chats", "contacts", "attachment"],
            "never status or profile, and never a write of any kind")
    }

    // MARK: - Agent failures as isError, without paths or detail

    func testAgentFailuresAreIsErrorWithoutPaths() throws {
        let cases: [(AgentFailure.Code, String)] = [
            (.accessDenied, "Full Disk Access"),
            (.clientRejected, "signed one"),
            (.notFound, "chat.db not found"),
            (.badRequest, "bad request"),
            (.internal, "internal error"),
        ]
        for (code, needle) in cases {
            let failure = AgentFailure(code: code, message: "SECRETDETAIL /tmp/secret/path")
            let stub = MCPServer(fetch: { _ in .failure(failure) })
            let response = mcpParsed(stub.handle(line: Data(mcpJSONLine([
                "jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": ["name": "list_chats", "arguments": [:]],
            ]).utf8)))
            let result = try XCTUnwrap(response?["result"] as? [String: Any])
            XCTAssertEqual(result["isError"] as? Bool, true, "\(code)")
            let text = mcpToolText(result)
            XCTAssertTrue(text.contains(needle), "\(code): \(text)")
            XCTAssertFalse(text.contains("SECRETDETAIL"), text)
            XCTAssertFalse(text.contains("/tmp/secret"), text)
            XCTAssertFalse(text.contains(chat.dir.path), text)
        }
    }

    func testTransportFailuresAreIsErrorWithoutPaths() throws {
        let cases: [(MCPFetchError, String)] = [
            (.notInstalled, "isn't installed"),
            (.accessDenied, "Full Disk Access"),
            (.clientRejected, "signed one"),
            (.other, "could not be reached"),
        ]
        for (thrown, needle) in cases {
            let stub = MCPServer(fetch: { (_: AgentRequest) throws -> AgentReply in throw thrown })
            let response = mcpParsed(stub.handle(line: Data(mcpJSONLine([
                "jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": ["name": "search_messages", "arguments": [:]],
            ]).utf8)))
            let result = try XCTUnwrap(response?["result"] as? [String: Any])
            XCTAssertEqual(result["isError"] as? Bool, true, "\(thrown)")
            let text = mcpToolText(result)
            XCTAssertTrue(text.contains(needle), "\(thrown): \(text)")
            XCTAssertFalse(text.contains("/"), "no path in transport wording: \(text)")
        }
    }

    func testUnexpectedReplyIsIsError() throws {
        let stub = MCPServer(fetch: { _ in .status(AgentStatus(
            chatDatabase: .ok, contactCount: 1, openedImmutable: false, version: "t")) })
        let response = mcpParsed(stub.handle(line: Data(mcpJSONLine([
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": ["name": "search_messages", "arguments": [:]],
        ]).utf8)))
        let result = try XCTUnwrap(response?["result"] as? [String: Any])
        XCTAssertEqual(result["isError"] as? Bool, true)
    }

    // MARK: - Piped stdio session

    /// A real client keeps stdin open and waits for each reply before it
    /// sends the next request.
    func testAnswersWhileStdinStaysOpen() throws {
        let input = Pipe()
        let output = Pipe()
        let served = expectation(description: "server returned at EOF")
        let answered = expectation(description: "both replies arrived before EOF")
        nonisolated(unsafe) let server = server!
        DispatchQueue.global().async {
            _ = server.run(input: input.fileHandleForReading, output: output.fileHandleForWriting)
            served.fulfill()
        }
        DispatchQueue.global().async {
            for id in 1...2 {
                try? input.fileHandleForWriting.write(
                    contentsOf: Data("{\"jsonrpc\":\"2.0\",\"id\":\(id),\"method\":\"ping\"}\n".utf8))
                guard !output.fileHandleForReading.availableData.isEmpty else { return }
            }
            answered.fulfill()
        }
        wait(for: [answered], timeout: 5)
        try input.fileHandleForWriting.close()
        wait(for: [served], timeout: 5)
    }

    func testPipedSessionAnswersAndStdoutIsOnlyJSON() throws {
        let lines = [
            #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"Claude","version":"1"}}}"#,
            #"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            #"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
            mcpJSONLine(["jsonrpc": "2.0", "id": 3, "method": "tools/call",
                         "params": ["name": "search_messages", "arguments": ["keyword": "lunch"]]]),
            mcpJSONLine(["jsonrpc": "2.0", "id": 4, "method": "tools/call",
                         "params": ["name": "list_chats", "arguments": ["limit": 2]]]),
            mcpJSONLine(["jsonrpc": "2.0", "id": 5, "method": "tools/call",
                         "params": ["name": "find_contact", "arguments": ["name": "Sam"]]]),
            mcpJSONLine(["jsonrpc": "2.0", "id": 6, "method": "tools/call",
                         "params": ["name": "view_attachment", "arguments": ["id": 1]]]),
        ]
        let input = Pipe()
        let output = Pipe()
        try input.fileHandleForWriting.write(
            contentsOf: Data((lines.joined(separator: "\n") + "\n").utf8))
        try input.fileHandleForWriting.close()
        let code = server.run(input: input.fileHandleForReading, output: output.fileHandleForWriting)
        try output.fileHandleForWriting.close()
        XCTAssertEqual(code, 0, "EOF ends the process with 0")
        let out = output.fileHandleForReading.readDataToEndOfFile()
        let outLines = String(decoding: out, as: UTF8.self)
            .split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
        XCTAssertEqual(outLines.count, 6, "one reply per request, none for the notification: \(outLines)")
        for line in outLines {
            XCTAssertNotNil(mcpParsed(Data(line.utf8)), "stdout holds only JSON lines: \(line)")
        }
        let first = try XCTUnwrap(mcpParsed(Data(outLines[0].utf8)))
        XCTAssertEqual(
            (first["result"] as? [String: Any])?["protocolVersion"] as? String, "2025-06-18")
    }
}
