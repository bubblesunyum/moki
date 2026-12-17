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
    /// Print each message's attachments under its line (plain output).
    public var attachments: Bool
    public var json: Bool
    public init(
        person: String? = nil, keyword: String? = nil,
        since: Date? = nil, untilExclusive: Date? = nil, chat: String? = nil,
        limit: Int = 50, includeGroups: Bool = false, includeReactions: Bool = false,
        attachments: Bool = false, json: Bool = false
    ) {
        self.person = person; self.keyword = keyword
        self.since = since; self.untilExclusive = untilExclusive; self.chat = chat
        self.limit = limit; self.includeGroups = includeGroups
        self.includeReactions = includeReactions; self.attachments = attachments
        self.json = json
    }
}

public enum Subcommand: Sendable, Equatable {
    case search(SearchOptions)
    case chats(limit: Int, json: Bool)
    case contacts(name: String)
    case doctor
    case profile(SearchOptions, plans: Bool)
    case save(AttachmentSaveOptions)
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
            return "no command given (expected search, chats, contacts, doctor, profile, or save)."
        case .unknownCommand(let s):
            return "unknown command \"\(s)\" (expected search, chats, contacts, doctor, profile, or save)."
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
    case "profile":
        var plans = false
        var searchArgs: [String] = []
        for arg in args {
            if arg == "--plans" { plans = true } else { searchArgs.append(arg) }
        }
        return ParsedCommand(
            globals: globals,
            command: .profile(try parseSearchOptions(searchArgs, calendar: calendar), plans: plans))
    case "save":
        do {
            return ParsedCommand(
                globals: globals, command: .save(try parseAttachmentSaveOptions(args)))
        } catch let error as AttachmentSaveParseError {
            throw parseError(error)
        }
    default:
        throw ParseError.unknownCommand(name)
    }
}

/// The save parser lives in MokiMessages (so tests can reach it); its
/// errors map onto this target's ParseError one for one.
func parseError(_ error: AttachmentSaveParseError) -> ParseError {
    switch error {
    case .missingValue(let flag): return .missingValue(flag)
    case .unknownFlag(let flag): return .unknownFlag(flag)
    case .badValue(let flag, let value, let hint):
        return .badValue(flag: flag, value: value, hint: hint)
    case .unexpectedArgument(let arg): return .unexpectedArgument(arg)
    case .missingArgument(let what): return .missingArgument(what)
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
        case "--attachments": o.attachments = true; i += 1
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
        // --attachments both lists attachments under each message and
        // filters the search to messages that have any (also with --json).
        attachmentsOnly: options.attachments,
        limit: options.limit
    )
}

/// Every single-request command builds one AgentRequest; only the
/// transport differs (Unix socket by default, in-process AgentHandler in
/// direct mode). `save` is the exception: it fetches attachments one
/// chunk at a time (see Save.swift) and has no single request — nil here,
/// never a trap.
public func agentRequest(for command: Subcommand) -> AgentRequest? {
    switch command {
    case .search(let options):
        return .search(messageQuery(from: options))
    case .chats(let limit, _):
        return .chats(limit: limit)
    case .contacts(let name):
        return .contacts(name: name)
    case .doctor:
        return .status
    case .profile(let options, _):
        return .profile(messageQuery(from: options))
    case .save:
        return nil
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

// MARK: - Profile formatting (pure; timings, counts and schema facts only)

/// One formatter for the report: grouping on, digits set per call. Single
/// threaded like the CLI itself.
private nonisolated(unsafe) let fixedFormatter: NumberFormatter = {
    let formatter = NumberFormatter()
    formatter.numberStyle = .decimal
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.usesGroupingSeparator = true
    return formatter
}()

private func fixed(_ value: Double, _ digits: Int = 0) -> String {
    fixedFormatter.minimumFractionDigits = digits
    fixedFormatter.maximumFractionDigits = digits
    return fixedFormatter.string(from: NSNumber(value: value)) ?? "\(value)"
}

private func megabytes(_ bytes: Int64) -> String { fixed(Double(bytes) / 1_048_576, 1) }

private func padRight(_ s: String, _ width: Int) -> String {
    s.count >= width ? s : s + String(repeating: " ", count: width - s.count)
}

private func padLeft(_ s: String, _ width: Int) -> String {
    s.count >= width ? s : String(repeating: " ", count: width - s.count) + s
}

/// Rows of cells, first column left-aligned, the rest right-aligned.
private func alignedRows(_ rows: [[String]], indent: String = "  ") -> [String] {
    guard let columns = rows.first?.count else { return [] }
    var widths = [Int](repeating: 0, count: columns)
    for row in rows { for (i, cell) in row.enumerated() { widths[i] = max(widths[i], cell.count) } }
    return rows.map { row in
        indent + row.enumerated().map { i, cell in
            i == 0 ? padRight(cell, widths[i]) : padLeft(cell, widths[i])
        }.joined(separator: "  ")
    }
}

/// `profile --json` output: the agent's profile plus the wall time the CLI
/// measured around the request (socket round trip, or the in-process call in
/// direct mode).
public struct ProfileEnvelope: Encodable {
    public var roundTripMilliseconds: Double
    public var profile: SearchProfile
    public init(roundTripMilliseconds: Double, profile: SearchProfile) {
        self.roundTripMilliseconds = roundTripMilliseconds; self.profile = profile
    }
}

/// First line of `profile` over the socket: the CLI's wall time around the
/// request, the agent's own total, and the remainder (connect, signing
/// check, launchd starting the agent, JSON both ways).
public func formatRoundTripLine(roundTripMilliseconds: Double, agentMilliseconds: Double) -> String {
    let transport = max(0, roundTripMilliseconds - agentMilliseconds)
    return "round trip \(fixed(roundTripMilliseconds)) ms · agent \(fixed(agentMilliseconds)) ms"
        + " · transport+startup \(fixed(transport)) ms"
}

/// Plain-text profile report. Never prints message text, names or handles;
/// arm labels carry chat ROWIDs only.
public func formatProfileLines(_ profile: SearchProfile, plans: Bool, maxArms: Int = 10) -> [String] {
    let results = "\(profile.resultCount) \(profile.resultCount == 1 ? "result" : "results")"
    let summary = "total \(fixed(profile.totalMilliseconds)) ms · \(results) · "
        + "\(fixed(Double(profile.rowsDecoded))) rows decoded "
        + "(\(megabytes(Int64(profile.attributedBodyBytes))) MB attributedBody)"
    return [summary]
        + phaseLines(profile)
        + counterLines(profile)
        + armLines(profile, plans: plans, maxArms: maxArms)
        + schemaLines(profile.schema)
}

private func phaseLines(_ profile: SearchProfile) -> [String] {
    // agent.startup happened before the request: outside the total, no share.
    let total = profile.totalMilliseconds
    let phases = profile.phases.sorted { $0.milliseconds > $1.milliseconds }
    return ["phases (slowest first): name, ms, share %, count"]
        + alignedRows(phases.map { phase in
            let share = total > 0 && phase.name != PhaseTiming.agentStartup
                ? fixed(phase.milliseconds / total * 100) : "-"
            return [
                phase.name, fixed(phase.milliseconds), share,
                phase.count.map { fixed(Double($0)) } ?? "-",
            ]
        })
}

private func counterLines(_ profile: SearchProfile) -> [String] {
    guard !profile.counters.isEmpty else { return [] }
    let counters = profile.counters.sorted { $0.key < $1.key }
    return ["counters: name, count"]
        + alignedRows(counters.map { [$0.key, fixed(Double($0.value))] })
}

private func armLines(_ profile: SearchProfile, plans: Bool, maxArms: Int) -> [String] {
    let arms = profile.arms.sorted { $0.milliseconds > $1.milliseconds }
    let shown = Array(arms.prefix(maxArms))
    let rest = arms.dropFirst(maxArms)
    var lines = ["arms: top \(maxArms) by ms: label, queries, rows, ms"]
    let rows = alignedRows(shown.map {
        [$0.label, fixed(Double($0.queries)), fixed(Double($0.rowsFetched)), fixed($0.milliseconds)]
    })
    for (arm, row) in zip(shown, rows) {
        lines.append(row)
        if plans { for detail in arm.plan { lines.append("      \(detail)") } }
    }
    if !rest.isEmpty {
        let restMs = rest.reduce(0) { $0 + $1.milliseconds }
        lines.append("  +\(rest.count) more arms (\(fixed(restMs)) ms)")
    }
    return lines
}

private func schemaLines(_ schema: SchemaReport) -> [String] {
    var lines = ["schema:"]
    let tables = schema.approximateRows.keys.sorted()
    lines.append("  approx rows: " + (tables.isEmpty ? "-"
        : tables.map { "\($0) \(fixed(Double(schema.approximateRows[$0] ?? 0)))" }.joined(separator: ", ")))
    let indexes = schema.indexes.map { "\($0.table).\($0.name)(\($0.columns.joined(separator: ", ")))" }
    lines.append(indexes.isEmpty ? "  indexes: none" : "  indexes:")
    for index in indexes { lines.append("    \(index)") }
    lines.append("  join message_date: \(schema.hasJoinMessageDate ? "yes" : "no")")
    lines.append("  seconds-scale rows: \(schema.hasSecondsScaleRows ? "yes" : "no")")
    lines.append("  journal mode: \(schema.journalMode) · page size: \(schema.pageSize)")
    lines.append("  db \(megabytes(schema.databaseBytes)) MB · WAL \(megabytes(schema.walBytes)) MB")
    return lines
}

public let usageText: String = """
    Usage: moki-imessage [--db PATH] [--contacts-dir PATH] [--socket PATH] <command> [options]

    Read-only local iMessage reader. Every command asks the Moki Messages
    agent over a Unix socket — the CLI never opens chat.db itself. No
    network, no sending. The agent never writes; the one exception is
    `save`, where the CLI writes the attachment copies you asked for.

    Commands:
      search [--person NAME|HANDLE] [--keyword TEXT] [--since YYYY-MM-DD]
             [--until YYYY-MM-DD] [--chat TEXT] [--limit N] [--groups]
             [--reactions] [--attachments] [--json]
        Find messages. Dates are local; --until is inclusive of that day.
        Matches are the newest N (default 50); plain and --json output both
        print those N oldest first (chronological). --attachments filters
        to messages that have attachments and lists each one's attachments
        (id, name, type, size) under its line; --json always carries the
        attachments, and with --attachments applies the same filter.
      save ID... --out DIR [--jpeg]
        Save copies of the named attachments to DIR (created 0700 if
        missing), one saved path per line. Files are created once, mode
        0600, and never overwritten. --jpeg converts images to JPEG
        (longest side 2048 px, orientation applied, metadata dropped);
        other files are saved as they are. Exits 1 if any id failed.
      chats [--limit N] [--json]
        Recent chats, most recent first (default 30).
      contacts NAME
        Contact names and handles matching NAME, one per line.
      doctor
        Check the agent, chat.db readability, contacts, and the immutable fallback.
      profile [search options] [--plans]
        Run a search and print only timings, counts and schema facts (phases,
        slowest arms, indexes, journal mode, file sizes) — never message text,
        names or handles. Over the socket the first line compares the CLI's
        round trip with the agent's own time. --plans adds each shown arm's
        query plan; --json prints {"roundTripMilliseconds", "profile"}.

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
