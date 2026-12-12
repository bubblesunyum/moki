import Foundation
import MokiMessages

// Pure argument parsing and output formatting for moki-imessage.
// No I/O here: parseArguments maps argv to values, and the format*
// helpers map records to printable lines. main.swift does the rest.

public enum ExitCode {
    public static let ok: Int32 = 0
    public static let error: Int32 = 1
    public static let accessDenied: Int32 = 2
    public static let notRunning: Int32 = 3
    public static let clientRejected: Int32 = 4
    public static let usage: Int32 = 64
}

/// Version string the CLI reports when it answers requests in-process
/// (direct `--db`/`--contacts-dir` mode).
public let cliVersion = "0.1.0"

public struct GlobalOptions: Sendable, Equatable {
    public var dbPath: String?
    public var contactsDir: String?
    public var socketPath: String?
    public init(dbPath: String? = nil, contactsDir: String? = nil, socketPath: String? = nil) {
        self.dbPath = dbPath
        self.contactsDir = contactsDir
        self.socketPath = socketPath
    }
}

public struct SearchOptions: Sendable, Equatable {
    public var person: String?
    public var keyword: String?
    public var since: Date?
    public var untilExclusive: Date?
    public var chat: String?
    public var limit: Int
    public var includeGroups: Bool
    public var includeReactions: Bool
    public var json: Bool
    public init(
        person: String? = nil, keyword: String? = nil,
        since: Date? = nil, untilExclusive: Date? = nil, chat: String? = nil,
        limit: Int = 50, includeGroups: Bool = false, includeReactions: Bool = false,
        json: Bool = false
    ) {
        self.person = person; self.keyword = keyword
        self.since = since; self.untilExclusive = untilExclusive; self.chat = chat
        self.limit = limit; self.includeGroups = includeGroups
        self.includeReactions = includeReactions; self.json = json
    }
}

public enum Subcommand: Sendable, Equatable {
    case search(SearchOptions)
    case chats(limit: Int, json: Bool)
    case contacts(name: String)
    case doctor
}

public struct ParsedCommand: Sendable, Equatable {
    public var globals: GlobalOptions
    public var command: Subcommand?
    public var helpRequested: Bool
    public init(globals: GlobalOptions = GlobalOptions(), command: Subcommand? = nil, helpRequested: Bool = false) {
        self.globals = globals; self.command = command; self.helpRequested = helpRequested
    }
}

public enum ParseError: Error, Equatable {
    case noCommand
    case unknownCommand(String)
    case unknownFlag(String)
    case missingValue(String)
    case badValue(flag: String, value: String, hint: String)
    case unexpectedArgument(String)
    case missingArgument(String)

    public var message: String {
        switch self {
        case .noCommand:
            return "no command given (expected search, chats, contacts, or doctor)."
        case .unknownCommand(let s):
            return "unknown command \"\(s)\" (expected search, chats, contacts, or doctor)."
        case .unknownFlag(let s):
            return "unknown flag \"\(s)\"."
        case .missingValue(let s):
            return "flag \"\(s)\" needs a value."
        case .badValue(let flag, let value, let hint):
            return "bad value \"\(value)\" for \(flag) (\(hint))."
        case .unexpectedArgument(let s):
            return "unexpected argument \"\(s)\"."
        case .missingArgument(let s):
            return "missing \(s)."
        }
    }
}

/// Pure: argv (including the program name at index 0) -> parsed command.
/// Dates are parsed in `calendar`'s time zone (callers pass .current).
public func parseArguments(_ argv: [String], calendar: Calendar = .current) throws -> ParsedCommand {
    let tokens = Array(argv.dropFirst())
    if tokens.contains(where: { $0 == "--help" || $0 == "-h" }) {
        return ParsedCommand(helpRequested: true)
    }
    var globals = GlobalOptions()
    var rest: [String] = []
    var i = 0
    while i < tokens.count {
        let t = tokens[i]
        if t == "--db" || t == "--contacts-dir" || t == "--socket" {
            guard i + 1 < tokens.count else { throw ParseError.missingValue(t) }
            if t == "--db" { globals.dbPath = tokens[i + 1] }
            else if t == "--contacts-dir" { globals.contactsDir = tokens[i + 1] }
            else { globals.socketPath = tokens[i + 1] }
            i += 2
        } else if let (flag, value) = splitInline(t),
            flag == "--db" || flag == "--contacts-dir" || flag == "--socket" {
            guard !value.isEmpty else { throw ParseError.missingValue(flag) }
            if flag == "--db" { globals.dbPath = value }
            else if flag == "--contacts-dir" { globals.contactsDir = value }
            else { globals.socketPath = value }
            i += 1
        } else {
            rest.append(t)
            i += 1
        }
    }
    guard let name = rest.first else { throw ParseError.noCommand }
    let args = Array(rest.dropFirst())
    switch name {
    case "search":
        return ParsedCommand(globals: globals, command: .search(try parseSearchOptions(args, calendar: calendar)))
    case "chats":
        let (limit, json) = try parseChatsOptions(args)
        return ParsedCommand(globals: globals, command: .chats(limit: limit, json: json))
    case "contacts":
        return ParsedCommand(globals: globals, command: .contacts(name: try parseContactsName(args)))
    case "doctor":
        if let extra = args.first { throw ParseError.unexpectedArgument(extra) }
        return ParsedCommand(globals: globals, command: .doctor)
    default:
        throw ParseError.unknownCommand(name)
    }
}

func parseSearchOptions(_ args: [String], calendar: Calendar) throws -> SearchOptions {
    var o = SearchOptions()
    var i = 0
    while i < args.count {
        let t = args[i]
        switch t {
        case "--person", "--keyword", "--since", "--until", "--chat", "--limit":
            guard i + 1 < args.count else { throw ParseError.missingValue(t) }
            try assignSearchFlag(&o, flag: t, value: args[i + 1], calendar: calendar)
            i += 2
        case "--groups": o.includeGroups = true; i += 1
        case "--reactions": o.includeReactions = true; i += 1
        case "--json": o.json = true; i += 1
        default:
            if let (flag, value) = splitInline(t) {
                if flag == "--person" || flag == "--keyword" || flag == "--since"
                    || flag == "--until" || flag == "--chat" || flag == "--limit" {
                    guard !value.isEmpty else { throw ParseError.missingValue(flag) }
                    try assignSearchFlag(&o, flag: flag, value: value, calendar: calendar)
                    i += 1
                    continue
                }
            }
            if t.hasPrefix("-") { throw ParseError.unknownFlag(t) }
            throw ParseError.unexpectedArgument(t)
        }
    }
    return o
}

func assignSearchFlag(_ o: inout SearchOptions, flag: String, value: String, calendar: Calendar) throws {
    switch flag {
    case "--person": o.person = value
    case "--keyword": o.keyword = value
    case "--chat": o.chat = value
    case "--limit":
        guard let n = Int(value), n > 0 else {
            throw ParseError.badValue(flag: flag, value: value, hint: "expected a positive integer")
        }
        o.limit = n
    case "--since":
        o.since = try parseDay(value, flag: flag, calendar: calendar)
    case "--until":
        let day = try parseDay(value, flag: flag, calendar: calendar)
        guard let next = calendar.date(byAdding: .day, value: 1, to: day) else {
            throw ParseError.badValue(flag: flag, value: value, hint: "expected YYYY-MM-DD")
        }
        o.untilExclusive = next
    default:
        throw ParseError.unknownFlag(flag)
    }
}

func parseChatsOptions(_ args: [String]) throws -> (limit: Int, json: Bool) {
    var limit = 30
    var json = false
    var i = 0
    while i < args.count {
        let t = args[i]
        switch t {
        case "--limit":
            guard i + 1 < args.count else { throw ParseError.missingValue(t) }
            guard let n = Int(args[i + 1]), n > 0 else {
                throw ParseError.badValue(flag: t, value: args[i + 1], hint: "expected a positive integer")
            }
            limit = n
            i += 2
        case "--json": json = true; i += 1
        default:
            if let (flag, value) = splitInline(t), flag == "--limit" {
                guard let n = Int(value), n > 0 else {
                    throw ParseError.badValue(flag: flag, value: value, hint: "expected a positive integer")
                }
                limit = n
                i += 1
                continue
            }
            if t.hasPrefix("-") { throw ParseError.unknownFlag(t) }
            throw ParseError.unexpectedArgument(t)
        }
    }
    return (limit, json)
}

func parseContactsName(_ args: [String]) throws -> String {
    var names: [String] = []
    for t in args {
        if t.hasPrefix("-") { throw ParseError.unknownFlag(t) }
        names.append(t)
    }
    guard !names.isEmpty else { throw ParseError.missingArgument("NAME") }
    return names.joined(separator: " ")
}

/// Split "--flag=value" into ("--flag", "value").
func splitInline(_ token: String) -> (flag: String, value: String)? {
    guard token.hasPrefix("--"), let eq = token.firstIndex(of: "=") else { return nil }
    return (String(token[..<eq]), String(token[token.index(after: eq)...]))
}

/// Parse "YYYY-MM-DD" as the start of that day in the calendar's time zone.
public func parseDay(_ value: String, flag: String, calendar: Calendar) throws -> Date {
    let parts = value.split(separator: "-", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
        let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]) else {
        throw ParseError.badValue(flag: flag, value: value, hint: "expected YYYY-MM-DD")
    }
    var comps = DateComponents()
    comps.year = y; comps.month = m; comps.day = d
    guard let date = calendar.date(from: comps) else {
        throw ParseError.badValue(flag: flag, value: value, hint: "expected YYYY-MM-DD")
    }
    let back = calendar.dateComponents([.year, .month, .day], from: date)
    guard back.year == y, back.month == m, back.day == d else {
        throw ParseError.badValue(flag: flag, value: value, hint: "expected YYYY-MM-DD")
    }
    return date
}

// MARK: - Agent requests (pure)

/// True when the CLI should answer in-process instead of asking the agent:
/// `--db` or `--contacts-dir` selects fixture/development mode.
public func isDirectMode(_ globals: GlobalOptions) -> Bool {
    globals.dbPath != nil || globals.contactsDir != nil
}

public func messageQuery(from options: SearchOptions) -> MessageQuery {
    MessageQuery(
        person: options.person, keyword: options.keyword,
        since: options.since, until: options.untilExclusive, chat: options.chat,
        includeGroups: options.includeGroups, includeReactions: options.includeReactions,
        limit: options.limit
    )
}

/// Every command builds one AgentRequest; only the transport differs
/// (Unix socket by default, in-process AgentHandler in direct mode).
public func agentRequest(for command: Subcommand) -> AgentRequest {
    switch command {
    case .search(let options):
        return .search(messageQuery(from: options))
    case .chats(let limit, _):
        return .chats(limit: limit)
    case .contacts(let name):
        return .contacts(name: name)
    case .doctor:
        return .status
    }
}

// MARK: - Agent error messages (pure)

public func notInstalledMessage() -> String {
    "moki-imessage: the Moki Messages agent isn't installed or loaded. Install it: scripts/imessage-agent install"
}

public func agentAccessDeniedMessage() -> String {
    """
    moki-imessage: the Moki Messages agent can't read Messages yet.
    One-time fix: System Settings → Privacy & Security → Full Disk Access → turn on "Moki Messages Agent" (add ~/Applications/Moki Messages Agent.app with + if it's not listed). No restart needed.
    """
}

public func clientRejectedMessage() -> String {
    "moki-imessage: this moki-imessage binary isn't the signed one the agent trusts; use ~/.local/bin/moki-imessage (scripts/imessage-agent install signs it)"
}

// MARK: - Formatting (pure)

/// One search hit on one line. dateString is the message date rendered
/// in the local time zone ("yyyy-MM-dd HH:mm").
public func formatMessageLine(_ record: MessageRecord, dateString: String) -> String {
    let flat = record.text.components(separatedBy: .newlines).joined(separator: " ⏎ ")
    let body: String
    if flat.isEmpty {
        if record.attachmentCount == 0 {
            body = ""
        } else if record.attachmentCount == 1 {
            body = "[attachment]"
        } else {
            body = "[\(record.attachmentCount) attachments]"
        }
    } else if record.attachmentCount == 1 {
        body = "\(flat) [1 attachment]"
    } else if record.attachmentCount > 1 {
        body = "\(flat) [\(record.attachmentCount) attachments]"
    } else {
        body = flat
    }
    let header: String
    if record.isGroup {
        header = "\(record.sender) in \"\(record.chat ?? "group")\":"
    } else if record.isFromMe {
        header = "me → \(record.chat ?? record.handle ?? record.sender):"
    } else {
        header = "\(record.sender) → me:"
    }
    if body.isEmpty { return "\(dateString)  \(header)" }
    return "\(dateString)  \(header) \(body)"
}

public func formatCount(_ count: Int) -> String {
    let formatter = NumberFormatter()
    formatter.numberStyle = .decimal
    formatter.locale = .current
    formatter.usesGroupingSeparator = true
    let grouped = formatter.string(from: NSNumber(value: count)) ?? "\(count)"
    return "\(grouped) \(count == 1 ? "msg" : "msgs")"
}

/// One chat on one line. dateString is the last-message date ("yyyy-MM-dd").
public func formatChatLine(_ chat: ChatSummary, dateString: String) -> String {
    let kind: String
    if chat.isGroup {
        let n = chat.participants.count
        kind = "(group, \(n) \(n == 1 ? "person" : "people"))"
    } else {
        kind = "(DM)"
    }
    return "\(dateString)  \(chat.name) \(kind) · \(formatCount(chat.messageCount))"
}

/// One line per handle ("Name <handle>"); a match with no handles prints
/// just the name.
public func formatContactLines(_ matches: [ContactMatch]) -> [String] {
    var lines: [String] = []
    for match in matches {
        if match.handles.isEmpty {
            lines.append(match.name)
        } else {
            for handle in match.handles {
                lines.append("\(match.name) <\(handle)>")
            }
        }
    }
    return lines
}

/// Doctor detail lines from an agent status report. The agent-reachability
/// line is transport-dependent and printed by the caller.
public func formatStatusLines(_ status: AgentStatus) -> [String] {
    let chatLine: String
    switch status.chatDatabase {
    case .ok:
        chatLine = "chat.db: readable"
    case .accessDenied:
        chatLine = "chat.db: access denied"
    case .notFound:
        chatLine = "chat.db: not found"
    }
    let contactsLine = status.contactCount.map { "contacts: \($0) loaded" }
        ?? "contacts: unavailable (access denied)"
    return [
        chatLine,
        contactsLine,
        "immutable fallback: \(status.openedImmutable ? "yes" : "no")",
        "version: \(status.version)",
    ]
}

public let usageText: String = """
    Usage: moki-imessage [--db PATH] [--contacts-dir PATH] [--socket PATH] <command> [options]

    Read-only local iMessage reader. Every command asks the Moki Messages
    agent over a Unix socket — the CLI never opens chat.db itself. No
    network, no writes, no sending.

    Commands:
      search [--person NAME|HANDLE] [--keyword TEXT] [--since YYYY-MM-DD]
             [--until YYYY-MM-DD] [--chat TEXT] [--limit N] [--groups]
             [--reactions] [--json]
        Find messages. Dates are local; --until is inclusive of that day.
        Matches are the newest N (default 50); plain and --json output both
        print those N oldest first (chronological).
      chats [--limit N] [--json]
        Recent chats, most recent first (default 30).
      contacts NAME
        Contact names and handles matching NAME, one per line.
      doctor
        Check the agent, chat.db readability, contacts, and the immutable fallback.

    Global options:
      --db PATH            Answer in-process from PATH as chat.db (fixtures
                           and development) instead of asking the agent.
      --contacts-dir PATH  Load contacts from PATH instead of the AddressBook
                           (implies in-process mode).
      --socket PATH        Talk to the agent at PATH instead of the default
                           socket (~/Library/Application Support/Moki/messages-agent.sock).
      -h, --help           Show this help.

    Exit codes: 0 ok · 1 failed (or no contact match) · 2 Full Disk Access
    needed · 3 agent not installed · 4 client rejected · 64 bad usage.
    """
