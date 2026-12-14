import Foundation

/// A keyword search's matcher: Foundation's `text.range(of: keyword,
/// options: [.caseInsensitive, .diacriticInsensitive]) != nil`, with a
/// byte-level fast path for ASCII text and a prefilter that rules
/// attributedBody blobs out without decoding them.
///
/// The fast path agrees with Foundation everywhere but one family of
/// oddities. When the keyword holds ß, ẞ or one of the ligatures ﬀ ﬁ ﬂ ﬃ
/// ﬄ ﬅ ﬆ, Foundation lets that character match the first letter of its
/// expansion followed by any character: "ß" matches "st", "ﬁ" matches
/// "fx", "ﬅ" matches "ss". The fast path matches only the full expansion
/// ("ss", "fi", "st"), which is the sensible answer, so it keeps it.
/// KeywordMatchTests pins both the agreement and these exceptions, and
/// fails if Foundation changes either.
struct KeywordMatcher {
    static let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]

    let keyword: String
    /// The keyword folded once (case and diacritics), as lowercased bytes,
    /// when that is ASCII with no CR or LF. Against all-ASCII text a match
    /// is then a case-insensitive byte search (CR LF is the one all-ASCII
    /// cluster Foundation will not split).
    let foldedASCII: [UInt8]?
    /// The keyword's own bytes, lowercased, when it is ASCII.
    let keywordASCII: [UInt8]?

    init(_ keyword: String) {
        self.keyword = keyword
        foldedASCII = Self.asciiBytes(keyword.folding(options: Self.options, locale: nil), excluding: [0x0A, 0x0D])
        keywordASCII = Self.asciiBytes(keyword)
    }

    func matches(_ text: String) -> Bool {
        if let needle = foldedASCII {
            var text = text
            let fast: Bool? = text.withUTF8 { bytes in
                Self.isASCII(bytes) ? Self.contains(bytes, needle) : nil
            }
            if let fast { return fast }
        }
        return Self.foundationMatches(text, keyword)
    }

    /// False only when decoding `body` cannot produce a text this keyword
    /// matches. The decoded text is a run of the blob's UTF-8 bytes
    /// (trimmed). If the keyword is ASCII and every non-ASCII character in
    /// the blob is inert (never folds to ASCII, never vanishes), a match
    /// lies in ASCII text and so its bytes appear in the blob in some case.
    /// Diacritics make a plain byte scan unsafe on its own: "cafe" matches
    /// "Café". Non-ASCII keywords always decode.
    func mayMatch(attributedBody body: Data) -> Bool {
        guard let needle = keywordASCII else { return true }
        return body.withUnsafeBytes { raw in
            let bytes = raw.bindMemory(to: UInt8.self)
            return Self.contains(bytes, needle) || Self.hasFoldableCharacter(bytes)
        }
    }

    static func foundationMatches(_ text: String, _ keyword: String) -> Bool {
        text.range(of: keyword, options: options) != nil
    }

    // MARK: Bytes

    /// `string`'s bytes lowercased, when it is non-empty ASCII holding none
    /// of `excluded`.
    private static func asciiBytes(_ string: String, excluding excluded: [UInt8] = []) -> [UInt8]? {
        let bytes = Array(string.utf8)
        guard !bytes.isEmpty, bytes.allSatisfy({ $0 < 0x80 && !excluded.contains($0) }) else { return nil }
        return bytes.map(lowercased)
    }

    @inline(__always)
    static func lowercased(_ byte: UInt8) -> UInt8 {
        byte &- 0x41 < 26 ? byte | 0x20 : byte
    }

    static func isASCII(_ bytes: UnsafeBufferPointer<UInt8>) -> Bool {
        var seen: UInt8 = 0
        for byte in bytes { seen |= byte }
        return seen < 0x80
    }

    /// Case-insensitive search for `needle` (lowercase ASCII) in `bytes`.
    /// Bytes above 0x7F never equal a needle byte.
    static func contains(_ bytes: UnsafeBufferPointer<UInt8>, _ needle: [UInt8]) -> Bool {
        let count = needle.count
        guard count > 0, bytes.count >= count else { return false }
        let first = needle[0]
        return needle.withUnsafeBufferPointer { needle in
            for start in 0 ... (bytes.count - count) where lowercased(bytes[start]) == first {
                var offset = 1
                while offset < count, lowercased(bytes[start + offset]) == needle[offset] { offset += 1 }
                if offset == count { return true }
            }
            return false
        }
    }

    /// True when `bytes` hold a well-formed non-ASCII UTF-8 character that
    /// is not inert. Malformed bytes (the typedstream's own framing) are
    /// skipped one at a time, so the scan falls back into step at the
    /// text, which is well-formed and never starts on a continuation byte.
    static func hasFoldableCharacter(_ bytes: UnsafeBufferPointer<UInt8>) -> Bool {
        var index = 0
        while index < bytes.count {
            let lead = bytes[index]
            guard lead >= 0x80 else { index += 1; continue }
            guard let (scalar, length) = scalar(at: index, in: bytes) else { index += 1; continue }
            if !isInert(scalar) { return true }
            index += length
        }
        return false
    }

    /// The well-formed UTF-8 scalar starting at `index`, and its length.
    private static func scalar(at index: Int, in bytes: UnsafeBufferPointer<UInt8>) -> (UInt32, Int)? {
        let lead = bytes[index]
        let length: Int
        var value: UInt32
        var lowest: UInt32
        switch lead {
        case 0xC2 ... 0xDF: (length, value, lowest) = (2, UInt32(lead & 0x1F), 0x80)
        case 0xE0 ... 0xEF: (length, value, lowest) = (3, UInt32(lead & 0x0F), 0x800)
        case 0xF0 ... 0xF4: (length, value, lowest) = (4, UInt32(lead & 0x07), 0x10000)
        default: return nil
        }
        guard index + length <= bytes.count else { return nil }
        for offset in 1 ..< length {
            let byte = bytes[index + offset]
            guard byte & 0xC0 == 0x80 else { return nil }
            value = value << 6 | UInt32(byte & 0x3F)
        }
        guard value >= lowest, value <= 0x10FFFF, !(0xD800 ... 0xDFFF).contains(value) else { return nil }
        return (value, length)
    }

    /// Characters that fold (case and diacritics) to something non-empty
    /// with no ASCII in it, and that Foundation never skips between two
    /// ASCII letters: punctuation, symbols, arrows, dingbats and emoji
    /// that chat text is full of. Combining marks, emoji modifiers,
    /// variation selectors, accented letters and U+FFFC (which decoding
    /// removes, joining its neighbours) are not inert. KeywordMatchTests
    /// checks every scalar here against Foundation.
    static let inertRanges: [ClosedRange<UInt32>] = [
        0x00A0 ... 0x00BF, // NBSP, ¡ © « ° · » ¿
        0x2010 ... 0x205E, // dashes, curly quotes, bullets, ellipsis, primes
        0x2190 ... 0x225F, // arrows, mathematical operators (to ≟)
        0x2270 ... 0x27BF, // ≰ onward: technical, shapes, symbols, dingbats
        0x1F000 ... 0x1F3FA, // tiles, cards, enclosed, pictographs (to 🏺)
        0x1F400 ... 0x1FAFF, // pictographs, emoticons, transport, symbols
    ]

    static func isInert(_ scalar: UInt32) -> Bool {
        inertRanges.contains { $0.contains(scalar) }
    }
}
