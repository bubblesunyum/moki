import Foundation
import MokiMessages

// moki-messages-agent: the only process that holds Full Disk Access.
// launchd starts it on demand from its Unix-domain socket (no RunAtLoad, no
// KeepAlive); it answers read-only queries serially and exits after 30 s
// idle, and launchd restarts it on the next connection.
//
// Normal use takes no arguments and inherits listening fd(s) from launchd.
// `--socket PATH` is local development only: listen on PATH instead.
// Anything else is a usage error (exit 64). AF_UNIX only, never AF_INET;
// no file writes, no networking; stderr carries failure codes only, never
// message text.

// Process start, for the profile's "agent.startup" phase. Taken before
// anything else runs; dyld and runtime load before main are not visible here.
let agentProcessStart = ContinuousClock().now

// A vanishing client must drop the connection, not kill the agent: with
// SIGPIPE ignored the write fails as EPIPE and is handled like any other
// bad client.
_ = signal(SIGPIPE, SIG_IGN)

/// Idle milliseconds before the agent exits for launchd to restart on demand.
let agentIdleTimeoutMs: Int32 = 30_000

func logAgentCode(_ code: String) {
    if let data = "moki-messages-agent: \(code)\n".data(using: .utf8) {
        try? FileHandle.standardError.write(contentsOf: data)
    }
}

/// Parsed command line. `socketPath == nil` means production: inherit the
/// listening socket from launchd. A non-nil path means local development:
/// listen on that path instead.
struct AgentArguments {
    var socketPath: String?
    var insecureDevAllowAnyClient: Bool
}

/// Parses CommandLine.arguments. Exits 64 on any usage error.
func parseAgentArguments() -> AgentArguments {
    let args = CommandLine.arguments
    switch args.count {
    case 1:
        return AgentArguments(socketPath: nil, insecureDevAllowAnyClient: false)
    case 3 where args[1] == "--socket":
        return AgentArguments(socketPath: args[2], insecureDevAllowAnyClient: false)
    case 4 where args[1] == "--socket"
        && args[3] == "--insecure-dev-allow-any-client":
        return AgentArguments(socketPath: args[2], insecureDevAllowAnyClient: true)
    default:
        logAgentCode("usage")
        exit(64)
    }
}

/// Imports the listening fd(s) launchd activated for
/// `AgentWire.launchdSocketName`. Exits 1 when launchd handed us nothing.
func activatedListenFDs() -> [Int32] {
    // launch_activate_socket imports the fd array as an out-pointer to a
    // malloc'd C array: allocate a one-slot holder, read the array out on
    // success, and hand it back with free().
    var fds: [Int32] = []
    let holder = UnsafeMutablePointer<UnsafeMutablePointer<Int32>>.allocate(capacity: 1)
    defer { holder.deallocate() }
    var listenerCount = 0
    let activatedRC: Int32 = AgentWire.launchdSocketName.withCString { name in
        launch_activate_socket(name, holder, &listenerCount)
    }
    if activatedRC == 0, listenerCount > 0, UInt(bitPattern: holder.pointee) != 0 {
        let base = holder.pointee
        for i in 0 ..< listenerCount { fds.append(base[i]) }
        free(base)
    } else {
        logAgentCode("no_listeners")
        exit(1)
    }
    return fds
}

/// Answers a rejected client with the client_rejected failure and names the
/// code on stderr. Used for both the uid check and the code-signing check.
func rejectClient(fd: Int32) {
    try? UnixSocket.writeReply(
        .failure(AgentFailure(code: .clientRejected, message: "client rejected")), fd: fd)
    logAgentCode(AgentFailure.Code.clientRejected.rawValue)
}

/// Polls the listening fds until a connection arrives or the idle timeout
/// expires (exit 0, letting launchd restart us on demand). Connections are
/// served serially, one at a time.
///
/// The first time a connection is ready, the time since process start goes to
/// the handler as the agent's startup cost: under launchd the connection is
/// already queued when we start, so this is how long the client waited on
/// us. (With `--socket` the first client may arrive long after start; the
/// number then includes that idle wait.)
func runLoop(fds: [Int32], handler: AgentHandler, processStart: ContinuousClock.Instant) {
    var startupRecorded = false
    while true {
        var waiting = fds.map { pollfd(fd: $0, events: Int16(POLLIN), revents: 0) }
        let ready = waiting.withUnsafeMutableBufferPointer { buffer in
            poll(buffer.baseAddress, nfds_t(buffer.count), agentIdleTimeoutMs)
        }
        if ready == 0 {
            // Idle: exit and let launchd restart on the next connection.
            exit(0)
        }
        if ready < 0 {
            if errno == EINTR { continue }
            logAgentCode("poll_failed")
            exit(1)
        }
        if !startupRecorded {
            startupRecorded = true
            handler.recordAgentStartup(ContinuousClock().now - processStart)
        }
        for candidate in waiting where candidate.revents != 0 {
            let connection: Int32
            do {
                connection = try UnixSocket.accept(candidate.fd)
            } catch {
                logAgentCode("accept_failed")
                continue
            }
            serveAgentConnection(connection, handler: handler)
        }
    }
}

/// Answers one connection, then closes it. Never throws, never crashes:
/// every bad client is answered with a failure code (or dropped) and the
/// agent goes back to listening.
func serveAgentConnection(_ fd: Int32, handler: AgentHandler) {
    defer { Darwin.close(fd) }
    guard let peer = UnixSocket.peerUID(fd: fd), peer == getuid() else {
        rejectClient(fd: fd)
        return
    }
    // The dev bypass lives only here: `--socket PATH
    // --insecure-dev-allow-any-client` skips the signing check only when the
    // bundle carries no requirement key (a binary run outside the signed
    // app). With the key present the requirement is always enforced; without
    // the flag pair we fail closed below.
    if !agentBypassSigningCheck {
        guard let requirementText = agentRequirementText, !requirementText.isEmpty,
              PeerVerifier.isTrustedClient(fd: fd, requirementText: requirementText)
        else {
            rejectClient(fd: fd)
            return
        }
    }
    let requestData: Data
    do {
        requestData = try UnixSocket.readRequest(fd: fd)
    } catch let error as SocketError {
        // Log the case name only: associated values can carry client bytes.
        switch error {
        case .tooLarge:
            try? UnixSocket.writeReply(
                .failure(AgentFailure(code: .badRequest, message: "bad request")), fd: fd)
            logAgentCode(AgentFailure.Code.badRequest.rawValue)
        case .timedOut:
            logAgentCode("timed_out")
        case .notRunning:
            logAgentCode("not_running")
        case .io:
            logAgentCode("io")
        case .protocolError:
            logAgentCode("protocol_error")
        }
        return
    } catch {
        logAgentCode(AgentFailure.Code.internal.rawValue)
        return
    }
    let reply = handler.handle(requestData)
    if case .failure(let failure) = reply {
        logAgentCode(failure.code.rawValue)
    }
    try? UnixSocket.writeReply(reply, fd: fd)
}

// MARK: - Startup

let agentArgs = parseAgentArguments()
let isDevSocket = agentArgs.socketPath != nil

let agentListenFDs: [Int32]
if let devPath = agentArgs.socketPath {
    do {
        agentListenFDs = [try UnixSocket.listen(path: devPath)]
    } catch {
        logAgentCode("listen_failed")
        exit(1)
    }
} else {
    agentListenFDs = activatedListenFDs()
}

let agentVersion =
    (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "dev"
// One handler for the agent's lifetime: it keeps chat.db and the contacts
// warm between requests (the agent exits after 30 s idle). Not Sendable; the
// agent is single-threaded and serves connections serially.
let agentHandler = AgentHandler(version: agentVersion)
let agentRequirementText = Bundle.main.object(
    forInfoDictionaryKey: AgentWire.clientRequirementInfoKey) as? String
let agentBypassSigningCheck = isDevSocket
    && agentArgs.insecureDevAllowAnyClient
    && (agentRequirementText?.isEmpty ?? true)

runLoop(fds: agentListenFDs, handler: agentHandler, processStart: agentProcessStart)
