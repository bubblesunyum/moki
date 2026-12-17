import Foundation

// The contract between the reader (ChatDatabase, ContactBook) and its callers.
// Everything here is a value; nothing here can write to a source.

/// What to look for. Every filter is optional; they combine with AND.
public struct MessageQuery: Sendable, Equatable, Codable {
    /// A contact name ("Sam", "Sam Rivera") or a raw handle fragment
    /// ("+1415555", "sam@example.com").
    public var person: String?
    /// Case- and diacritic-insensitive substring of the message text.
    public var keyword: String?
    /// Inclusive lower bound.
    public var since: Date?
    /// Exclusive upper bound.
    public var until: Date?
    /// Substring of a chat's display name or identifier.
    public var chat: String?
    /// With `person`: also return everything said in group chats the person
    /// is in, not just what they sent there.
    public var includeGroups: Bool
    /// Include tapbacks/reactions (associated_message_type != 0).
    public var includeReactions: Bool
    /// Only messages that carry at least one attachment.
    public var attachmentsOnly: Bool
    /// Newest-first cap on returned messages.
    public var limit: Int

    public init(
        person: String? = nil, keyword: String? = nil,
        since: Date? = nil, until: Date? = nil, chat: String? = nil,
        includeGroups: Bool = false, includeReactions: Bool = false,
        attachmentsOnly: Bool = false, limit: Int = 50
    ) {
        self.person = person; self.keyword = keyword
        self.since = since; self.until = until; self.chat = chat
        self.includeGroups = includeGroups; self.includeReactions = includeReactions
        self.attachmentsOnly = attachmentsOnly; self.limit = limit
    }

    private enum CodingKeys: String, CodingKey {
        case person, keyword, since, until, chat
        case includeGroups, includeReactions, attachmentsOnly, limit
    }

    /// Tolerates a query encoded before `attachmentsOnly` existed.
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        person = try container.decodeIfPresent(String.self, forKey: .person)
        keyword = try container.decodeIfPresent(String.self, forKey: .keyword)
        since = try container.decodeIfPresent(Date.self, forKey: .since)
        until = try container.decodeIfPresent(Date.self, forKey: .until)
        chat = try container.decodeIfPresent(String.self, forKey: .chat)
        includeGroups = try container.decode(Bool.self, forKey: .includeGroups)
        includeReactions = try container.decode(Bool.self, forKey: .includeReactions)
        attachmentsOnly = try container.decodeIfPresent(Bool.self, forKey: .attachmentsOnly) ?? false
        limit = try container.decode(Int.self, forKey: .limit)
    }
}

/// One file attached to a message, by its `attachment.ROWID` only: a client
/// can name an id back to the agent, never a path on this Mac.
public struct AttachmentInfo: Sendable, Equatable, Codable {
    public var id: Int64            // attachment.ROWID
    /// transfer_name, else the last path component of filename, else
    /// "attachment-<id>".
    public var name: String
    public var mimeType: String?
    public var uti: String?
    /// Size on disk when the file can be served now, else total_bytes.
    public var byteCount: Int64
    /// The file can be served now (present, regular, inside the root).
    public var isAvailable: Bool

    public init(
        id: Int64, name: String, mimeType: String? = nil, uti: String? = nil,
        byteCount: Int64, isAvailable: Bool
    ) {
        self.id = id; self.name = name; self.mimeType = mimeType; self.uti = uti
        self.byteCount = byteCount; self.isAvailable = isAvailable
    }

    /// The display name for a database row: the last component of
    /// transfer_name, else the last path component of filename, else
    /// the fallback. A transfer_name is sender-controlled and must
    /// never surface as the path it may happen to hold, so only its
    /// final component — after either separator — is ever shown.
    static func derivedName(id: Int64, transferName: String?, filename: String?) -> String {
        if let transferName, let last = lastPathComponent(transferName) {
            return last
        }
        if let filename, let last = lastPathComponent(filename) {
            return last
        }
        return "attachment-\(id)"
    }

    /// The last non-separator component of a would-be path, split on
    /// both "/" and "\" (a Windows-style path in transfer_name is still
    /// a path). Nil when nothing usable remains: blank, or only
    /// separators, "." or "..".
    private static func lastPathComponent(_ value: String) -> String? {
        let parts = value.split(whereSeparator: { $0 == "/" || $0 == "\\" })
        guard let last = parts.last else { return nil }
        let trimmed = String(last).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != ".", trimmed != ".." else { return nil }
        return trimmed
    }
}

public struct MessageRecord: Sendable, Equatable, Codable {
    public var id: Int64            // message.ROWID
    public var date: Date
    public var isFromMe: Bool
    public var handle: String?      // raw handle.id of the sender (nil when from me)
    public var sender: String       // contact name, else handle, else "me"
    public var chat: String?        // chat display name, else participant names
    public var isGroup: Bool
    public var text: String         // "" when the message is only an attachment
    public var attachmentCount: Int
    /// The message's attachments, ordered by attachment ROWID. Empty when
    /// the database has no attachment table to describe them with (the
    /// count above still falls back to the join, then the cache flag).
    public var attachments: [AttachmentInfo]
    public var service: String?     // iMessage, SMS, RCS

    public init(id: Int64, date: Date, isFromMe: Bool, handle: String?, sender: String,
                chat: String?, isGroup: Bool, text: String, attachmentCount: Int,
                attachments: [AttachmentInfo] = [], service: String?) {
        self.id = id; self.date = date; self.isFromMe = isFromMe; self.handle = handle
        self.sender = sender; self.chat = chat; self.isGroup = isGroup; self.text = text
        self.attachmentCount = attachmentCount; self.attachments = attachments
        self.service = service
    }

    private enum CodingKeys: String, CodingKey {
        case id, date, isFromMe, handle, sender, chat, isGroup, text
        case attachmentCount, attachments, service
    }

    /// Tolerates a record encoded before `attachments` existed.
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(Int64.self, forKey: .id)
        date = try container.decode(Date.self, forKey: .date)
        isFromMe = try container.decode(Bool.self, forKey: .isFromMe)
        handle = try container.decodeIfPresent(String.self, forKey: .handle)
        sender = try container.decode(String.self, forKey: .sender)
        chat = try container.decodeIfPresent(String.self, forKey: .chat)
        isGroup = try container.decode(Bool.self, forKey: .isGroup)
        text = try container.decode(String.self, forKey: .text)
        attachmentCount = try container.decode(Int.self, forKey: .attachmentCount)
        attachments = try container.decodeIfPresent([AttachmentInfo].self, forKey: .attachments) ?? []
        service = try container.decodeIfPresent(String.self, forKey: .service)
    }
}

public struct ChatSummary: Sendable, Equatable, Codable {
    public var id: Int64            // chat.ROWID
    public var name: String         // display name, else participant names
    public var participants: [String] // contact names, else handles
    public var isGroup: Bool
    public var messageCount: Int
    public var lastDate: Date?

    public init(id: Int64, name: String, participants: [String], isGroup: Bool,
                messageCount: Int, lastDate: Date?) {
        self.id = id; self.name = name; self.participants = participants
        self.isGroup = isGroup; self.messageCount = messageCount; self.lastDate = lastDate
    }
}

/// Typed failures the CLI can act on.
public enum MessagesError: Error, Equatable, Sendable {
    /// macOS refused the read: Full Disk Access is missing.
    case accessDenied(path: String)
    case notFound(path: String)
    case sqlite(code: Int32, message: String)
    /// A name query matched more than one contact at its best match tier;
    /// the caller should ask with a fuller name. Names only, never handles.
    case ambiguousPerson(candidates: [String])
}
