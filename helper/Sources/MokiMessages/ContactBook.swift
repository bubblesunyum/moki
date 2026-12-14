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

    /// Ambiguity names at most this many people, so the stderr list stays short.
    static let maxAmbiguousCandidates = 10

    /// How well a contact matches a person query; lower is better.
    private enum MatchTier: Int, CaseIterable, Comparable {
        /// The full name equals the query.
        case fullName
        /// Every query token prefixes a word of the full name.
        case fullNamePrefix
        /// Every query token prefixes a word of the full name, nickname or organization.
        case nicknameOrOrganization

        static func < (lhs: MatchTier, rhs: MatchTier) -> Bool { lhs.rawValue < rhs.rawValue }
    }

    private struct Entry: Sendable {
        var contact: Contact
        /// Normalised words of first and last name; empty when the display
        /// name came from the nickname or organization.
        var fullWords: [String]
        /// Normalised words of nickname and organization — a last resort.
        var otherWords: [String]
        /// Normalised display name: the same person in two books shares it.
        var nameKey: String

        init(contact: Contact, fullName: String, otherTerms: [String]) {
            self.contact = contact
            self.fullWords = ContactBook.words(ContactBook.normalized(fullName))
            self.otherWords = otherTerms.flatMap { ContactBook.words(ContactBook.normalized($0)) }
            self.nameKey = ContactBook.normalized(contact.name)
        }
    }

    private let entries: [Entry]
    /// Every distinct normalised full name in the book, as words.
    private let fullNames: [[String]]
    private let phoneIndex: [String: String]
    private let emailIndex: [String: String]
    private let exactIndex: [String: String]

    public init(contacts: [Contact]) {
        self.init(entries: contacts.map { Entry(contact: $0, fullName: $0.name, otherTerms: []) })
    }

    private init(entries: [Entry]) {
        self.entries = entries
        var seenNames = Set<[String]>()
        self.fullNames = entries.map(\.fullWords).filter { !$0.isEmpty && seenNames.insert($0).inserted }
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

    /// Handles of every contact the name matches, in every tier, best first
    /// — for listing (what the contacts command shows), not for picking one
    /// person; `resolve(person:)` does that. "Al" matches "Al Green" and
    /// "Alice" but not "Sal Patel"; "sam riv" matches "Sam Rivera".
    public func handles(matching name: String) -> [String] {
        let found = matches(for: name)
        return MatchTier.allCases.flatMap { tier in
            found.filter { $0.tier == tier }.flatMap { entries[$0.index].contact.handles }
        }
    }

    /// The cards a person name refers to. The best non-empty `MatchTier`
    /// picks the person; matching ignores case, diacritics and extra
    /// whitespace. Cards whose names normalise alike, or that are linked
    /// by `canonicalName` ("Rameen" on one card, "Rameen Chahine" on
    /// another), are one person, and every such card in the book joins the
    /// result whatever tier it matched in, so a person split across address
    /// books keeps all their handles. Several people in the winning tier
    /// throw `MessagesError.ambiguousPerson`, one display name each.
    public func resolve(person: String) throws -> [Contact] {
        let found = matches(for: person)
        guard let best = found.map(\.tier).min() else { return [] }
        var people: [[String]: [Int]] = [:]
        var canonical: [String: [String]] = [:]
        for match in found where match.tier == best {
            let entry = entries[match.index]
            let key = canonical[entry.nameKey] ?? personKey(entry)
            canonical[entry.nameKey] = key
            people[key, default: []].append(match.index)
        }
        guard people.count == 1, let (key, winners) = people.first else {
            // One display name per person: its fullest card's.
            let names = people.values.compactMap { indices in
                indices.map { entries[$0] }.max { $0.fullWords.count < $1.fullWords.count }?.contact.name
            }
            // Sorted as folded, so "José" sits beside "Jose", not after "Josh".
            let sorted = names.sorted { (Self.normalized($0), $0) < (Self.normalized($1), $1) }
            throw MessagesError.ambiguousPerson(
                candidates: Array(sorted.prefix(Self.maxAmbiguousCandidates)))
        }
        let winnerSet = Set(winners)
        return entries.indices.filter { index in
            if winnerSet.contains(index) { return true }
            let entry = entries[index]
            // Cheap prefilter: a linked card's name fits inside the key.
            return !entry.fullWords.isEmpty
                && Self.isNameSubset(entry.fullWords, of: key)
                && personKey(entry) == key
        }.map { entries[$0].contact }
    }

    /// Indices of every matching entry with its tier, in book order.
    private func matches(for name: String) -> [(index: Int, tier: MatchTier)] {
        let tokens = Self.words(Self.normalized(name))
        guard !tokens.isEmpty else { return [] }
        return entries.indices.compactMap { index in
            Self.tier(of: entries[index], tokens: tokens).map { (index, $0) }
        }
    }

    private static func tier(of entry: Entry, tokens: [String]) -> MatchTier? {
        if !entry.fullWords.isEmpty, entry.fullWords == tokens { return .fullName }
        if prefixesAll(tokens, in: entry.fullWords) { return .fullNamePrefix }
        if prefixesAll(tokens, in: entry.fullWords + entry.otherWords) { return .nicknameOrOrganization }
        return nil
    }

    /// Every token starts some word.
    private static func prefixesAll(_ tokens: [String], in words: [String]) -> Bool {
        tokens.allSatisfy { token in words.contains { $0.hasPrefix(token) } }
    }

    /// Which person a card belongs to: its canonical full name, or its
    /// normalised display name when it has no first or last name.
    private func personKey(_ entry: Entry) -> [String] {
        entry.fullWords.isEmpty ? Self.words(entry.nameKey) : canonicalName(entry.fullWords)
    }

    /// The fullest name in the book that `words` can only mean. Every other
    /// full name `words` is a prefix-compatible subset of ("Rameen" of
    /// "Rameen Chahine") is a candidate; when the candidates all nest in one
    /// of them, that one is the person, otherwise (a "Rameen Smith" too) the
    /// name is ambiguous and stays itself.
    private func canonicalName(_ words: [String]) -> [String] {
        let fuller = fullNames.filter { $0 != words && Self.isNameSubset(words, of: $0) }
        let top = fuller.first { candidate in fuller.allSatisfy { Self.isNameSubset($0, of: candidate) } }
        return top ?? words
    }

    /// Each word of `small` prefixes a distinct word of `large`.
    /// Whether every word of `small` is a whole word of `large`, or a
    /// one-letter initial of one ("J Smith" ⊂ "John Smith"). Whole words, not
    /// prefixes: "Smith" must not link to "Smithson", nor "Al" to "Alice".
    private static func isNameSubset(_ small: [String], of large: [String]) -> Bool {
        guard small.count <= large.count else { return false }
        var remaining = large
        // Whole words first, so an initial cannot take the word a full word needs.
        for token in small.sorted(by: { $0.count > $1.count }) {
            let match = remaining.firstIndex(of: token)
                ?? (token.count == 1 ? remaining.firstIndex(where: { $0.hasPrefix(token) }) : nil)
            guard let match else { return false }
            remaining.remove(at: match)
        }
        return true
    }

    /// Lowercased, diacritic-free, single-spaced.
    private static func normalized(_ string: String) -> String {
        words(string.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil))
            .joined(separator: " ")
    }

    private static func words(_ string: String) -> [String] {
        string.split(whereSeparator: \.isWhitespace).map(String.init)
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
            entries.append(Entry(
                contact: Contact(name: name, handles: handles),
                fullName: fullName,
                otherTerms: [nickname, organization]))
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
