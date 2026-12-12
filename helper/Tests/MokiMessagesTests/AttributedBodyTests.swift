import Foundation
import Testing

@testable import MokiMessages

/// Fixtures are real-shaped typedstream blobs: streamtyped header, the
/// NSAttributedString / NSObject / NSString class chain, the
/// `0x01 0x94 0x84 0x01 0x2B` prelude before the string, then trailing
/// attribute-dictionary bytes — so the parser is tested against the layout
/// macOS actually writes, not just the minimal case.
@Suite struct AttributedBodyTests {
    enum LengthForm {
        case short
        case u16
        case u32
    }

    static func typedstream(
        _ string: String,
        form: LengthForm? = nil,
        stringClass: String = "NSString"
    ) -> Data {
        var out = Data()
        // Legacy NSArchiver header.
        out.append(contentsOf: [0x04, 0x0B])
        out.append(contentsOf: "streamtyped".utf8)
        out.append(contentsOf: [0x81, 0xE8, 0x03])
        // Class chain for the archived NSAttributedString.
        for name in ["NSAttributedString", "NSObject", stringClass] {
            out.append(0x55)  // class-name marker, as NSArchiver writes it
            out.append(UInt8(name.utf8.count))
            out.append(contentsOf: name.utf8)
        }
        // Prelude immediately before the string payload.
        out.append(contentsOf: [0x01, 0x94, 0x84, 0x01, 0x2B])
        let payload = Array(string.utf8)
        let resolved: LengthForm =
            form
            ?? (payload.count < 0x80 ? .short : payload.count <= 0xFFFF ? .u16 : .u32)
        switch resolved {
        case .short:
            out.append(UInt8(payload.count))
        case .u16:
            out.append(0x81)
            out.append(UInt8(payload.count & 0xFF))
            out.append(UInt8((payload.count >> 8) & 0xFF))
        case .u32:
            out.append(0x82)
            out.append(UInt8(payload.count & 0xFF))
            out.append(UInt8((payload.count >> 8) & 0xFF))
            out.append(UInt8((payload.count >> 16) & 0xFF))
            out.append(UInt8((payload.count >> 24) & 0xFF))
        }
        out.append(contentsOf: payload)
        // Trailing attribute dictionary, as macOS writes it.
        out.append(contentsOf: [0x01, 0x86, 0xA0])
        out.append(contentsOf: "NSDictionary".utf8)
        out.append(contentsOf: "__kIMMessagePartAttributeName".utf8)
        out.append(contentsOf: [0x86, 0x84, 0x01, 0x00])
        return out
    }

    @Test func shortString() {
        let data = Self.typedstream("Hello, world!")
        #expect(AttributedBody.text(from: data) == "Hello, world!")
    }

    @Test func mutableStringClass() {
        let data = Self.typedstream("Mutable works", stringClass: "NSMutableString")
        #expect(AttributedBody.text(from: data) == "Mutable works")
    }

    @Test func u16LengthForm() {
        let message = String(repeating: "a", count: 300)
        let data = Self.typedstream(message, form: .u16)
        #expect(data.count > 300)
        #expect(AttributedBody.text(from: data) == message)
    }

    @Test func u32LengthForm() {
        let message = String(repeating: "b", count: 70_000)
        let data = Self.typedstream(message, form: .u32)
        #expect(AttributedBody.text(from: data) == message)
    }

    @Test func multibyteUTF8() {
        let message = "Café 🎉 naïve 日本語"
        let data = Self.typedstream(message)
        #expect(AttributedBody.text(from: data) == message)
    }

    @Test func multibyteUTF8AcrossLengthForms() {
        // Byte count (not character count) drives the length prefix.
        let message = String(repeating: "🎉", count: 100)  // 400 bytes
        let data = Self.typedstream(message, form: .u16)
        #expect(AttributedBody.text(from: data) == message)
    }

    @Test func attachmentPlaceholderStripped() {
        let data = Self.typedstream("\u{FFFC}Hello\u{FFFC}")
        #expect(AttributedBody.text(from: data) == "Hello")
    }

    @Test func onlyPlaceholderReturnsNil() {
        let data = Self.typedstream("\u{FFFC}")
        #expect(AttributedBody.text(from: data) == nil)
    }

    @Test func surroundingWhitespaceTrimmed() {
        let data = Self.typedstream("  hi  \n")
        #expect(AttributedBody.text(from: data) == "hi")
    }

    @Test func emptyDataReturnsNil() {
        #expect(AttributedBody.text(from: Data()) == nil)
    }

    @Test func randomBytesReturnNil() {
        var rng = SystemRandomNumberGenerator()
        for _ in 0..<50 {
            let count = Int.random(in: 1...256, using: &rng)
            let bytes = (0..<count).map { _ in UInt8.random(in: 0...255, using: &rng) }
            #expect(AttributedBody.text(from: Data(bytes)) == nil)
        }
    }

    @Test func truncatedInputReturnsNil() {
        let full = Self.typedstream("Hello, truncation!")
        let payload = try! #require(Self.payloadRange(in: full))
        // Cuts anywhere inside (or before) the payload must return nil, never trap.
        for end in [0, 1, 8, 16, payload.lowerBound, payload.lowerBound + 5, payload.upperBound - 1] {
            #expect(
                AttributedBody.text(from: full.prefix(end)) == nil,
                "truncated to \(end) bytes should be nil")
        }
        // Cutting trailing attribute-dictionary bytes leaves the string intact.
        #expect(AttributedBody.text(from: full.prefix(full.count - 1)) == "Hello, truncation!")
        // Cutting inside a 0x81-form payload shortens the available bytes.
        let long = Self.typedstream(String(repeating: "x", count: 300), form: .u16)
        let longPayload = try! #require(Self.payloadRange(in: long))
        #expect(AttributedBody.text(from: long.prefix(longPayload.upperBound - 10)) == nil)
        #expect(AttributedBody.text(from: long) == String(repeating: "x", count: 300))
    }

    /// Byte range of the string payload inside a fixture built by `typedstream`.
    static func payloadRange(in data: Data) -> Range<Int>? {
        let bytes = [UInt8](data)
        let needle = Array("NSString".utf8)
        guard needle.count < bytes.count else { return nil }
        for i in 0...(bytes.count - needle.count) {
            guard bytes[i..<(i + needle.count)].elementsEqual(needle) else { continue }
            for j in (i + needle.count)..<bytes.count where bytes[j] == 0x2B {
                let prefixIndex = j + 1
                guard prefixIndex < bytes.count else { return nil }
                let prefix = bytes[prefixIndex]
                let length: Int
                let start: Int
                if prefix < 0x80 {
                    length = Int(prefix)
                    start = prefixIndex + 1
                } else if prefix == 0x81 {
                    guard prefixIndex + 2 < bytes.count else { return nil }
                    length = Int(bytes[prefixIndex + 1]) | (Int(bytes[prefixIndex + 2]) << 8)
                    start = prefixIndex + 3
                } else if prefix == 0x82 {
                    guard prefixIndex + 4 < bytes.count else { return nil }
                    length = Int(bytes[prefixIndex + 1])
                        | (Int(bytes[prefixIndex + 2]) << 8)
                        | (Int(bytes[prefixIndex + 3]) << 16)
                        | (Int(bytes[prefixIndex + 4]) << 24)
                    start = prefixIndex + 5
                } else {
                    return nil
                }
                guard start + length <= bytes.count else { return nil }
                return start..<(start + length)
            }
            return nil
        }
        return nil
    }

    @Test func invalidUTF8ReturnsNil() {
        var data = Self.typedstream("ok")
        let range = try! #require(Self.payloadRange(in: data))
        #expect(range.count == 2)
        data.replaceSubrange(range, with: [0xFF, 0xFF])
        #expect(AttributedBody.text(from: data) == nil)
    }

    @Test func strayPlusBeforePreludeStillDecodes() {
        var data = Self.typedstream("Hello stray")
        let bytes = [UInt8](data)
        let needle = Array("NSString".utf8)
        var classEnd: Int?
        for i in 0...(bytes.count - needle.count) {
            if bytes[i..<(i + needle.count)].elementsEqual(needle) {
                classEnd = i + needle.count
                break
            }
        }
        let at = try! #require(classEnd)
        // A stray 0x2B (value 43) in object-table bytes before the real
        // 0x84 0x01 0x2B prelude must not hijack the parse.
        data.insert(0x2B, at: at)
        #expect(AttributedBody.text(from: data) == "Hello stray")
    }

    @Test func bplistBlobReturnsNil() {
        // Keyed-archive blobs contain "NSString" but are not typedstream.
        var blob = Data("bplist00".utf8)
        blob.append(Self.typedstream("Hello"))
        #expect(AttributedBody.text(from: blob) == nil)
    }

    @Test func missingStreamtypedHeaderReturnsNil() {
        var data = Self.typedstream("Hello")
        let bytes = [UInt8](data)
        let needle = Array("streamtyped".utf8)
        var headerStart: Int?
        for i in 0...(bytes.count - needle.count) {
            if bytes[i..<(i + needle.count)].elementsEqual(needle) {
                headerStart = i
                break
            }
        }
        let at = try! #require(headerStart)
        data.replaceSubrange(at..<(at + needle.count), with: repeatElement(UInt8(ascii: "x"), count: needle.count))
        #expect(AttributedBody.text(from: data) == nil)
    }

    @Test func garbageLengthPrefixReturnsNil() {
        var data = Self.typedstream("Hello")
        // Find the '+' marker after NSString and poison the length byte (>= 0x83).
        let bytes = [UInt8](data)
        let needle = Array("NSString".utf8)
        var marker: Int?
        outer: for i in 0..<(bytes.count - needle.count) {
            if bytes[i..<(i + needle.count)].elementsEqual(needle) {
                for j in (i + needle.count)..<bytes.count where bytes[j] == 0x2B {
                    marker = j
                    break outer
                }
            }
        }
        let at = try! #require(marker)
        data[at + 1] = 0x83
        #expect(AttributedBody.text(from: data) == nil)
    }
}
