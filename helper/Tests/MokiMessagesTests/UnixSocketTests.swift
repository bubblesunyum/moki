import Foundation
import XCTest
@testable import MokiMessages

/// Transport tests for UnixSocket. Each test uses a short temp path under
/// /tmp (e.g. /tmp/mm-<uuid8>/s.sock) so the path fits sockaddr_un's
/// 104-byte sun_path.
final class UnixSocketTests: XCTestCase {
    /// Mutable box for values produced on the server thread.
    private final class Box<T>: @unchecked Sendable {
        var value: T
        init(_ value: T) { self.value = value }
    }

    private static let day = Date(timeIntervalSince1970: 1_780_000_100)

    private func makeSocketDir() -> (dir: String, path: String) {
        let short = String(UUID().uuidString.prefix(8)).lowercased()
        let dir = "/tmp/mm-\(short)"
        return (dir, dir + "/s.sock")
    }

    private func rawConnect(to path: String) throws -> Int32 {
        var addr = try UnixSocket.makeSocketAddress(path: path)
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw SocketError.io(errno: errno) }
        var ok = false
        defer { if !ok { close(fd) } }
        let rc: Int32 = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sptr in
                connect(fd, sptr, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard rc == 0 else { throw SocketError.io(errno: errno) }
        var one: Int32 = 1
        _ = setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one,
                       socklen_t(MemoryLayout<Int32>.size))
        ok = true
        return fd
    }

    /// Runs one client/server exchange: the server accepts on a background
    /// thread, records the request bytes and peer credentials, and answers
    /// with reply; the client uses UnixSocket.request. Returns what each
    /// side saw.
    @discardableResult
    private func roundTrip(
        request: AgentRequest, reply: AgentReply, timeout: TimeInterval = 10,
        file: StaticString = #filePath, line: UInt = #line
    ) throws -> (serverSaw: AgentRequest, clientGot: AgentReply,
                 peerUID: uid_t?, peerToken: audit_token_t?) {
        let (dir, path) = makeSocketDir()
        let listenFD = try UnixSocket.listen(path: path)
        defer { close(listenFD) }
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let serverData = Box<Data?>(nil)
        let serverError = Box<Error?>(nil)
        let serverUID = Box<uid_t?>(nil)
        let serverToken = Box<audit_token_t?>(nil)
        let group = DispatchGroup()
        group.enter()
        Thread.detachNewThread {
            do {
                let conn = try UnixSocket.accept(listenFD)
                defer { close(conn) }
                serverUID.value = UnixSocket.peerUID(fd: conn)
                serverToken.value = UnixSocket.peerAuditToken(fd: conn)
                serverData.value = try UnixSocket.readRequest(fd: conn, timeout: 10)
                try UnixSocket.writeReply(reply, fd: conn)
            } catch {
                serverError.value = error
            }
            group.leave()
        }
        var clientReply: AgentReply?
        var clientError: Error?
        do {
            clientReply = try UnixSocket.request(request, socketPath: path, timeout: timeout)
        } catch {
            clientError = error
        }
        XCTAssertEqual(group.wait(timeout: .now() + 15), .success,
                       "server thread did not finish", file: file, line: line)
        if let clientError { throw clientError }
        if let serverError = serverError.value { throw serverError }
        XCTAssertEqual(clientReply, reply, file: file, line: line)
        let raw = try XCTUnwrap(serverData.value, "server got no request",
                                file: file, line: line)
        let saw = try WireCoding.decoder.decode(AgentRequest.self, from: raw)
        XCTAssertEqual(saw, request, file: file, line: line)
        return (saw, clientReply!, serverUID.value, serverToken.value)
    }

    // MARK: - Round trips (every AgentRequest and AgentReply case)

    func testRoundTripAllCases() throws {
        let date = Self.day
        let query = MessageQuery(
            person: "Sam", keyword: "lunch", since: date,
            until: date.addingTimeInterval(3600), chat: "Weekend",
            includeGroups: true, includeReactions: true, limit: 10)
        let message = MessageRecord(
            id: 7, date: date, isFromMe: false, handle: "+14155551234",
            sender: "Sam Rivera", chat: "Weekend Crew", isGroup: true,
            text: "hey", attachmentCount: 0, service: "iMessage")
        let chat = ChatSummary(
            id: 2, name: "Weekend Crew", participants: ["Sam Rivera"],
            isGroup: true, messageCount: 3, lastDate: date)
        let status = AgentStatus(
            chatDatabase: .ok, contactCount: 42, openedImmutable: true, version: "1.2.3")
        let cases: [(AgentRequest, AgentReply)] = [
            (.search(query), .messages([message], openedImmutable: true)),
            (.chats(limit: 25), .chats([chat], openedImmutable: true)),
            (.contacts(name: "Sam"), .contacts([ContactMatch(name: "Sam", handles: ["x"])])),
            (.status, .status(status)),
            (.search(MessageQuery(keyword: "zzz")),
             .failure(AgentFailure(code: .accessDenied, message: "nope"))),
        ]
        for (i, (request, reply)) in cases.enumerated() {
            let (_, got, _, _) = try roundTrip(request: request, reply: reply)
            XCTAssertEqual(got, reply, "case \(i)")
        }
    }

    func testPeerCredentials() throws {
        let status = AgentStatus(
            chatDatabase: .ok, contactCount: nil, openedImmutable: true, version: "v")
        let (_, _, uid, token) = try roundTrip(
            request: .status, reply: .status(status))
        XCTAssertEqual(uid, getuid())
        XCTAssertNotNil(token)
    }

    // MARK: - Limits and errors

    func testOversizedRequestIsTooLarge() throws {
        let (dir, path) = makeSocketDir()
        let listenFD = try UnixSocket.listen(path: path)
        defer { close(listenFD) }
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let outcome = Box<SocketError?>(nil)
        let group = DispatchGroup()
        group.enter()
        Thread.detachNewThread {
            do {
                let conn = try UnixSocket.accept(listenFD)
                defer { close(conn) }
                _ = try UnixSocket.readRequest(fd: conn, timeout: 10)
            } catch let error as SocketError {
                outcome.value = error
            } catch {
                // Any non-SocketError is unexpected; leave outcome nil.
            }
            group.leave()
        }
        let fd = try rawConnect(to: path)
        defer { close(fd) }
        // More than maxRequestBytes with no newline; the server must refuse
        // before reading it all. Write errors (EPIPE after the server
        // closes) are expected and ignored.
        let junk = Data(repeating: 0x78, count: AgentWire.maxRequestBytes + 1024)
        _ = junk.withUnsafeBytes { raw in
            write(fd, raw.baseAddress!, raw.count)
        }
        _ = shutdown(fd, SHUT_WR)
        XCTAssertEqual(group.wait(timeout: .now() + 15), .success)
        XCTAssertEqual(outcome.value, .tooLarge)
    }

    func testMissingPathIsNotRunning() {
        let short = String(UUID().uuidString.prefix(8)).lowercased()
        let missing = "/tmp/mm-\(short)/s.sock"
        XCTAssertThrowsError(
            try UnixSocket.request(.status, socketPath: missing, timeout: 2)
        ) { error in
            XCTAssertEqual(error as? SocketError, .notRunning(path: missing))
        }
    }

    func testClientTimeout() throws {
        let (dir, path) = makeSocketDir()
        let listenFD = try UnixSocket.listen(path: path)
        defer { close(listenFD) }
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let group = DispatchGroup()
        group.enter()
        Thread.detachNewThread {
            // Accept and never answer: the client must time out.
            if let conn = try? UnixSocket.accept(listenFD) {
                sleep(2)
                close(conn)
            }
            group.leave()
        }
        XCTAssertThrowsError(
            try UnixSocket.request(.status, socketPath: path, timeout: 1)
        ) { error in
            XCTAssertEqual(error as? SocketError, .timedOut)
        }
        XCTAssertEqual(group.wait(timeout: .now() + 15), .success)
    }

    func testWriteReplyTimesOutWhenPeerNeverReads() throws {
        let (dir, path) = makeSocketDir()
        let listenFD = try UnixSocket.listen(path: path)
        defer { close(listenFD) }
        defer { try? FileManager.default.removeItem(atPath: dir) }
        // A reply far larger than any socket buffer: the writer must fill
        // the buffer and then hit the deadline instead of blocking forever.
        let bigText = String(repeating: "x", count: 4096)
        let messages = (0..<1000).map { i in
            MessageRecord(
                id: Int64(i), date: Self.day, isFromMe: false,
                handle: "+10000000000", sender: "s", chat: "c",
                isGroup: false, text: bigText, attachmentCount: 0,
                service: "iMessage")
        }
        let reply = AgentReply.messages(messages, openedImmutable: false)
        let outcome = Box<Error?>(nil)
        let group = DispatchGroup()
        group.enter()
        Thread.detachNewThread {
            do {
                let conn = try UnixSocket.accept(listenFD)
                defer { close(conn) }
                // Never read on the other end: writeReply must time out.
                try UnixSocket.writeReply(reply, fd: conn, timeout: 1)
            } catch {
                outcome.value = error
            }
            group.leave()
        }
        // The peer connects and then never reads.
        let fd = try rawConnect(to: path)
        defer { close(fd) }
        XCTAssertEqual(group.wait(timeout: .now() + 15), .success)
        XCTAssertEqual(outcome.value as? SocketError, .timedOut)
    }

    func testLongPathIsProtocolError() {
        let long = "/tmp/" + String(repeating: "x", count: 200) + "/s.sock"
        XCTAssertThrowsError(try UnixSocket.listen(path: long)) { error in
            guard case .protocolError = error as? SocketError else {
                return XCTFail("expected .protocolError, got \(error)")
            }
        }
        XCTAssertThrowsError(
            try UnixSocket.request(.status, socketPath: long, timeout: 1)
        ) { error in
            guard case .protocolError = error as? SocketError else {
                return XCTFail("expected .protocolError, got \(error)")
            }
        }
    }

    // MARK: - listen() permissions

    func testListenCreatesDir0700AndSocket0600() throws {
        let (dir, path) = makeSocketDir()
        let listenFD = try UnixSocket.listen(path: path)
        defer { close(listenFD) }
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let dirAttrs = try FileManager.default.attributesOfItem(atPath: dir)
        XCTAssertEqual((dirAttrs[.posixPermissions] as? NSNumber)?.uint16Value, 0o700)
        let sockAttrs = try FileManager.default.attributesOfItem(atPath: path)
        XCTAssertEqual((sockAttrs[.posixPermissions] as? NSNumber)?.uint16Value, 0o600)
        XCTAssertEqual(sockAttrs[.type] as? FileAttributeType, .typeSocket)
    }
}
