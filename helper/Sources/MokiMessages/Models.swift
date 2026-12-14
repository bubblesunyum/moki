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
    /// Newest-first cap on returned messages.
    public var limit: Int

    public init(
        person: String? = nil, keyword: String? = nil,
        since: Date? = nil, until: Date? = nil, chat: String? = nil,
        includeGroups: Bool = false, includeReactions: Bool = false, limit: Int = 50
    ) {
        self.person = person; self.keyword = keyword
        self.since = since; self.until = until; self.chat = chat
        self.includeGroups = includeGroups; self.includeReactions = includeReactions
        self.limit = limit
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
    public var service: String?     // iMessage, SMS, RCS

    public init(id: Int64, date: Date, isFromMe: Bool, handle: String?, sender: String,
                chat: String?, isGroup: Bool, text: String, attachmentCount: Int, service: String?) {
        self.id = id; self.date = date; self.isFromMe = isFromMe; self.handle = handle
        self.sender = sender; self.chat = chat; self.isGroup = isGroup; self.text = text
        self.attachmentCount = attachmentCount; self.service = service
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
