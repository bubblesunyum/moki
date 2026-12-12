import Darwin
import Foundation

// Unix-domain socket transport between moki-imessage (client) and
// moki-messages-agent (server). AF_UNIX + SOCK_STREAM only; no network
// family, no ports. One request per connection: the client writes one
// JSON object and a "\n", shuts down its write side, then reads one
// JSON object and a "\n" back. Timeouts use poll(); every locally
// created fd is closed on every path out.

public enum SocketError: Error, Equatable, Sendable {
    case notRunning(path: String) // ENOENT / ECONNREFUSED: agent not installed or not loaded
    case timedOut
    case tooLarge
    case io(errno: Int32)
    case protocolError(String)
}

public enum UnixSocket {
    /// sockaddr_un for path. sun_path is 104 bytes including the NUL, so a
    /// path of 104 or more UTF-8 bytes cannot be represented.
    internal static func makeSocketAddress(path: String) throws -> sockaddr_un {
        let bytes = Array(path.utf8)
        guard bytes.count < 104 else {
            throw SocketError.protocolError("socket path too long (\(bytes.count) bytes): \(path)")
        }
        var addr = sockaddr_un()
        memset(&addr, 0, MemoryLayout<sockaddr_un>.size)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        addr.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &addr.sun_path) { raw in
            let dst = raw.baseAddress!.assumingMemoryBound(to: CChar.self)
            for (i, b) in bytes.enumerated() { dst[i] = CChar(b) }
            dst[bytes.count] = 0
        }
        return addr
    }

    /// Client: connect (AF_UNIX, SOCK_STREAM only), write JSON(request)+"\n",
    /// shut down the write side, read one line, decode AgentReply.
    public static func request(
        _ request: AgentRequest, socketPath: String, timeout: TimeInterval = 30
    ) throws -> AgentReply {
        let encoded: Data
        do {
            encoded = try WireCoding.encoder.encode(request)
        } catch {
            throw SocketError.protocolError("cannot encode request: \(error.localizedDescription)")
        }
        let deadline = Date(timeIntervalSinceNow: timeout)
        let fd = try connectTo(socketPath: socketPath, deadline: deadline)
        defer { close(fd) }
        var payload = encoded
        payload.append(0x0A)
        try writeAll(fd: fd, data: payload, deadline: deadline)
        guard shutdown(fd, SHUT_WR) == 0 else { throw SocketError.io(errno: errno) }
        let line = try readLine(fd: fd, maxBytes: AgentWire.maxReplyBytes, deadline: deadline)
        do {
            return try WireCoding.decoder.decode(AgentReply.self, from: line)
        } catch {
            throw SocketError.protocolError("cannot decode reply: \(error.localizedDescription)")
        }
    }

    /// Server, for dev/tests only (in production launchd owns the socket):
    /// ensure the parent dir exists with mode 0700, unlink a stale socket,
    /// bind, chmod the socket 0600, listen. Returns the listening fd.
    public static func listen(path: String) throws -> Int32 {
        _ = try makeSocketAddress(path: path)
        let parent = (path as NSString).deletingLastPathComponent
        guard !parent.isEmpty else {
            throw SocketError.protocolError("socket path has no parent directory: \(path)")
        }
        do {
            try FileManager.default.createDirectory(
                atPath: parent, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: parent)
        } catch {
            throw SocketError.protocolError(
                "cannot prepare socket directory \(parent): \(error.localizedDescription)")
        }
        path.withCString { _ = unlink($0) }
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw SocketError.io(errno: errno) }
        var listening = false
        defer { if !listening { close(fd) } }
        var addr = try makeSocketAddress(path: path)
        let bound: Bool = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sptr in
                Darwin.bind(fd, sptr, socklen_t(MemoryLayout<sockaddr_un>.size)) == 0
            }
        }
        guard bound else { throw SocketError.io(errno: errno) }
        var chmodErr: Int32 = 0
        let chmodOK: Bool = path.withCString { ptr in
            if chmod(ptr, 0o600) != 0 { chmodErr = errno; return false }
            return true
        }
        guard chmodOK else {
            path.withCString { _ = unlink($0) }
            throw SocketError.io(errno: chmodErr)
        }
        setNoSigPipe(fd)
        guard Darwin.listen(fd, 128) == 0 else {
            let err = errno
            path.withCString { _ = unlink($0) }
            throw SocketError.io(errno: err)
        }
        listening = true
        return fd
    }

    public static func accept(_ listenFD: Int32) throws -> Int32 {
        while true {
            let fd = Darwin.accept(listenFD, nil, nil)
            if fd >= 0 {
                setNoSigPipe(fd)
                return fd
            }
            let err = errno
            if err == EINTR { continue }
            throw SocketError.io(errno: err)
        }
    }

    /// Reads one newline-terminated request, refusing more than
    /// AgentWire.maxRequestBytes (throws .tooLarge).
    public static func readRequest(fd: Int32, timeout: TimeInterval = 10) throws -> Data {
        try readLine(fd: fd, maxBytes: AgentWire.maxRequestBytes,
                     deadline: Date(timeIntervalSinceNow: timeout))
    }

    public static func writeReply(_ reply: AgentReply, fd: Int32, timeout: TimeInterval = 10) throws {
        let encoded: Data
        do {
            encoded = try WireCoding.encoder.encode(reply)
        } catch {
            throw SocketError.protocolError("cannot encode reply: \(error.localizedDescription)")
        }
        setNoSigPipe(fd)
        // Bound the write: a client that connects and never reads must not
        // wedge the serial agent. Briefly nonblocking so a full socket
        // buffer surfaces as EAGAIN (re-polled against the deadline) instead
        // of blocking inside write() past the deadline.
        let flags = fcntl(fd, F_GETFL)
        guard flags >= 0 else { throw SocketError.io(errno: errno) }
        let wasNonblocking = (flags & O_NONBLOCK) != 0
        if !wasNonblocking {
            guard fcntl(fd, F_SETFL, flags | O_NONBLOCK) >= 0 else {
                throw SocketError.io(errno: errno)
            }
        }
        defer {
            if !wasNonblocking { _ = fcntl(fd, F_SETFL, flags) }
        }
        var payload = encoded
        payload.append(0x0A)
        try writeAll(fd: fd, data: payload, deadline: Date(timeIntervalSinceNow: timeout))
    }

    /// UID of the peer process, or nil when the kernel will not say.
    public static func peerUID(fd: Int32) -> uid_t? {
        var uid: uid_t = 0
        var gid: gid_t = 0
        guard getpeereid(fd, &uid, &gid) == 0 else { return nil }
        return uid
    }

    /// Audit token of the peer process, or nil when the kernel will not say.
    public static func peerAuditToken(fd: Int32) -> audit_token_t? {
        var token = audit_token_t()
        var len = socklen_t(MemoryLayout<audit_token_t>.size)
        guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &len) == 0 else { return nil }
        return token
    }
}

// MARK: - Private I/O

private func setNoSigPipe(_ fd: Int32) {
    var one: Int32 = 1
    _ = setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one,
                   socklen_t(MemoryLayout<Int32>.size))
}

private func milliseconds(until deadline: Date) -> Int32 {
    let remaining = deadline.timeIntervalSinceNow
    if remaining <= 0 { return 0 }
    let ms = (remaining * 1000).rounded(.up)
    if ms >= Double(Int32.max) { return Int32.max }
    return Int32(ms)
}

/// Blocks with poll() until fd is ready for events or the deadline
/// passes. Throws .timedOut on expiry, .io on poll errors.
private func waitForReadiness(fd: Int32, events: Int16, deadline: Date) throws {
    while true {
        var pfd = pollfd(fd: fd, events: events, revents: 0)
        let rc = poll(&pfd, 1, milliseconds(until: deadline))
        if rc > 0 { return }
        if rc == 0 { throw SocketError.timedOut }
        let err = errno
        if err == EINTR {
            if Date() >= deadline { throw SocketError.timedOut }
            continue
        }
        throw SocketError.io(errno: err)
    }
}

private func writeAll(fd: Int32, data: Data, deadline: Date) throws {
    guard !data.isEmpty else { return }
    try data.withUnsafeBytes { raw in
        let base = raw.baseAddress!
        var offset = 0
        while offset < data.count {
            try waitForReadiness(fd: fd, events: Int16(POLLOUT), deadline: deadline)
            let n = write(fd, base.advanced(by: offset), data.count - offset)
            if n > 0 { offset += n; continue }
            if n == 0 { throw SocketError.io(errno: EPIPE) }
            let err = errno
            if err == EINTR || err == EAGAIN { continue }
            throw SocketError.io(errno: err)
        }
    }
}

/// Reads until a newline (0x0A) or EOF. Throws .tooLarge when more than
/// maxBytes precede the newline, .timedOut on expiry, .protocolError
/// when the peer closes with nothing to say.
private func readLine(fd: Int32, maxBytes: Int, deadline: Date) throws -> Data {
    var out = Data()
    out.reserveCapacity(min(maxBytes, 4096))
    var chunk = [UInt8](repeating: 0, count: 4096)
    while true {
        if let nl = out.firstIndex(of: 0x0A) {
            return Data(out[..<nl])
        }
        if out.count > maxBytes {
            throw SocketError.tooLarge
        }
        try waitForReadiness(fd: fd, events: Int16(POLLIN), deadline: deadline)
        let n: Int = chunk.withUnsafeMutableBytes { raw in
            read(fd, raw.baseAddress!, raw.count)
        }
        if n > 0 {
            out.append(contentsOf: chunk[..<n])
            if let nl = out.firstIndex(of: 0x0A) {
                guard nl <= maxBytes else { throw SocketError.tooLarge }
                return Data(out[..<nl])
            }
            if out.count > maxBytes { throw SocketError.tooLarge }
        } else if n == 0 {
            if out.isEmpty {
                throw SocketError.protocolError("connection closed before newline")
            }
            return out
        } else {
            let err = errno
            if err == EINTR || err == EAGAIN { continue }
            throw SocketError.io(errno: err)
        }
    }
}

/// Nonblocking connect with a poll() wait so timeouts apply to the
/// handshake too. ENOENT/ECONNREFUSED mean no listener: .notRunning.
private func connectTo(socketPath: String, deadline: Date) throws -> Int32 {
    var addr = try UnixSocket.makeSocketAddress(path: socketPath)
    let addrLen = socklen_t(MemoryLayout<sockaddr_un>.size)
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw SocketError.io(errno: errno) }
    var connected = false
    defer { if !connected { close(fd) } }
    setNoSigPipe(fd)
    let flags = fcntl(fd, F_GETFL)
    guard flags >= 0, fcntl(fd, F_SETFL, flags | O_NONBLOCK) >= 0 else {
        throw SocketError.io(errno: errno)
    }
    let rc: Int32 = withUnsafePointer(to: &addr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sptr in
            connect(fd, sptr, addrLen)
        }
    }
    if rc != 0 {
        let err = errno
        if err != EINPROGRESS && err != EINTR {
            if err == ENOENT || err == ECONNREFUSED {
                throw SocketError.notRunning(path: socketPath)
            }
            throw SocketError.io(errno: err)
        }
        try waitForReadiness(fd: fd, events: Int16(POLLOUT), deadline: deadline)
        var soErr: Int32 = 0
        var soLen = socklen_t(MemoryLayout<Int32>.size)
        guard getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) == 0 else {
            throw SocketError.io(errno: errno)
        }
        if soErr != 0 {
            if soErr == ENOENT || soErr == ECONNREFUSED {
                throw SocketError.notRunning(path: socketPath)
            }
            if soErr == ETIMEDOUT { throw SocketError.timedOut }
            throw SocketError.io(errno: soErr)
        }
    }
    guard fcntl(fd, F_SETFL, flags) >= 0 else { throw SocketError.io(errno: errno) }
    connected = true
    return fd
}
