import Foundation

// Request handling for moki-messages-agent: pure, testable, no sockets.
//
// One AgentHandler answers one decoded request per `handle` call, strictly
// read-only. It keeps chat.db and the parsed AddressBook warm between
// requests (see AgentCache) so a request costs a couple of stat calls and the
// query itself, not a 150 ms contact reload and a database reopen. It never
// throws: every failure becomes an `AgentReply.failure` whose message is a
// fixed string — never message text, never client data.
//
// A class because it owns mutable warm state: one thread serves it (the agent
// answers connections serially; the CLI's direct mode makes one per process).
public final class AgentHandler {
    private let chatDatabaseURL: URL
    private let contactRoots: [URL]
    private let version: String
    private let cache = AgentCache()
    /// Set once by the agent; consumed by the first request. nil: never set.
    private var pendingStartupMilliseconds: Double?

    static let maxSearchLimit = 1000
    static let maxChatsLimit = 500

    public init(
        chatDatabaseURL: URL = ChatDatabase.defaultURL,
        contactRoots: [URL] = ContactBook.defaultRoots,
        version: String
    ) {
        self.chatDatabaseURL = chatDatabaseURL
        self.contactRoots = contactRoots
        self.version = version
    }

    /// Decodes one request (Data, already size-capped by the socket layer)
    /// and returns the reply. Never throws; every failure is an
    /// `AgentReply.failure`.
    public func handle(_ requestData: Data) -> AgentReply {
        guard requestData.count <= AgentWire.maxRequestBytes else {
            return .failure(AgentFailure(code: .badRequest, message: "bad request"))
        }
        let request: AgentRequest
        do {
            request = try WireCoding.decoder.decode(AgentRequest.self, from: requestData)
        } catch {
            return .failure(AgentFailure(code: .badRequest, message: "bad request"))
        }
        return handle(request)
    }

    /// Tells the handler how long the agent process took to get ready for
    /// its first request. The next request consumes it: a profile reports it
    /// as phase `PhaseTiming.agentStartup`, and every request after that
    /// reports 0. Without this call (CLI direct mode) no such phase appears.
    public func recordAgentStartup(_ elapsed: Duration) {
        pendingStartupMilliseconds = elapsed.milliseconds
    }

    /// The agent's startup time for the first request, then 0 for every
    /// later one; nil when no startup was ever recorded.
    private func takeStartupMilliseconds() -> Double? {
        guard let pending = pendingStartupMilliseconds else { return nil }
        pendingStartupMilliseconds = 0
        return pending
    }

    /// Answers one decoded request. Never throws; every failure is an
    /// `AgentReply.failure`.
    public func handle(_ request: AgentRequest) -> AgentReply {
        let startup = takeStartupMilliseconds()
        switch request {
        case .search(var query):
            query.limit = Self.clamped(query.limit, max: Self.maxSearchLimit)
            return search(query)
        case .profile(var query):
            query.limit = Self.clamped(query.limit, max: Self.maxSearchLimit)
            return profile(query, startupMilliseconds: startup)
        case .chats(let limit):
            return chats(limit: Self.clamped(limit, max: Self.maxChatsLimit))
        case .contacts(let name):
            return contacts(matching: name)
        case .status:
            return status()
        case .attachment(let id, let offset, let length):
            return attachment(id: id, offset: offset, length: length)
        }
    }

    /// Clamps a caller-supplied limit into 1...max.
    private static func clamped(_ value: Int, max upper: Int) -> Int {
        min(upper, max(1, value))
    }

    // MARK: - Warm resources

    /// A chat.db handle for one request, and how long getting it took.
    private struct OpenedDatabase {
        var database: ChatDatabase
        var hit: Bool
        var milliseconds: Double
    }

    private func openDatabase(contacts: ContactBook) throws -> OpenedDatabase {
        let (opened, milliseconds) = try timed {
            try cache.database(at: chatDatabaseURL, contacts: contacts)
        }
        return OpenedDatabase(database: opened.database, hit: opened.hit, milliseconds: milliseconds)
    }

    private func isSQLiteError(_ error: Error) -> Bool {
        if case .sqlite? = error as? MessagesError { return true }
        return false
    }

    /// Runs `body` against a database. A cached connection that fails with
    /// an SQLite error is dropped and the request retried once on a fresh
    /// one (all reads, so a retry is safe); a fresh connection's SQLite
    /// error is the answer, and it is dropped too.
    private func withDatabase<T>(
        contacts: ContactBook, _ body: (OpenedDatabase) throws -> T
    ) throws -> T {
        let opened = try openDatabase(contacts: contacts)
        do {
            return try body(opened)
        } catch where opened.hit && isSQLiteError(error) {
            cache.dropDatabase()
        } catch where isSQLiteError(error) {
            cache.dropDatabase()
            throw error
        }
        let fresh = try openDatabase(contacts: contacts)
        do {
            return try body(fresh)
        } catch where isSQLiteError(error) {
            cache.dropDatabase()
            throw error
        }
    }

    // MARK: - Requests

    private func search(_ query: MessageQuery) -> AgentReply {
        let book = cache.contacts(roots: contactRoots).book
        do {
            return try withDatabase(contacts: book) { opened in
                .messages(try opened.database.search(query), openedImmutable: opened.database.openedImmutable)
            }
        } catch {
            return .failure(Self.failure(for: error))
        }
    }

    /// Runs `query` as `search` does, timed phase by phase, and returns
    /// only the timings, counts and schema facts: the records never leave.
    /// Failures map exactly as `search`'s do.
    ///
    /// Resource facts: counters "cache.hit" and "cache.miss" say how many of
    /// the two warm resources (contacts, database) were served warm; phases
    /// "contacts.load" and "database.open" time the lookup or the load, with
    /// count 0 when served from cache and otherwise contacts parsed / 1
    /// connection.
    private func profile(_ query: MessageQuery, startupMilliseconds: Double?) -> AgentReply {
        let (contacts, contactsMilliseconds) = timed { cache.contacts(roots: contactRoots) }
        do {
            return try withDatabase(contacts: contacts.book) { opened in
                let profiler = SearchProfiler()
                if let startupMilliseconds {
                    profiler.add(PhaseTiming.agentStartup, milliseconds: startupMilliseconds)
                }
                profiler.add("contacts.load", milliseconds: contactsMilliseconds, count: contacts.loaded)
                profiler.add("database.open", milliseconds: opened.milliseconds, count: opened.hit ? 0 : 1)
                let (records, searchMilliseconds) = try timed {
                    try opened.database.search(query, profiler: profiler)
                }
                let schema = try profiler.measure("schema.report") { try opened.database.schemaReport() }
                let hits = (contacts.hit ? 1 : 0) + (opened.hit ? 1 : 0)
                return .profile(SearchProfile(
                    phases: profiler.phases,
                    counters: ["cache.hit": hits, "cache.miss": 2 - hits],
                    arms: profiler.arms,
                    resultCount: records.count,
                    rowsDecoded: profiler.rowsDecoded,
                    attributedBodyBytes: profiler.attributedBodyBytes,
                    totalMilliseconds: contactsMilliseconds + opened.milliseconds + searchMilliseconds,
                    schema: schema))
            }
        } catch {
            return .failure(Self.failure(for: error))
        }
    }

    private func chats(limit: Int) -> AgentReply {
        let book = cache.contacts(roots: contactRoots).book
        do {
            return try withDatabase(contacts: book) { opened in
                .chats(try opened.database.chats(limit: limit), openedImmutable: opened.database.openedImmutable)
            }
        } catch {
            return .failure(Self.failure(for: error))
        }
    }

    private func contacts(matching name: String) -> AgentReply {
        let result = cache.contacts(roots: contactRoots)
        if let error = result.error {
            return .failure(Self.failure(for: error))
        }
        let book = result.book
        var grouped: [String: [String]] = [:]
        var order: [String] = []
        for handle in book.handles(matching: name) {
            let resolved = book.name(for: handle) ?? handle
            if grouped[resolved] == nil { order.append(resolved) }
            grouped[resolved, default: []].append(handle)
        }
        let matches = order.sorted().map { ContactMatch(name: $0, handles: grouped[$0] ?? []) }
        return .contacts(matches)
    }

    /// One byte range of one attachment. Length clamps to 1...16 MiB (its
    /// base64 still fits maxReplyBytes) and a negative offset is a bad
    /// request; an offset past the end reads as an empty chunk. Failures
    /// stay fixed strings — never a path or a file name.
    private func attachment(id: Int64, offset: Int64, length: Int) -> AgentReply {
        guard offset >= 0 else {
            return .failure(AgentFailure(code: .badRequest, message: "bad request"))
        }
        let clampedLength = Self.clamped(length, max: AgentWire.maxAttachmentChunkBytes)
        let book = cache.contacts(roots: contactRoots).book
        do {
            return try withDatabase(contacts: book) { opened in
                .attachment(try opened.database.attachmentChunk(
                    id: id, offset: offset, length: clampedLength))
            }
        } catch let error as AttachmentStoreError {
            switch error {
            case .notFound:
                return .failure(AgentFailure(code: .notFound, message: "not found"))
            case .unavailable:
                return .failure(AgentFailure(
                    code: .attachmentUnavailable, message: "attachment unavailable"))
            case .badRequest:
                return .failure(AgentFailure(code: .badRequest, message: "bad request"))
            }
        } catch {
            return .failure(Self.failure(for: error))
        }
    }

    /// Diagnostics bypass the connection cache: doctor must say whether
    /// chat.db can be opened now, not whether a connection opened earlier
    /// still works. Contacts still come from the cache.
    private func status() -> AgentReply {
        let contacts = cache.contacts(roots: contactRoots)
        let loadedCount = contacts.error == nil ? contacts.book.count : nil
        do {
            let db = try ChatDatabase(url: chatDatabaseURL, contacts: contacts.book)
            return .status(AgentStatus(
                chatDatabase: .ok,
                contactCount: loadedCount,
                openedImmutable: db.openedImmutable,
                version: version))
        } catch {
            // Denial and absence are reported in-band: that is what the
            // status triple ("ok", "access_denied", "not_found") is for.
            if let messagesError = error as? MessagesError {
                switch messagesError {
                case .accessDenied:
                    return .status(AgentStatus(
                        chatDatabase: .accessDenied,
                        contactCount: loadedCount,
                        openedImmutable: false,
                        version: version))
                case .notFound:
                    return .status(AgentStatus(
                        chatDatabase: .notFound,
                        contactCount: loadedCount,
                        openedImmutable: false,
                        version: version))
                case .sqlite, .ambiguousPerson:
                    break
                }
            }
            return .failure(AgentFailure(code: .internal, message: "internal error"))
        }
    }

    // MARK: - Errors

    /// Fixed-string mapping: sqlite details can echo SQL carrying the
    /// caller's keyword, so anything beyond denial/absence is "internal
    /// error". Every failure carries no detail except ambiguousPerson, which
    /// carries contact display names only (one per line), never handles.
    static func failure(for error: Error) -> AgentFailure {
        if let messagesError = error as? MessagesError {
            switch messagesError {
            case .accessDenied:
                return AgentFailure(code: .accessDenied, message: "access denied")
            case .notFound:
                return AgentFailure(code: .notFound, message: "not found")
            case .ambiguousPerson(let candidates):
                // Candidate display names only, one per line; never handles.
                return AgentFailure(
                    code: .ambiguousPerson, message: candidates.joined(separator: "\n"))
            case .sqlite:
                break
            }
        }
        return AgentFailure(code: .internal, message: "internal error")
    }
}

/// Runs `body` and returns its value with how long it took, in milliseconds.
public func timed<T>(_ body: () throws -> T) rethrows -> (value: T, milliseconds: Double) {
    let clock = ContinuousClock()
    let start = clock.now
    let value = try body()
    return (value, (clock.now - start).milliseconds)
}
