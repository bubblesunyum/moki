import Foundation
import MokiMessages

// Plain-output rendering of a record's attachments (`search --attachments`).
// Pure: AttachmentInfo in, strings out. The agent never sends a path, so
// there is none to print here — an unavailable file reads "(not on this Mac)".

/// One attachment under its message line: id, name, type and size. The
/// name, mime type and uti are sender-controlled, so they are stripped of
/// control, newline and bidi/format characters before printing — one
/// attachment must never forge extra output lines.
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
