import Foundation

// The wire contract between moki-imessage (client) and moki-messages-agent
// (the only process with Full Disk Access). One request per connection over a
// Unix-domain stream socket: the client writes one JSON object and a "\n",
// the agent writes one JSON object and a "\n", then closes. No network
// family is ever used; the socket file is 0600 in a 0700 directory.

public enum AgentWire {
    public static let bundleIdentifier = "com.moki.messages-agent"
    public static let launchdLabel = "com.moki.messages-agent"
    /// The launchd Sockets key the agent asks for via launch_activate_socket.
    public static let launchdSocketName = "Listener"
    /// Code-signing identifier the CLI is signed with; the agent requires it.
    public static let clientIdentifier = "com.moki.imessage"
    /// Info.plist key holding the code requirement a client must satisfy.
    public static let clientRequirementInfoKey = "MokiAllowedClientRequirement"
    /// Requests larger than this are refused before parsing.
    public static let maxRequestBytes = 64 * 1024
    /// Largest reply line the client buffers: 64 MiB. Replies may be large
    /// (many messages); requests stay capped by maxRequestBytes.
    public static let maxReplyBytes = 64 * 1024 * 1024

    /// ~/Library/Application Support/Moki/messages-agent.sock
    public static var defaultSocketURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Moki/messages-agent.sock")
    }
}

public enum AgentRequest: Sendable, Equatable, Codable {
    case search(MessageQuery)
    case chats(limit: Int)
    case contacts(name: String)
    case status
}

public struct ContactMatch: Sendable, Equatable, Codable {
    public var name: String
    public var handles: [String]
    public init(name: String, handles: [String]) { self.name = name; self.handles = handles }
}

public struct AgentStatus: Sendable, Equatable, Codable {
    public var chatDatabase: ChatDatabaseStatus
    /// Contacts loaded, or nil when the AddressBook was denied.
    public var contactCount: Int?
    public var openedImmutable: Bool
    public var version: String
    public init(chatDatabase: ChatDatabaseStatus, contactCount: Int?, openedImmutable: Bool, version: String) {
        self.chatDatabase = chatDatabase; self.contactCount = contactCount
        self.openedImmutable = openedImmutable; self.version = version
    }
}

/// Readability of chat.db, reported in-band by `.status`.
public enum ChatDatabaseStatus: String, Sendable, Codable {
    case ok
    case accessDenied = "access_denied"
    case notFound = "not_found"
}

/// Shared JSON coders for the agent wire protocol. Both sides agree on
/// iso8601 dates. Fresh instances per access: JSONEncoder/Decoder are
/// not Sendable, so a shared static instance would be a data race under
/// Swift 6 strict concurrency.
internal enum WireCoding {
    static var encoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return encoder
    }
    static var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }
}

public enum AgentReply: Sendable, Equatable, Codable {
    case messages([MessageRecord], openedImmutable: Bool)
    case chats([ChatSummary], openedImmutable: Bool)
    case contacts([ContactMatch])
    case status(AgentStatus)
    case failure(AgentFailure)
}

public struct AgentFailure: Error, Sendable, Equatable, Codable {
    public enum Code: String, Sendable, Codable {
        case accessDenied = "access_denied"   // the agent lacks Full Disk Access
        case notFound = "not_found"
        case badRequest = "bad_request"
        case clientRejected = "client_rejected" // peer failed the uid/code-signing check
        case ambiguousPerson = "ambiguous_person" // message: candidate names, one per line
        case `internal`
    }
    public var code: Code
    public var message: String
    public init(code: Code, message: String) { self.code = code; self.message = message }
}
