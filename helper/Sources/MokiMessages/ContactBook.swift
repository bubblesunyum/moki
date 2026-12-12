import Foundation

/// A contact loaded from the macOS AddressBook database.
public struct Contact: Sendable, Equatable {
    public var name: String
    public var handles: [String]

    public init(name: String, handles: [String]) {
        self.name = name
        self.handles = handles
    }
}

/// Read-only snapshot of the macOS AddressBook, mapping chat handles
/// (phone numbers, emails, short codes) to display names.
///
/// Missing AddressBook folders load as an empty book; a folder macOS
/// refuses to reveal throws `MessagesError.accessDenied`.
public struct ContactBook: Sendable {
    public static let empty = ContactBook(contacts: [])

    public static let defaultRoots: [URL] = [
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/AddressBook")
    ]

    private struct Entry: Sendable {
        var contact: Contact
        /// Full name, nickname, and organization — all searchable, even when
        /// only one of them became the display name.
        var searchTerms: [String]
    }

    private let entries: [Entry]
    private let phoneIndex: [String: String]
    private let emailIndex: [String: String]
    private let exactIndex: [String: String]

    public init(contacts: [Contact]) {
        self.init(entries: contacts.map { Entry(contact: $0, searchTerms: [$0.name]) })
    }

    private init(entries: [Entry]) {
        self.entries = entries
        var phones: [String: String] = [:]
        var emails: [String: String] = [:]
        var exact: [String: String] = [:]
        for entry in entries {
            for handle in entry.contact.handles {
                let trimmed = handle.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { continue }
                let lower = trimmed.lowercased()
                if exact[lower] == nil { exact[lower] = entry.contact.name }
                if trimmed.contains("@") {
                    if emails[lower] == nil { emails[lower] = entry.contact.name }
                } else if let key = Self.phoneKey(trimmed) {
                    if phones[key] == nil { phones[key] = entry.contact.name }
                }
            }
        }
        self.phoneIndex = phones
        self.emailIndex = emails
        self.exactIndex = exact
    }

    /// Discovers `AddressBook-v22.abcddb` in each root and in
    /// `root/Sources/*/`, and merges every record found.
    public static func load(roots: [URL] = defaultRoots) throws -> ContactBook {
        var entries: [Entry] = []
        for root in roots {
            for url in try candidateDatabases(under: root) {
                try readContacts(from: SQLite(path: url.path), into: &entries)
            }
        }
        return ContactBook(entries: entries)
    }

    public var count: Int { entries.count }

    /// Phone numbers compare on the last 10 digits (fewer when shorter);
    /// emails compare lowercased. Anything else matches exactly
    /// (case-insensitively).
    public func name(for handle: String) -> String? {
        let trimmed = handle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.contains("@") {
            if let found = emailIndex[trimmed.lowercased()] { return found }
        } else if let key = Self.phoneKey(trimmed), let found = phoneIndex[key] {
            return found
        }
        return exactIndex[trimmed.lowercased()]
    }

    /// Handles of every contact where each whitespace-separated query token
    /// is a case- and diacritic-insensitive prefix of some word in the full
    /// name, nickname, or organization. "Al" matches "Al Green" and "Alice"
    /// but not "Sal Patel"; "sam riv" matches "Sam Rivera".
    public func handles(matching name: String) -> [String] {
        let tokens = name.split(whereSeparator: \.isWhitespace).map(String.init)
        guard !tokens.isEmpty else { return [] }
        var out: [String] = []
        for entry in entries {
            let words = entry.searchTerms.flatMap {
                $0.split(whereSeparator: \.isWhitespace).map(String.init)
            }
            guard !words.isEmpty else { continue }
            let matches = tokens.allSatisfy { token in
                words.contains {
                    $0.range(of: token,
                             options: [.caseInsensitive, .diacriticInsensitive, .anchored]) != nil
                }
            }
            if matches { out.append(contentsOf: entry.contact.handles) }
        }
        return out
    }

    /// Digits of a phone-like handle, or nil when it has none.
    static func digitsOnly(_ string: String) -> String {
        String(string.filter(\.isWholeNumber))
    }

    /// Last 10 digits (fewer when shorter), or nil when there are no digits.
    static func phoneKey(_ string: String) -> String? {
        let digits = digitsOnly(string)
        guard !digits.isEmpty else { return nil }
        return String(digits.suffix(10))
    }

    // MARK: - Loading

    private static func candidateDatabases(under root: URL) throws -> [URL] {
        let manager = FileManager.default
        var isDirectory: ObjCBool = false
        guard manager.fileExists(atPath: root.path, isDirectory: &isDirectory),
              isDirectory.boolValue
        else {
            // A missing AddressBook folder is not an error, unless macOS is
            // hiding it behind an unlistable parent (TCC).
            if SQLite.parentDirectoryDenied(path: root.path) {
                throw MessagesError.accessDenied(path: root.path)
            }
            return []
        }
        // The root exists but macOS will not let us list it: TCC denial,
        // not an empty book.
        do {
            _ = try manager.contentsOfDirectory(atPath: root.path)
        } catch {
            throw mapFileError(error, path: root.path)
        }
        guard manager.isReadableFile(atPath: root.path) else {
            throw MessagesError.accessDenied(path: root.path)
        }
        var out: [URL] = []
        let direct = root.appendingPathComponent("AddressBook-v22.abcddb", isDirectory: false)
        if manager.fileExists(atPath: direct.path) { out.append(direct) }
        let sources = root.appendingPathComponent("Sources", isDirectory: true)
        if manager.fileExists(atPath: sources.path, isDirectory: &isDirectory), isDirectory.boolValue {
            let children: [URL]
            do {
                children = try manager.contentsOfDirectory(
                    at: sources, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
            } catch {
                throw mapFileError(error, path: sources.path)
            }
            for child in children.sorted(by: { $0.path < $1.path }) {
                let candidate = child.appendingPathComponent("AddressBook-v22.abcddb", isDirectory: false)
                if manager.fileExists(atPath: candidate.path) { out.append(candidate) }
            }
        }
        return out
    }

    private static func readContacts(from db: SQLite, into entries: inout [Entry]) throws {
        guard try db.tableExists("ZABCDRECORD") else { return }
        let records = try db.query(
            "SELECT Z_PK, ZFIRSTNAME, ZLASTNAME, ZNICKNAME, ZORGANIZATION FROM ZABCDRECORD")
        var phones: [Int64: [String]] = [:]
        if try db.tableExists("ZABCDPHONENUMBER") {
            for row in try db.query("SELECT ZOWNER, ZFULLNUMBER FROM ZABCDPHONENUMBER") {
                if let owner = row.integer(at: 0), let number = row.string(at: 1) {
                    phones[owner, default: []].append(number)
                }
            }
        }
        var emails: [Int64: [String]] = [:]
        if try db.tableExists("ZABCDEMAILADDRESS") {
            for row in try db.query("SELECT ZOWNER, ZADDRESS FROM ZABCDEMAILADDRESS") {
                if let owner = row.integer(at: 0), let address = row.string(at: 1) {
                    emails[owner, default: []].append(address)
                }
            }
        }
        for record in records {
            guard let primaryKey = record.integer(at: 0) else { continue }
            let first = (record.string(at: 1) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let last = (record.string(at: 2) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let nickname = (record.string(at: 3) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let organization = (record.string(at: 4) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let fullName = [first, last].filter { !$0.isEmpty }.joined(separator: " ")
            let name: String
            if !fullName.isEmpty {
                name = fullName
            } else if !nickname.isEmpty {
                name = nickname
            } else {
                name = organization
            }
            guard !name.isEmpty else { continue }
            var handles: [String] = []
            for raw in (phones[primaryKey] ?? []) + (emails[primaryKey] ?? []) {
                let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty { handles.append(trimmed) }
            }
            var terms = [fullName, nickname, organization].filter { !$0.isEmpty }
            if terms.isEmpty { terms = [name] }
            entries.append(Entry(contact: Contact(name: name, handles: handles), searchTerms: terms))
        }
    }

    private static func mapFileError(_ error: Error, path: String) -> MessagesError {
        if isDenial(error) { return .accessDenied(path: path) }
        let nsError = error as NSError
        return .sqlite(code: Int32(nsError.code), message: nsError.localizedDescription)
    }

    private static func isDenial(_ error: Error) -> Bool {
        let nsError = error as NSError
        if nsError.domain == NSPOSIXErrorDomain,
           nsError.code == Int(EACCES) || nsError.code == Int(EPERM)
        {
            return true
        }
        if nsError.domain == NSCocoaErrorDomain, nsError.code == NSFileReadNoPermissionError {
            return true
        }
        if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError {
            return isDenial(underlying)
        }
        let description = nsError.localizedDescription.lowercased()
        return description.contains("permission") || description.contains("denied")
    }
}
