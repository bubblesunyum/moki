import Foundation

// Plain-output rendering shared by the CLI and the MCP server: one message
// (or chat, contact, attachment) on one line. Pure: records in, strings
// out. Lives here rather than in the CLI target so both front ends print a
// message exactly the same way. Sender-controlled fields (attachment name,
// mime type, uti) are stripped of control, newline and bidi/format
// characters before printing — one attachment must never forge extra
// output lines.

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

/// One attachment under its message line: id, name, type and size. The
/// agent never sends a path, so there is none to print here — an
/// unavailable file reads "(not on this Mac)".
public func formatAttachmentLine(_ attachment: AttachmentInfo) -> String {
    let type = sanitizedForDisplay(attachment.mimeType ?? attachment.uti ?? "unknown type")
    var line = "  attachment \(attachment.id): \(sanitizedForDisplay(attachment.name))"
        + " (\(type), \(formatByteCount(attachment.byteCount)))"
    if !attachment.isAvailable { line += " (not on this Mac)" }
    return line
}

public func formatAttachmentLines(_ record: MessageRecord) -> [String] {
    record.attachments.map(formatAttachmentLine)
}

/// "512 B", "1.5 KB", "3.0 MB" — one decimal past the first step.
public func formatByteCount(_ bytes: Int64) -> String {
    let formatter = NumberFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.numberStyle = .decimal
    formatter.minimumFractionDigits = 0
    formatter.maximumFractionDigits = 1
    if bytes < 1024 {
        return "\(bytes) B"
    }
    let units = ["KB", "MB", "GB", "TB"]
    var value = Double(bytes)
    var unit = "B"
    for candidate in units {
        value /= 1024
        unit = candidate
        if value < 1024 { break }
    }
    return "\(formatter.string(from: NSNumber(value: value)) ?? "\(value)") \(unit)"
}
