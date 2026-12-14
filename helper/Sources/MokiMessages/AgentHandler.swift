import Foundation

// Request handling for moki-messages-agent: pure, testable, no sockets.
//
// One AgentHandler answers one decoded request per `handle` call, opening
// chat.db and the AddressBook fresh each time (strictly read-only) so a
// newly granted Full Disk Access grant takes effect without restarting the
// agent. It never throws: every failure becomes an `AgentReply.failure`
// whose message is a fixed string — never message text, never client data.
public struct AgentHandler: Sendable {
    private let chatDatabaseURL: URL
    private let contactRoots: [URL]
    private let version: String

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

    /// Answers one decoded request. Never throws; every failure is an
    /// `AgentReply.failure`.
    public func handle(_ request: AgentRequest) -> AgentReply {
        switch request {
        case .search(var query):
            query.limit = Self.clamped(query.limit, max: Self.maxSearchLimit)
            return search(query)
        case .chats(let limit):
            return chats(limit: Self.clamped(limit, max: Self.maxChatsLimit))
        case .contacts(let name):
            return contacts(matching: name)
        case .status:
            return status()
        }
    }

    /// Clamps a caller-supplied limit into 1...max.
    private static func clamped(_ value: Int, max upper: Int) -> Int {
        min(upper, max(1, value))
    }

    // MARK: - Requests

    /// Shared open path for search and chats: contacts are best-effort (a
    /// denied AddressBook falls back to raw handles while messages stay
    /// readable); denial or absence of chat.db maps to a failure once.
    private func openDatabase() -> Result<ChatDatabase, AgentFailure> {
        let book = (try? ContactBook.load(roots: contactRoots)) ?? .empty
        do {
            return .success(try ChatDatabase(url: chatDatabaseURL, contacts: book))
        } catch {
            return .failure(Self.failure(for: error))
        }
    }

    private func search(_ query: MessageQuery) -> AgentReply {
        let db: ChatDatabase
        switch openDatabase() {
        case .failure(let failure):
            return .failure(failure)
        case .success(let opened):
            db = opened
        }
        do {
            return .messages(try db.search(query), openedImmutable: db.openedImmutable)
        } catch {
            return .failure(Self.failure(for: error))
        }
    }

    private func chats(limit: Int) -> AgentReply {
        let db: ChatDatabase
        switch openDatabase() {
        case .failure(let failure):
            return .failure(failure)
        case .success(let opened):
            db = opened
        }
        do {
            return .chats(try db.chats(limit: limit), openedImmutable: db.openedImmutable)
        } catch {
            return .failure(Self.failure(for: error))
        }
    }

    private func contacts(matching name: String) -> AgentReply {
        let book: ContactBook
        do {
            book = try ContactBook.load(roots: contactRoots)
        } catch {
            return .failure(Self.failure(for: error))
        }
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

    private func status() -> AgentReply {
        let loaded = try? ContactBook.load(roots: contactRoots)
        let book = loaded ?? .empty
        do {
            let db = try ChatDatabase(url: chatDatabaseURL, contacts: book)
            return .status(AgentStatus(
                chatDatabase: .ok,
                contactCount: loaded?.count,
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
                        contactCount: loaded?.count,
                        openedImmutable: false,
                        version: version))
                case .notFound:
                    return .status(AgentStatus(
                        chatDatabase: .notFound,
                        contactCount: loaded?.count,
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
