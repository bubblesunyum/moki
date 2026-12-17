import Foundation

/// Strips characters that must never reach a terminal line from a
/// sender-controlled string (an attachment name, mime type or uti):
/// C0/C1 controls and newlines, plus Unicode format characters — bidi
/// overrides and isolates, zero-width marks, BOM, the object replacement
/// character. Message text gets the same idea inline in the CLI's
/// `formatMessageLine`; single-line fields like these are stripped
/// outright instead. Pure and in this module so tests can reach it.
public func sanitizedForDisplay(_ text: String) -> String {
    String(text.unicodeScalars.filter { !displayStrippedCharacters.contains($0) })
}

/// Controls, newlines and Unicode format characters (bidi overrides and
/// isolates, zero-width marks, BOM, word joiner) — built once.
private let displayStrippedCharacters: CharacterSet = {
    let formatRanges: [ClosedRange<UInt32>] = [
        0x00AD...0x00AD, 0x0600...0x0605, 0x061C...0x061C, 0x06DD...0x06DD,
        0x070F...0x070F, 0x0890...0x0891, 0x08E2...0x08E2, 0x180E...0x180E,
        0x200B...0x200F, 0x2028...0x202E, 0x2060...0x2064, 0x2066...0x206F,
        0xFEFF...0xFEFF, 0xFFF0...0xFFFB, 0xFFFC...0xFFFC,
        0x110BD...0x110BD, 0x1BCA0...0x1BCA3, 0x1D173...0x1D17A,
        0xE0001...0xE0001, 0xE0020...0xE007F,
    ]
    var stripped = CharacterSet.controlCharacters
    stripped.formUnion(.newlines)
    for range in formatRanges {
        for value in range {
            if let scalar = Unicode.Scalar(value) { stripped.insert(scalar) }
        }
    }
    return stripped
}()

/// Makes an attachment's display name safe to use as a file name in the
/// CLI's output directory. Pure, so it lives here rather than in the CLI
/// target (which tests cannot import): the name comes from the database,
/// so it is untrusted and must never be able to escape the output folder.
public enum AttachmentFilename {
    /// Longest sanitised name, in UTF-8 bytes, extension included.
    public static let maxUTF8Bytes = 200

    /// Strips path separators, control and bidi/format characters (a saved
    /// path is printed, and shown by Finder), drops leading dots
    /// (and blanks), and caps the result at `maxUTF8Bytes` UTF-8 bytes
    /// without splitting a scalar or losing the extension. A name with
    /// nothing usable left becomes "attachment-<id>".
    public static func sanitized(_ name: String, fallbackID: Int64) -> String {
        var cleaned = ""
        cleaned.reserveCapacity(name.count)
        for scalar in name.unicodeScalars {
            if scalar == "/" || scalar == "\\" { continue }
            if displayStrippedCharacters.contains(scalar) { continue }
            cleaned.unicodeScalars.append(scalar)
        }
        cleaned = cleaned.trimmingCharacters(in: .whitespacesAndNewlines)
        while let first = cleaned.first, first == "." || first == " " {
            cleaned.removeFirst()
        }
        while let last = cleaned.last, last == "." || last == " " {
            cleaned.removeLast()
        }
        guard !cleaned.isEmpty else { return "attachment-\(fallbackID)" }
        return capped(cleaned)
    }

    /// Truncates to `maxUTF8Bytes` UTF-8 bytes, keeping the extension
    /// (the last dot and what follows, when the stem survives losing it).
    private static func capped(_ name: String) -> String {
        guard name.utf8.count > maxUTF8Bytes else { return name }
        var stem = name
        var suffix = ""
        if let dot = name.lastIndex(of: "."), dot != name.startIndex {
            let ext = String(name[name.index(after: dot)...])
            let stemPart = String(name[..<dot])
            if !stemPart.isEmpty, ext.utf8.count + 1 < maxUTF8Bytes {
                stem = stemPart
                suffix = "." + ext
            }
        }
        var out = ""
        var bytes = suffix.utf8.count
        for scalar in stem.unicodeScalars {
            let width = String(scalar).utf8.count
            if bytes + width > maxUTF8Bytes { break }
            out.unicodeScalars.append(scalar)
            bytes += width
        }
        // Truncation must not leave a trailing dot or space behind.
        while let last = out.last, last == "." || last == " " { out.removeLast() }
        let result = out + suffix
        return result.isEmpty ? String(name.prefix(8)) : result
    }
}
