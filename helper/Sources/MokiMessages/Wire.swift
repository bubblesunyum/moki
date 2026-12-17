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
    /// Most attachment bytes in one chunk: 16 MiB of base64 (~22 MiB on the
    /// wire) still fits comfortably inside maxReplyBytes.
    public static let maxAttachmentChunkBytes = 16 * 1024 * 1024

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
    /// Runs the search and returns only timings, counts and schema facts —
    /// never message text, names or handles.
    case profile(MessageQuery)
    /// One byte range of one attachment, named by ROWID only: a client can
    /// never name a path. The agent clamps `length` to 1...16 MiB.
    case attachment(id: Int64, offset: Int64, length: Int)
}

/// One chunk of an attachment's bytes. `data` is base64 on the wire (the
/// Codable default for Data); `info.byteCount` is the file's size when the
/// chunk was read, so a client can tell if the file changed mid-transfer.
public struct AttachmentChunk: Sendable, Equatable, Codable {
    public var info: AttachmentInfo
    public var offset: Int64
    public var data: Data

    public init(info: AttachmentInfo, offset: Int64, data: Data) {
        self.info = info; self.offset = offset; self.data = data
    }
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
    case profile(SearchProfile)
    case attachment(AttachmentChunk)
    case failure(AgentFailure)
}

public struct AgentFailure: Error, Sendable, Equatable, Codable {
    public enum Code: String, Sendable, Codable {
        case accessDenied = "access_denied"   // the agent lacks Full Disk Access
        case notFound = "not_found"
        case badRequest = "bad_request"
        case clientRejected = "client_rejected" // peer failed the uid/code-signing check
        case ambiguousPerson = "ambiguous_person" // message: candidate names, one per line
        /// The attachment file is not on this Mac, or its path escapes the
        /// Attachments root; the two look the same to the client.
        case attachmentUnavailable = "attachment_unavailable"
        case `internal`
    }
    public var code: Code
    public var message: String
    public init(code: Code, message: String) { self.code = code; self.message = message }
}

// MARK: - Profiling (no message text, names or handles cross the wire)

public struct PhaseTiming: Sendable, Equatable, Codable {
    /// How long the agent process took to get ready for its first request.
    public static let agentStartup = "agent.startup"

    /// Stable phase name: "agent.startup", "contacts.load", "handles.load",
    /// "person.resolve", "plan", "sql", "decode", "records.build", ...
    public var name: String
    public var milliseconds: Double
    /// How many times the phase ran or items it handled, when that helps.
    public var count: Int?
    public init(name: String, milliseconds: Double, count: Int? = nil) {
        self.name = name; self.milliseconds = milliseconds; self.count = count
    }
}

public struct ArmProfile: Sendable, Equatable, Codable {
    /// e.g. "chat 412 · nanoseconds" — chat ROWIDs only, never names.
    public var label: String
    public var queries: Int
    public var rowsFetched: Int
    public var milliseconds: Double
    /// EXPLAIN QUERY PLAN detail lines for this arm's statement.
    public var plan: [String]
    public init(label: String, queries: Int, rowsFetched: Int, milliseconds: Double, plan: [String]) {
        self.label = label; self.queries = queries; self.rowsFetched = rowsFetched
        self.milliseconds = milliseconds; self.plan = plan
    }
}

public struct IndexInfo: Sendable, Equatable, Codable {
    public var table: String
    public var name: String
    public var columns: [String]
    public init(table: String, name: String, columns: [String]) {
        self.table = table; self.name = name; self.columns = columns
    }
}

public struct SchemaReport: Sendable, Equatable, Codable {
    /// Approximate row counts (MAX(ROWID)) for message, chat, handle,
    /// chat_message_join, chat_handle_join, attachment.
    public var approximateRows: [String: Int64]
    public var indexes: [IndexInfo]
    public var hasJoinMessageDate: Bool
    public var hasSecondsScaleRows: Bool
    public var journalMode: String
    public var pageSize: Int
    public var databaseBytes: Int64
    public var walBytes: Int64
    public init(approximateRows: [String: Int64], indexes: [IndexInfo], hasJoinMessageDate: Bool,
                hasSecondsScaleRows: Bool, journalMode: String, pageSize: Int,
                databaseBytes: Int64, walBytes: Int64) {
        self.approximateRows = approximateRows; self.indexes = indexes
        self.hasJoinMessageDate = hasJoinMessageDate; self.hasSecondsScaleRows = hasSecondsScaleRows
        self.journalMode = journalMode; self.pageSize = pageSize
        self.databaseBytes = databaseBytes; self.walBytes = walBytes
    }
}

public struct SearchProfile: Sendable, Equatable, Codable {
    public var phases: [PhaseTiming]
    /// Count-only facts that take no time of their own, by name:
    /// "decode.skipped", "cache", ... Absent names are zero. Decodes as
    /// empty from a profile that predates it.
    public var counters: [String: Int]
    public var arms: [ArmProfile]
    public var resultCount: Int
    public var rowsDecoded: Int
    public var attributedBodyBytes: Int
    public var totalMilliseconds: Double
    public var schema: SchemaReport
    public init(phases: [PhaseTiming], counters: [String: Int] = [:], arms: [ArmProfile], resultCount: Int,
                rowsDecoded: Int, attributedBodyBytes: Int, totalMilliseconds: Double, schema: SchemaReport) {
        self.phases = phases; self.counters = counters; self.arms = arms; self.resultCount = resultCount
        self.rowsDecoded = rowsDecoded; self.attributedBodyBytes = attributedBodyBytes
        self.totalMilliseconds = totalMilliseconds; self.schema = schema
    }

    private enum CodingKeys: String, CodingKey {
        case phases, counters, arms, resultCount, rowsDecoded, attributedBodyBytes, totalMilliseconds, schema
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        phases = try container.decode([PhaseTiming].self, forKey: .phases)
        counters = try container.decodeIfPresent([String: Int].self, forKey: .counters) ?? [:]
        arms = try container.decode([ArmProfile].self, forKey: .arms)
        resultCount = try container.decode(Int.self, forKey: .resultCount)
        rowsDecoded = try container.decode(Int.self, forKey: .rowsDecoded)
        attributedBodyBytes = try container.decode(Int.self, forKey: .attributedBodyBytes)
        totalMilliseconds = try container.decode(Double.self, forKey: .totalMilliseconds)
        schema = try container.decode(SchemaReport.self, forKey: .schema)
    }
}
