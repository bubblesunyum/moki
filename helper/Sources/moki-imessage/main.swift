import Foundation
import MokiMessages
import MokiMessagesMCP

// Impure runner: every command builds an AgentRequest and either asks the
// Moki Messages agent over its Unix socket (the normal path — the CLI never
// opens chat.db itself) or answers in-process via AgentHandler (direct mode:
// --db/--contacts-dir, for fixtures and development). All parsing and line
// formatting lives in CLI.swift; output here only ever renders AgentReply.

exit(runCLI(CommandLine.arguments))

func runCLI(_ argv: [String]) -> Int32 {
    let parsed: ParsedCommand
    do {
        parsed = try parseArguments(argv)
    } catch let error as ParseError {
        eprint("moki-imessage: \(error.message)")
        eprint("Try 'moki-imessage --help'.")
        return ExitCode.usage
    } catch {
        eprint("moki-imessage: \(String(describing: error))")
        return ExitCode.usage
    }
    if parsed.helpRequested {
        print(usageText)
        return ExitCode.ok
    }
    guard let command = parsed.command else {
        eprint(usageText)
        return ExitCode.usage
    }
    switch command {
    case .search(let options):
        return runSearch(globals: parsed.globals, options: options)
    case .chats(let limit, let json):
        return runChats(globals: parsed.globals, limit: limit, json: json)
    case .contacts(let name):
        return runContacts(globals: parsed.globals, name: name)
    case .doctor:
        return runDoctor(globals: parsed.globals)
    case .profile(let options, let plans):
        return runProfile(globals: parsed.globals, options: options, plans: plans)
    case .save(let options):
        return runSave(globals: parsed.globals, options: options)
    case .mcp:
        return runMCP(globals: parsed.globals)
    }
}

// MARK: - Transport

/// Transport failures, thrown by `fetchThrowing` for callers (save) that
/// must clean up before stopping.
enum FetchError: Error {
    case socket(SocketError)
    case transport(String)
}

/// One code path per command: build the request once, then either ask the
/// agent over its socket or answer in-process in direct mode (calling
/// AgentHandler directly on the decoded request — no JSON round trip, so
/// dates and every other filter survive intact). Direct mode cannot fail
/// here because the handler answers every request with a reply.
func fetchThrowing(globals: GlobalOptions, request: AgentRequest) throws -> AgentReply {
    if isDirectMode(globals) {
        let dbURL = globals.dbPath.map { URL(fileURLWithPath: $0) } ?? ChatDatabase.defaultURL
        let roots = globals.contactsDir.map { [URL(fileURLWithPath: $0, isDirectory: true)] }
            ?? ContactBook.defaultRoots
        let handler = AgentHandler(chatDatabaseURL: dbURL, contactRoots: roots, version: cliVersion)
        return handler.handle(request)
    }
    let socketPath = globals.socketPath ?? AgentWire.defaultSocketURL.path
    do {
        return try UnixSocket.request(request, socketPath: socketPath)
    } catch let error as SocketError {
        throw FetchError.socket(error)
    } catch {
        throw FetchError.transport(String(describing: error))
    }
}

/// The exiting wrapper every single-request command uses: transport
/// failures print their shared message and exit with its code.
func fetchOrExit(globals: GlobalOptions, request: AgentRequest) -> AgentReply {
    do {
        return try fetchThrowing(globals: globals, request: request)
    } catch FetchError.socket(let error) {
        exit(handleSocketError(error))
    } catch FetchError.transport(let detail) {
        eprint("moki-imessage: agent request failed: \(detail)")
        exit(ExitCode.error)
    } catch {
        eprint("moki-imessage: agent request failed")
        exit(ExitCode.error)
    }
}

/// Serves the read-only MCP tools over stdio until EOF. The fetch is
/// `fetchThrowing` with its transport failures mapped onto
/// `MCPFetchError` — the server turns those into tool results in the
/// CLI's wording and never writes anything but JSON-RPC to stdout.
/// Direct mode (--db/--contacts-dir) answers in-process, as everywhere.
func runMCP(globals: GlobalOptions) -> Int32 {
    let server = MCPServer(fetch: { request in
        do {
            return try fetchThrowing(globals: globals, request: request)
        } catch FetchError.socket(let error) {
            switch error {
            case .notRunning: throw MCPFetchError.notInstalled
            default: throw MCPFetchError.other
            }
        } catch {
            throw MCPFetchError.other
        }
    })
    return server.run()
}

/// The one request for a single-request command; save never reaches here
/// (it builds chunk requests itself), so a nil here is a programming
/// error reported as bad usage, not a trap.
func requestOrExit(_ command: Subcommand) -> AgentRequest {
    guard let request = agentRequest(for: command) else {
        eprint("moki-imessage: this command does not make a single agent request")
        exit(ExitCode.usage)
    }
    return request
}

func handleSocketError(_ error: SocketError) -> Int32 {
    switch error {
    case .notRunning:
        eprint(notInstalledMessage())
        return ExitCode.notRunning
    case .timedOut:
        eprint("moki-imessage: timed out waiting for the Moki Messages agent")
        return ExitCode.error
    case .tooLarge:
        eprint("moki-imessage: the Moki Messages agent reply was too large")
        return ExitCode.error
    case .io(let errno):
        eprint("moki-imessage: could not reach the Moki Messages agent (io errno \(errno))")
        return ExitCode.error
    case .protocolError(let detail):
        eprint("moki-imessage: bad reply from the Moki Messages agent (\(detail))")
        return ExitCode.error
    }
}

/// Shared failure mapping. The agent never puts message text in a failure,
/// so failure.message is safe to print.
func handleFailure(_ failure: AgentFailure) -> Int32 {
    switch failure.code {
    case .ambiguousPerson:
        // Only search carries a query; runSearch handles this before here.
        eprint("moki-imessage: several contacts match — use a fuller name")
        return ExitCode.error
    case .accessDenied:
        eprint(agentAccessDeniedMessage())
        return ExitCode.accessDenied
    case .clientRejected:
        eprint(clientRejectedMessage())
        return ExitCode.clientRejected
    case .notFound:
        eprint("moki-imessage: chat.db not found")
        return ExitCode.error
    case .attachmentUnavailable:
        eprint("moki-imessage: attachment unavailable (not on this Mac)")
        return ExitCode.error
    case .badRequest:
        eprint("moki-imessage: bad request to the Moki Messages agent")
        return ExitCode.error
    case .internal:
        eprint("moki-imessage: the Moki Messages agent hit an internal error")
        return ExitCode.error
    }
}

// MARK: - Reply unwrappers

/// The agent answered something other than what this command asked for.
/// Names the code only: replies never carry message text.
func unexpectedReply() -> Never {
    eprint("moki-imessage: unexpected reply from the Moki Messages agent")
    exit(ExitCode.error)
}

func messagesOrExit(_ reply: AgentReply) -> ([MessageRecord], Bool) {
    switch reply {
    case .messages(let records, let openedImmutable):
        return (records, openedImmutable)
    case .failure(let failure):
        exit(handleFailure(failure))
    case .chats, .contacts, .status, .profile, .attachment:
        unexpectedReply()
    }
}

func chatsOrExit(_ reply: AgentReply) -> ([ChatSummary], Bool) {
    switch reply {
    case .chats(let chats, let openedImmutable):
        return (chats, openedImmutable)
    case .failure(let failure):
        exit(handleFailure(failure))
    case .messages, .contacts, .status, .profile, .attachment:
        unexpectedReply()
    }
}

func contactsOrExit(_ reply: AgentReply, name: String) -> [ContactMatch] {
    switch reply {
    case .contacts(let matches):
        return matches
    case .failure(let failure):
        // A contacts lookup that matches nothing reports like today's
        // empty AddressBook result, not like a missing database.
        if failure.code == .notFound {
            eprint("moki-imessage: no contacts matching \"\(name)\".")
            exit(ExitCode.error)
        }
        exit(handleFailure(failure))
    case .messages, .chats, .status, .profile, .attachment:
        unexpectedReply()
    }
}

func statusOrExit(_ reply: AgentReply) -> AgentStatus {
    switch reply {
    case .status(let status):
        return status
    case .failure(let failure):
        exit(handleFailure(failure))
    case .messages, .chats, .contacts, .profile, .attachment:
        unexpectedReply()
    }
}

func profileOrExit(_ reply: AgentReply) -> SearchProfile {
    switch reply {
    case .profile(let profile):
        return profile
    case .failure(let failure):
        exit(handleFailure(failure))
    case .messages, .chats, .contacts, .status, .attachment:
        unexpectedReply()
    }
}

/// Search and profile both name a person; when that name matched several
/// contacts, prints the candidates and returns the exit code, else nil.
func reportAmbiguousPerson(_ reply: AgentReply, query: String) -> Int32? {
    guard case .failure(let failure) = reply, failure.code == .ambiguousPerson else { return nil }
    for line in ambiguousPersonLines(query: query, candidates: failure.message) { eprint(line) }
    return ExitCode.error
}

// MARK: - Commands

func runSearch(globals: GlobalOptions, options: SearchOptions) -> Int32 {
    let reply = fetchOrExit(globals: globals, request: requestOrExit(.search(options)))
    if let code = reportAmbiguousPerson(reply, query: options.person ?? "") { return code }
    let (records, openedImmutable) = messagesOrExit(reply)
    if openedImmutable { eprint(snapshotWarning()) }
    // The agent returns newest-first; print those newest N oldest first.
    let ordered = Array(records.reversed())
    if options.json { return printJSON(ordered) }
    let formatter = messageDateFormatter()
    for record in ordered {
        print(formatMessageLine(record, dateString: formatter.string(from: record.date)))
        if options.attachments {
            for line in formatAttachmentLines(record) { print(line) }
        }
    }
    return ExitCode.ok
}

func runProfile(globals: GlobalOptions, options: SearchOptions, plans: Bool) -> Int32 {
    let (reply, roundTrip) = timed {
        fetchOrExit(globals: globals, request: requestOrExit(.profile(options, plans: plans)))
    }
    // Profile output must be safe to paste anywhere, so it names no candidates.
    if case .failure(let failure) = reply, failure.code == .ambiguousPerson {
        eprint("person matches more than one contact; run `search` to see who, or be more specific")
        return ExitCode.error
    }
    let profile = profileOrExit(reply)
    if options.json {
        return printJSON(ProfileEnvelope(roundTripMilliseconds: roundTrip, profile: profile))
    }
    // Direct mode has no transport: the in-process numbers speak for themselves.
    if !isDirectMode(globals) {
        print(formatRoundTripLine(
            roundTripMilliseconds: roundTrip, agentMilliseconds: profile.totalMilliseconds))
    }
    for line in formatProfileLines(profile, plans: plans) { print(line) }
    return ExitCode.ok
}

func runChats(globals: GlobalOptions, limit: Int, json: Bool) -> Int32 {
    let (chats, openedImmutable) = chatsOrExit(
        fetchOrExit(globals: globals, request: requestOrExit(.chats(limit: limit, json: json))))
    if openedImmutable { eprint(snapshotWarning()) }
    if json { return printJSON(chats) }
    let day = dayDateFormatter()
    for chat in chats {
        let dateString = chat.lastDate.map { day.string(from: $0) } ?? "--/--/--"
        print(formatChatLine(chat, dateString: dateString))
    }
    return ExitCode.ok
}

func runContacts(globals: GlobalOptions, name: String) -> Int32 {
    let matches = contactsOrExit(
        fetchOrExit(globals: globals, request: requestOrExit(.contacts(name: name))), name: name)
    let lines = formatContactLines(matches)
    if lines.isEmpty {
        eprint("moki-imessage: no contacts matching \"\(name)\".")
        return ExitCode.error
    }
    for line in lines { print(line) }
    return ExitCode.ok
}

func runDoctor(globals: GlobalOptions) -> Int32 {
    let status = statusOrExit(fetchOrExit(globals: globals, request: requestOrExit(.doctor)))
    if isDirectMode(globals) {
        print("agent: direct (in-process)")
    } else {
        let socketPath = globals.socketPath ?? AgentWire.defaultSocketURL.path
        print("agent: reachable (\(socketPath))")
    }
    for line in formatStatusLines(status) { print(line) }
    switch status.chatDatabase {
    case .ok:
        return ExitCode.ok
    case .accessDenied:
        eprint(agentAccessDeniedMessage())
        return ExitCode.accessDenied
    case .notFound:
        return ExitCode.error
    }
}

// MARK: - Errors and output

/// One stderr line when chat.db could only be opened as an immutable snapshot:
/// the newest messages Messages has not synced to disk may be missing.
func snapshotWarning() -> String {
    "moki-imessage: note: read a snapshot without the newest unsynced messages (Messages has the database busy)"
}

func printJSON<T: Encodable>(_ value: T) -> Int32 {
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    encoder.outputFormatting = [.sortedKeys]
    do {
        let data = try encoder.encode(value)
        if let text = String(data: data, encoding: .utf8) {
            print(text)
        }
        return ExitCode.ok
    } catch {
        eprint("moki-imessage: failed to encode output: \(String(describing: error))")
        return ExitCode.error
    }
}

func messageDateFormatter() -> DateFormatter {
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyy-MM-dd HH:mm"
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = .current
    return formatter
}

func dayDateFormatter() -> DateFormatter {
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyy-MM-dd"
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = .current
    return formatter
}

func eprint(_ line: String) {
    if let data = (line + "\n").data(using: .utf8) {
        try? FileHandle.standardError.write(contentsOf: data)
    }
}
