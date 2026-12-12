import Foundation

/// Decodes the plain text out of a `message.attributedBody` blob.
///
/// Newer macOS stores message text only in `attributedBody`: an
/// `NSAttributedString` archived with the legacy `NSArchiver` "typedstream"
/// format (header bytes `0x04 0x0B "streamtyped" 0x81 0xE8 0x03 ...`).
/// The bytes are parsed directly; `NSUnarchiver` / `NSKeyedUnarchiver` are
/// deliberately not used (deprecated, unsafe on arbitrary database content).
public enum AttributedBody {
    public static func text(from data: Data) -> String? {
        guard !data.isEmpty else { return nil }
        let bytes = [UInt8](data)

        // Keyed-archive (NSKeyedArchiver) blobs start with "bplist" and also
        // contain "NSString", but they are not the legacy typedstream format
        // this parser understands. Reject them explicitly.
        if bytes.starts(with: Array("bplist".utf8)) {
            return nil
        }

        // Typedstream blobs begin with 0x04 0x0B "streamtyped" ... . Require
        // the header near the start so unrelated bytes containing "NSString"
        // do not misparse.
        guard hasStreamtypedHeader(bytes) else { return nil }

        // Locate the embedded string object's class name.
        guard let classEnd = endOfStringClass(in: bytes) else { return nil }

        // The real typedstream pattern before an NSString payload is
        // "NSString" 0x01 0x94 0x84 0x01 0x2B <len> <bytes>. Match the
        // trailing 0x84 0x01 0x2B within a small window after the class name
        // instead of taking any stray 0x2B (value 43) in object-table bytes.
        guard let marker = stringPayloadMarker(after: classEnd, in: bytes) else { return nil }
        var cursor = marker + 3
        guard cursor < bytes.count else { return nil }

        // Length prefix: < 0x80 is the length itself; 0x81 means the next
        // 2 bytes are a UInt16 little-endian length; 0x82 means the next
        // 4 bytes are a UInt32 little-endian length.
        let prefix = bytes[cursor]
        cursor += 1
        let length: Int
        if prefix < 0x80 {
            length = Int(prefix)
        } else if prefix == 0x81 {
            guard cursor + 2 <= bytes.count else { return nil }
            length = Int(bytes[cursor]) | (Int(bytes[cursor + 1]) << 8)
            cursor += 2
        } else if prefix == 0x82 {
            guard cursor + 4 <= bytes.count else { return nil }
            length = Int(bytes[cursor])
                | (Int(bytes[cursor + 1]) << 8)
                | (Int(bytes[cursor + 2]) << 16)
                | (Int(bytes[cursor + 3]) << 24)
            cursor += 4
        } else {
            return nil
        }

        // Payload: exactly `length` UTF-8 bytes.
        guard length >= 0, cursor + length <= bytes.count else { return nil }
        let payload = bytes[cursor..<(cursor + length)]
        guard let decoded = String(bytes: payload, encoding: .utf8) else { return nil }

        // Attachment placeholders carry no text; surrounding whitespace is padding.
        let cleaned = decoded
            .replacingOccurrences(of: "\u{FFFC}", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return nil }
        return cleaned
    }

    /// Whether the bytes carry the typedstream "streamtyped" header near the
    /// start (within the first 16 bytes).
    private static func hasStreamtypedHeader(_ bytes: [UInt8]) -> Bool {
        let needle = Array("streamtyped".utf8)
        guard needle.count <= bytes.count else { return false }
        let latestStart = min(16, bytes.count - needle.count)
        for i in 0...latestStart {
            if bytes[i..<(i + needle.count)].elementsEqual(needle) {
                return true
            }
        }
        return false
    }

    /// Offset of the 0x84 0x01 0x2B string-start sequence following the string
    /// class name, searched only within a small window (≤ 16 bytes) after
    /// `classEnd` so a stray 0x2B elsewhere cannot hijack the parse.
    private static func stringPayloadMarker(after classEnd: Int, in bytes: [UInt8]) -> Int? {
        let prelude: [UInt8] = [0x84, 0x01, 0x2B]
        guard classEnd >= 0, classEnd + prelude.count <= bytes.count else { return nil }
        let windowEnd = min(classEnd + 16, bytes.count - prelude.count)
        guard classEnd <= windowEnd else { return nil }
        for i in classEnd...windowEnd {
            if bytes[i..<(i + prelude.count)].elementsEqual(prelude) {
                return i
            }
        }
        return nil
    }

    /// End offset (exclusive) of the earliest `NSString` / `NSMutableString`
    /// class-name occurrence, or `nil` when neither is present.
    private static func endOfStringClass(in bytes: [UInt8]) -> Int? {
        var earliest: Int?
        for name in ["NSMutableString", "NSString"] {
            let needle = Array(name.utf8)
            guard needle.count <= bytes.count else { continue }
            for i in 0...(bytes.count - needle.count) {
                if bytes[i..<(i + needle.count)].elementsEqual(needle) {
                    let end = i + needle.count
                    if let current = earliest {
                        if end < current {
                            earliest = end
                        }
                    } else {
                        earliest = end
                    }
                    break
                }
            }
        }
        return earliest
    }
}
