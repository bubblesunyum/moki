import Foundation
import SQLite3
import XCTest
@testable import MokiMessages

/// KeywordMatcher against Foundation's case- and diacritic-insensitive
/// `range(of:)`. The ASCII fast path agrees everywhere except a handful of
/// ß and ligature oddities (ß ẞ ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ), where Foundation lets the
/// character match its expansion's first letter and any other character
/// ("ß" matches "st"); the fast path matches only the full expansion, the
/// sensible answer. These tests are the guard if Foundation changes: they
/// pin both the agreement and the exact set of exceptions. The
/// attributedBody prefilter only ever skips blobs whose decoded text could
/// not match.
final class KeywordMatchTests: XCTestCase {
    /// Keyword characters where Foundation and the fast path part ways.
    static let expansionOddities: [Character] = ["ß", "ẞ", "\u{FB00}", "\u{FB01}", "\u{FB02}", "\u{FB03}",
                                                  "\u{FB04}", "\u{FB05}", "\u{FB06}"]

    /// Text and keyword pairs across the fast path's edges.
    static let table: [(text: String, keyword: String)] = [
        ("Heading to the trailhead now", "trail"),
        ("Heading to the trailhead now", "TRAILHEAD"),
        ("Heading to the trailhead now", "tRaIl HeAd"),
        ("Heading to the trailhead now", "now!"),
        ("MiXeD CaSe", "mixed case"),
        ("abc", "abcd"),
        ("abc", "c"),
        ("The Café menu", "cafe"),
        ("The Cafe menu", "café"),
        ("The Cafe menu", "CAFÉ"),
        ("The CAFÉ menu", "café"),
        ("cafe\u{301}", "cafe"),
        ("ca\u{301}fe", "cafe"),
        ("naïve résumé", "naive resume"),
        ("Straße", "strasse"),
        ("strasse", "STRASSE"),
        ("strasse", "straße"),
        ("fine", "\u{FB01}ne"),
        ("\u{FB01}ne", "fine"),
        ("ok", "\u{212A}"),
        ("Istanbul", "\u{0130}stanbul"),
        ("see you 😀 soon", "😀"),
        ("see you 😀 soon", "you  soon"),
        ("see you 😀 soon", "SOON"),
        ("thumbs 👍🏻 up", "👍"),
        ("don’t", "dont"),
        ("don’t", "don't"),
        ("don't", "DON'T"),
        ("a\r\nb", "\n"),
        ("a\r\nb", "a\r"),
        ("a\r\nb", "b"),
        ("a\nb", "A\nB"),
        ("a^b`c~d", "B`C"),
        ("1\u{FE0F}\u{20E3}2", "12"),
        ("x1y", "1\u{FE0F}"),
        ("", "a"),
        ("", "é"),
        ("abc", "\u{301}"),
        ("tab\there", "TAB\tHERE"),
        ("Ｆｕｌｌ", "full"),
        ("Ελληνικά", "ελληνικα"),
    ]

    // MARK: - Fast path

    func testMatcherAgreesWithFoundationOnTable() {
        for (text, keyword) in Self.table {
            assertAgreesWithFoundation(text, keyword)
        }
        // The fast path is the one taken for ASCII-foldable keywords.
        XCTAssertNotNil(KeywordMatcher("CAFÉ").foldedASCII)
        XCTAssertNotNil(KeywordMatcher("strasse").foldedASCII)
        XCTAssertNil(KeywordMatcher("😀").foldedASCII)
        XCTAssertNil(KeywordMatcher("a\r").foldedASCII, "Foundation will not split CR LF")
        XCTAssertNil(KeywordMatcher("\u{301}").foldedASCII, "folds to nothing")
    }

    func testMatcherAgreesWithFoundationOnRandomStrings() {
        let alphabet: [String] = [
            "a", "b", "e", "s", "A", "E", "S", " ", "1", "'", "\r", "\n",
            "é", "É", "e\u{301}", "ß", "\u{FB01}", "\u{212A}", "’", "😀", "🏻", "\u{FE0F}", "\u{FFFC}",
        ]
        var random = SplitMix64(seed: 0x6D6F6B69)
        for _ in 0 ..< 4_000 {
            let text = (0 ..< random.next(below: 12)).map { _ in alphabet[random.next(below: alphabet.count)] }.joined()
            let keyword = (0 ..< 1 + random.next(below: 3)).map { _ in alphabet[random.next(below: alphabet.count)] }.joined()
            assertAgreesWithFoundation(text, keyword)
        }
    }

    /// Foundation lets each oddity match its expansion's first letter and
    /// any other character; the fast path wants the whole expansion. No
    /// other keyword character that folds to ASCII disagrees.
    func testFastPathPartsWithFoundationOnlyOnExpansionOddities() {
        for character in Self.expansionOddities {
            let keyword = String(character)
            let expansion = keyword.folding(options: KeywordMatcher.options, locale: nil).lowercased()
            let nearMiss = String(expansion.dropLast()) + "x"
            XCTAssertTrue(KeywordMatcher.foundationMatches(nearMiss, keyword), "\(keyword) / \(nearMiss)")
            XCTAssertFalse(KeywordMatcher(keyword).matches(nearMiss), "\(keyword) / \(nearMiss)")
            XCTAssertTrue(KeywordMatcher(keyword).matches("a" + expansion.uppercased() + "b"), keyword)
            XCTAssertTrue(KeywordMatcher.foundationMatches("a" + expansion + "b", keyword), keyword)
        }
        XCTAssertTrue(KeywordMatcher.foundationMatches("st", "ß"))
        XCTAssertFalse(KeywordMatcher("ß").matches("st"))

        var parted: [Character] = []
        for value in UInt32(0x80) ... 0x2FFFF {
            guard let scalar = Unicode.Scalar(value) else { continue }
            let keyword = String(Character(scalar))
            guard let needle = KeywordMatcher(keyword).foldedASCII else { continue }
            let expansion = String(decoding: needle, as: UTF8.self)
            var texts = ["a" + expansion + "b", String(expansion.dropLast())]
            for index in expansion.indices {
                for replacement in ["x", " ", "1"] {
                    texts.append(expansion.replacingCharacters(in: index ... index, with: replacement))
                }
            }
            if texts.contains(where: { KeywordMatcher(keyword).matches($0) != KeywordMatcher.foundationMatches($0, keyword) }) {
                parted.append(Character(scalar))
            }
        }
        XCTAssertEqual(parted, Self.expansionOddities)
    }

    /// The prefilter's proof needs ASCII to fold to its own lowercase.
    func testASCIIFoldsToItsLowercase() {
        for value in UInt8(1) ..< 0x80 {
            let character = String(UnicodeScalar(value))
            XCTAssertEqual(character.folding(options: KeywordMatcher.options, locale: nil), character.lowercased())
            XCTAssertEqual(KeywordMatcher.lowercased(value), Array(character.lowercased().utf8)[0])
        }
    }

    /// Every inert scalar folds to something non-empty with no ASCII in
    /// it, and Foundation does not skip it between two letters.
    func testInertRangesNeverFoldToOrVanishBesideASCII() {
        var checked = 0
        for range in KeywordMatcher.inertRanges {
            for value in range {
                guard let scalar = Unicode.Scalar(value) else { continue }
                let character = String(Character(scalar))
                let folded = character.folding(options: KeywordMatcher.options, locale: nil)
                XCTAssertFalse(folded.isEmpty, String(value, radix: 16))
                XCTAssertFalse(folded.unicodeScalars.contains { $0.isASCII }, String(value, radix: 16))
                XCTAssertFalse(KeywordMatcher.foundationMatches("x\(character)y", "xy"), String(value, radix: 16))
                checked += 1
            }
        }
        XCTAssertEqual(checked, KeywordMatcher.inertRanges.map(\.count).reduce(0, +))
        for value: UInt32 in [0xFFFC, 0xFE0F, 0x1F3FB, 0x0301, 0x00E9, 0x212A, 0x200C, 0x05B0] {
            XCTAssertFalse(KeywordMatcher.isInert(value), String(value, radix: 16))
        }
    }

    // MARK: - Decode prefilter

    func testPrefilterSkipsOnlyBlobsThatCannotMatch() {
        let blob = { (text: String) in Fixtures.attributedBodyBlob(for: text) }
        // The typedstream framing alone never forces a decode.
        XCTAssertFalse(KeywordMatcher("duet").mayMatch(attributedBody: blob("plain ascii text")))
        XCTAssertTrue(KeywordMatcher("ASCII").mayMatch(attributedBody: blob("plain ascii text")))
        XCTAssertFalse(KeywordMatcher("duet").mayMatch(attributedBody: blob("see you 😀 soon — don’t…")))
        XCTAssertTrue(KeywordMatcher("Don’t").mayMatch(attributedBody: blob("don’t")), "non-ASCII keyword")
        // A plain byte scan would skip these; each decodes to a match.
        for (text, keyword) in [
            ("The Café menu", "cafe"), ("ca\u{301}fe", "cafe"), ("Straße", "strasse"),
            ("\u{FB01}ne", "fine"), ("ab\u{FFFC}cd", "bc"), ("1\u{FE0F}\u{20E3}2", "12"), ("a🏻b", "ab"),
        ] {
            let body = blob(text)
            let decoded = AttributedBody.text(from: body) ?? ""
            XCTAssertTrue(KeywordMatcher.foundationMatches(decoded, keyword), "\(text) / \(keyword)")
            XCTAssertTrue(KeywordMatcher(keyword).mayMatch(attributedBody: body), "\(text) / \(keyword)")
        }
    }

    /// Whenever the decoded text matches, the prefilter lets the blob through.
    func testPrefilterIsASupersetOnRandomBlobs() {
        let alphabet: [String] = [
            "a", "b", "e", "s", "A", "E", " ", "1", "'", "é", "e\u{301}", "ß", "\u{FB01}", "’", "—",
            "😀", "🏻", "\u{FE0F}", "\u{FFFC}", "\u{212A}",
        ]
        let keywords = ["a", "ab", "be", "es", "ss", "fi", "k", "1", "e", "abe", "b'", "ea"]
        var random = SplitMix64(seed: 0x626C6F62)
        var skipped = 0
        for _ in 0 ..< 3_000 {
            let text = (0 ..< random.next(below: 14)).map { _ in alphabet[random.next(below: alphabet.count)] }.joined()
            let body = Fixtures.attributedBodyBlob(for: text)
            let decoded = AttributedBody.text(from: body) ?? ""
            for keyword in keywords {
                let matcher = KeywordMatcher(keyword)
                if !matcher.mayMatch(attributedBody: body) {
                    skipped += 1
                    XCTAssertFalse(matcher.matches(decoded), "\(text.debugDescription) / \(keyword)")
                }
            }
        }
        XCTAssertGreaterThan(skipped, 1_000, "the prefilter does skip")
    }

    // MARK: - Search

    /// attributedBody-only rows: a keyword search decodes only the blobs
    /// the prefilter lets through and finds exactly what full decoding finds.
    func testSearchDecodesOnlyCandidatesAndFindsTheSame() throws {
        let chat = try Fixtures.makeChatDB()
        defer { try? FileManager.default.removeItem(at: chat.dir) }
        let texts = (0 ..< 200).map { i -> String in
            switch i % 5 {
            case 0: return "Duet practice at \(i)"
            case 1: return "see you 😀 at \(i)"
            case 2: return "Café du\u{301}et \(i)"
            case 3: return "don’t forget \(i)"
            default: return "ab\u{FFFC}cd \(i)"
            }
        }
        let writer = try Fixtures.openWritable(at: chat.dbURL)
        try Fixtures.exec(writer, "BEGIN")
        for (offset, text) in texts.enumerated() {
            let id = Int64(100 + offset)
            let date = Fixtures.appleNS(offset: 1_000 + Double(offset))
            try Fixtures.run(writer, """
                INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date, is_from_me, service,
                                     associated_message_type, cache_has_attachments)
                VALUES (?, ?, NULL, ?, 1, ?, 0, 'iMessage', 0, 0)
                """, [.integer(id), .text("b\(id)"), .blob(Fixtures.attributedBodyBlob(for: text)), .integer(date)])
            try Fixtures.run(writer, "INSERT INTO chat_message_join VALUES (1, ?, ?)", [.integer(id), .integer(date)])
        }
        try Fixtures.exec(writer, "COMMIT")
        _ = sqlite3_close(writer)

        let db = try ChatDatabase(url: chat.dbURL)
        let everything = try db.search(MessageQuery(limit: 1_000))
        // The 😀 and don’t rows (80) are inert and skip unless they hold the
        // keyword; so do the plain "Duet practice" rows (40). The accented,
        // U+FFFC and fixture Café rows always decode. Non-ASCII never skips.
        let expectedSkips = ["DUET": 80, "bc": 120, "dont": 120, "zebra": 120, "cafe": 120, "😀": 0]
        for (keyword, expectedSkipped) in expectedSkips {
            let profiler = SearchProfiler()
            let found = try db.search(MessageQuery(keyword: keyword, limit: 1_000), profiler: profiler)
            let expected = everything.filter { KeywordMatcher.foundationMatches($0.text, keyword) }.map(\.id)
            XCTAssertEqual(found.map(\.id), expected, keyword)
            let skipped = profiler.counters["decode.skipped"] ?? 0
            XCTAssertEqual(profiler.phases.first { $0.name == "decode.prefilter" }?.count, 201, keyword)
            XCTAssertEqual(skipped, expectedSkipped, keyword)
            XCTAssertEqual(profiler.rowsDecoded, 201 - expectedSkipped, keyword)
        }
        // "du\u{301}et" decodes and matches "duet": 40 + 40 rows.
        XCTAssertEqual(try db.search(MessageQuery(keyword: "duet", limit: 1_000)).count, 80)
    }
}

extension KeywordMatchTests {
    /// The matcher equals Foundation, except that a keyword holding an
    /// expansion oddity matches ASCII text only on its full expansion.
    func assertAgreesWithFoundation(_ text: String, _ keyword: String, file: StaticString = #filePath, line: UInt = #line) {
        let matcher = KeywordMatcher(keyword)
        let expected: Bool
        if keyword.contains(where: Self.expansionOddities.contains), text.allSatisfy(\.isASCII),
           let needle = matcher.foldedASCII
        {
            expected = text.lowercased().contains(String(decoding: needle, as: UTF8.self))
        } else {
            expected = KeywordMatcher.foundationMatches(text, keyword)
        }
        XCTAssertEqual(matcher.matches(text), expected, "\(text.debugDescription) / \(keyword.debugDescription)",
                       file: file, line: line)
    }
}

/// Deterministic generator for the property tests.
struct SplitMix64 {
    private var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next(below bound: Int) -> Int {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE5_E9B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return Int((z ^ (z >> 31)) % UInt64(bound))
    }
}
