import Foundation
import MokiMessages

// Impure runner: loads contacts, opens chat.db read-only, prints results.
// All parsing and line formatting lives in CLI.swift.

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
    }
}

// MARK: - Commands

func runSearch(globals: GlobalOptions, options: SearchOptions) -> Int32 {
    let (book, warning) = loadContactsBestEffort(contactsDir: globals.contactsDir)
    if let warning { eprint(warning) }
    let db: ChatDatabase
    do {
        db = try makeDatabase(dbPath: globals.dbPath, contacts: book)
    } catch {
        return handleDatabaseError(error, dbPath: globals.dbPath)
    }
    if db.openedImmutable { eprint(snapshotWarning()) }
    let query = MessageQuery(
        person: options.person, keyword: options.keyword,
        since: options.since, until: options.untilExclusive, chat: options.chat,
        includeGroups: options.includeGroups, includeReactions: options.includeReactions,
        limit: options.limit
    )
    let records: [MessageRecord]
    do {
        records = try db.search(query)
    } catch {
        return handleDatabaseError(error, dbPath: globals.dbPath)
    }
    // db.search returns newest-first; print the newest N oldest first.
    let ordered = Array(records.reversed())
    if options.json { return printJSON(ordered) }
    let formatter = messageDateFormatter()
    for record in ordered {
        print(formatMessageLine(record, dateString: formatter.string(from: record.date)))
    }
    return ExitCode.ok
}

func runChats(globals: GlobalOptions, limit: Int, json: Bool) -> Int32 {
    let (book, warning) = loadContactsBestEffort(contactsDir: globals.contactsDir)
    if let warning { eprint(warning) }
    let db: ChatDatabase
    do {
        db = try makeDatabase(dbPath: globals.dbPath, contacts: book)
    } catch {
        return handleDatabaseError(error, dbPath: globals.dbPath)
    }
    if db.openedImmutable { eprint(snapshotWarning()) }
    let chats: [ChatSummary]
    do {
        chats = try db.chats(limit: limit)
    } catch {
        return handleDatabaseError(error, dbPath: globals.dbPath)
    }
    if json { return printJSON(chats) }
    let day = dayDateFormatter()
    for chat in chats {
        let dateString = chat.lastDate.map { day.string(from: $0) } ?? "--/--/--"
        print(formatChatLine(chat, dateString: dateString))
    }
    return ExitCode.ok
}

func runContacts(globals: GlobalOptions, name: String) -> Int32 {
    let book: ContactBook
    do {
        book = try loadContactsThrowing(contactsDir: globals.contactsDir)
    } catch {
        if isAccessDenied(error) {
            eprint(fullDiskAccessMessage())
            return ExitCode.accessDenied
        }
        eprint("moki-imessage: cannot load contacts: \(describeError(error))")
        return ExitCode.error
    }
    let handles = book.handles(matching: name)
    if handles.isEmpty {
        eprint("moki-imessage: no contacts matching \"\(name)\".")
        return ExitCode.error
    }
    for handle in handles {
        print("\(book.name(for: handle) ?? handle) <\(handle)>")
    }
    return ExitCode.ok
}

func runDoctor(globals: GlobalOptions) -> Int32 {
    let path = globals.dbPath ?? ChatDatabase.defaultURL.path
    let contactsResult = Result { try loadContactsThrowing(contactsDir: globals.contactsDir) }
    let book = (try? contactsResult.get()) ?? ContactBook.empty
    let contactsLine: String
    switch contactsResult {
    case .success(let loaded):
        contactsLine = "contacts: \(loaded.count) loaded"
    case .failure(let error):
        if isAccessDenied(error) {
            contactsLine = "contacts: unavailable (access denied)"
        } else {
            contactsLine = "contacts: unavailable (\(describeError(error)))"
        }
    }
    do {
        let db = try makeDatabase(dbPath: globals.dbPath, contacts: book)
        _ = try db.chats(limit: 1)
        print("chat.db: readable (\(path))")
        print(contactsLine)
        print("immutable fallback: \(db.openedImmutable ? "yes" : "no")")
        return ExitCode.ok
    } catch {
        if isAccessDenied(error) {
            eprint(fullDiskAccessMessage())
            return ExitCode.accessDenied
        }
        print("chat.db: unreadable (\(path)): \(describeError(error))")
        print(contactsLine)
        print("immutable fallback: unknown")
        return ExitCode.error
    }
}

// MARK: - Loading

func loadContactsThrowing(contactsDir: String?) throws -> ContactBook {
    if let dir = contactsDir {
        return try ContactBook.load(roots: [URL(fileURLWithPath: dir, isDirectory: true)])
    }
    return try ContactBook.load()
}

/// Contacts are best-effort for search/chats: access can be denied while
/// messages stay readable, so fall back to an empty book with one warning.
func loadContactsBestEffort(contactsDir: String?) -> (book: ContactBook, warning: String?) {
    do {
        return (try loadContactsThrowing(contactsDir: contactsDir), nil)
    } catch {
        if isAccessDenied(error) {
            return (.empty, "moki-imessage: warning: contacts unavailable (access denied — grant Full Disk Access, then quit and reopen Claude); showing handles instead of names.")
        }
        return (.empty, "moki-imessage: warning: contacts unavailable (\(describeError(error))); showing handles instead of names.")
    }
}

func makeDatabase(dbPath: String?, contacts: ContactBook) throws -> ChatDatabase {
    let url = dbPath.map { URL(fileURLWithPath: $0) } ?? ChatDatabase.defaultURL
    return try ChatDatabase(url: url, contacts: contacts)
}

func handleDatabaseError(_ error: Error, dbPath: String?) -> Int32 {
    if isAccessDenied(error) {
        eprint(fullDiskAccessMessage())
        return ExitCode.accessDenied
    }
    if let messagesError = error as? MessagesError, case .notFound(let path) = messagesError {
        eprint("moki-imessage: chat.db not found: \(path)")
        return ExitCode.error
    }
    eprint("moki-imessage: cannot read chat.db: \(describeError(error))")
    return ExitCode.error
}

// MARK: - Errors and output

func isAccessDenied(_ error: Error) -> Bool {
    guard let messagesError = error as? MessagesError else { return false }
    if case .accessDenied = messagesError { return true }
    return false
}

func describeError(_ error: Error) -> String {
    if let messagesError = error as? MessagesError {
        switch messagesError {
        case .accessDenied(let path): return "access denied: \(path)"
        case .notFound(let path): return "not found: \(path)"
        case .sqlite(let code, let message): return "sqlite \(code): \(message)"
        }
    }
    return String(describing: error)
}

func fullDiskAccessMessage() -> String {
    """
    moki-imessage: cannot read Messages data: macOS denied access (Full Disk Access missing).
    One-time fix: System Settings → Privacy & Security → Full Disk Access → \
    turn on Claude (add it with + if it's not listed), then quit and reopen Claude.
    """
}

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
