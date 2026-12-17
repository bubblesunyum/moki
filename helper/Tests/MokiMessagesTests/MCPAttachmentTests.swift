import Foundation
import SQLite3
import XCTest
import CoreGraphics
import ImageIO
import PDFKit
import CoreText
import UniformTypeIdentifiers
import MokiMessages
import MokiMessagesMCP
@testable import MokiMessages
@testable import MokiMessagesMCP

// `view_attachment` on fixture files under the chat fixture's own
// Attachments root: images (JPEG caps, no GPS), PDFs, plain text,
// unsupported types, unavailable files, and the 200 MB refusal. Also
// the dispatch rules around declared types: what is never fetched,
// RTF, text decoding fallbacks, and PDF magic vs declared type.

/// Counts stub fetch calls, so a test can prove the body was (or was
/// not) fetched.
final class FetchCounter { var calls = 0 }

final class MCPAttachmentTests: XCTestCase {
    private var chat: Fixtures.ChatFixture!
    private var addressBook: Fixtures.AddressBookFixture!
    private var handler: AgentHandler!
    private var server: MCPServer!

    override func setUpWithError() throws {
        chat = try Fixtures.makeChatDB()
        addressBook = try Fixtures.makeAddressBook()
        handler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [addressBook.root], version: "test-9")
        let handler = self.handler!
        server = MCPServer(fetch: { handler.handle($0) })
        addTeardownBlock { [chat, addressBook] in
            if let chat { try? FileManager.default.removeItem(at: chat.dir) }
            if let addressBook { try? FileManager.default.removeItem(at: addressBook.dir) }
        }
    }

    // MARK: - Helpers

    private var rootURL: URL {
        chat.dir.appendingPathComponent("Attachments", isDirectory: true)
    }

    private func makeRootFile(_ relative: String, contents: Data) throws -> URL {
        let url = rootURL.appendingPathComponent(relative)
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try contents.write(to: url)
        return url
    }

    private func addAttachment(
        id: Int64, filename: String?, mimeType: String? = nil, uti: String? = nil,
        transferName: String? = nil
    ) throws {
        let writer = try Fixtures.openWritable(at: chat.dbURL)
        defer { sqlite3_close(writer) }
        let text = { (value: String?) in value.map(SQLite.Value.text) ?? .null }
        try Fixtures.run(writer, """
            INSERT INTO attachment (ROWID, filename, uti, mime_type, transfer_name, total_bytes)
            VALUES (?, ?, ?, ?, ?, ?)
            """, [.integer(id), text(filename), text(uti), text(mimeType),
                  text(transferName), .null])
        try Fixtures.run(writer, """
            INSERT INTO message_attachment_join (message_id, attachment_id) VALUES (?, ?)
            """, [.integer(1), .integer(id)])
    }

    private func view(_ id: Int64) throws -> [String: Any] {
        try callView(server, id)
    }

    private func callView(_ server: MCPServer, _ id: Int64) throws -> [String: Any] {
        let response = mcpParsed(server.handle(line: Data(mcpJSONLine([
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": ["name": "view_attachment", "arguments": ["id": id]],
        ]).utf8)))
        return try XCTUnwrap(response?["result"] as? [String: Any])
    }

    private func searchText(_ arguments: [String: Any]) throws -> String {
        let response = mcpParsed(server.handle(line: Data(mcpJSONLine([
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": ["name": "search_messages", "arguments": arguments],
        ]).utf8)))
        let result = try XCTUnwrap(response?["result"] as? [String: Any])
        return mcpToolText(result)
    }

    /// A stub server whose attachment chunks come from `respond`
    /// (call number, offset, length), counted in `counter`.
    private func stubViewServer(
        counter: FetchCounter,
        respond: @escaping (_ call: Int, _ offset: Int64, _ length: Int) -> AttachmentChunk
    ) -> MCPServer {
        MCPServer(fetch: { request in
            guard case .attachment(_, let offset, let length) = request else {
                return .failure(AgentFailure(code: .internal, message: "unexpected"))
            }
            counter.calls += 1
            return .attachment(respond(counter.calls, offset, length))
        })
    }

    private func stubChunk(
        _ info: AttachmentInfo, data: Data, offset: Int64, length: Int
    ) -> AttachmentChunk {
        let start = min(data.count, max(0, Int(offset)))
        let end = min(data.count, start + length)
        return AttachmentChunk(info: info, offset: offset, data: Data(data[start..<end]))
    }

    private func contentBlocks(_ result: [String: Any]) throws -> [[String: Any]] {
        try XCTUnwrap(result["content"] as? [[String: Any]])
    }

    /// A noisy PNG of the given size, optionally carrying GPS metadata
    /// ImageIO will happily copy if the converter let it.
    private func noisyPNGData(width: Int, height: Int, withGPS: Bool) throws -> Data {
        let bytesPerPixel = 4
        var pixels = [UInt8](repeating: 0, count: width * height * bytesPerPixel)
        var state: UInt32 = 0x1234_5678
        for i in pixels.indices {
            state = state &* 1_664_525 &+ 1_013_904_223
            pixels[i] = UInt8((state >> 24) & 0xFF)
        }
        // Opaque alpha, or the noise quantises differently than intended.
        for i in stride(from: 3, to: pixels.count, by: bytesPerPixel) { pixels[i] = 0xFF }
        let space = CGColorSpaceCreateDeviceRGB()
        let context = CGContext(
            data: &pixels, width: width, height: height, bitsPerComponent: 8,
            bytesPerRow: width * bytesPerPixel, space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        let image = context.makeImage()!
        let out = NSMutableData()
        let destination = CGImageDestinationCreateWithData(
            out as CFMutableData, UTType.png.identifier as CFString, 1, nil)!
        var properties: CFDictionary?
        if withGPS {
            properties = [
                kCGImagePropertyGPSDictionary: [
                    kCGImagePropertyGPSLatitude: 37.5,
                    kCGImagePropertyGPSLongitude: 122.25,
                    kCGImagePropertyGPSLatitudeRef: "N",
                    kCGImagePropertyGPSLongitudeRef: "W",
                ],
            ] as CFDictionary
        }
        CGImageDestinationAddImage(destination, image, properties)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return out as Data
    }

    /// A PDF drawn into a Quartz PDF context (CoreText, so the text is
    /// real text operators PDFKit can extract back), one page per
    /// string; an empty string makes a blank page.
    private func pdfData(pages: [String]) throws -> Data {
        let out = NSMutableData()
        let consumer = try XCTUnwrap(CGDataConsumer(data: out as CFMutableData))
        var mediaBox = CGRect(x: 0, y: 0, width: 612, height: 792)
        let context = try XCTUnwrap(CGContext(consumer: consumer, mediaBox: &mediaBox, nil))
        for text in pages {
            context.beginPDFPage(nil)
            if !text.isEmpty {
                let attributed = NSAttributedString(string: text, attributes: [
                    .font: CTFontCreateWithName("Helvetica" as CFString, 24, nil),
                    .foregroundColor: NSColor.black,
                ])
                let line = CTLineCreateWithAttributedString(attributed)
                context.textPosition = CGPoint(x: 72, y: 700)
                CTLineDraw(line, context)
            }
            context.endPDFPage()
        }
        context.closePDF()
        return out as Data
    }

    private func pdfData(text: String?) throws -> Data {
        try pdfData(pages: [text ?? ""])
    }

    // MARK: - Images

    func testImageIsCappedJPEGWithoutGPS() throws {
        let png = try noisyPNGData(width: 2000, height: 1500, withGPS: true)
        let url = try makeRootFile("aa/noisy.png", contents: png)
        try addAttachment(
            id: 10, filename: url.path, mimeType: "image/png", uti: "public.png")

        let result = try view(10)
        XCTAssertNil(result["isError"])
        let blocks = try contentBlocks(result)
        XCTAssertEqual(blocks.count, 1)
        let block = try XCTUnwrap(blocks.first)
        XCTAssertEqual(block["type"] as? String, "image")
        XCTAssertEqual(block["mimeType"] as? String, "image/jpeg")
        let jpeg = try XCTUnwrap(
            Data(base64Encoded: try XCTUnwrap(block["data"] as? String)))
        XCTAssertLessThanOrEqual(jpeg.count, 700 * 1024, "byte cap: \(jpeg.count) bytes")
        XCTAssertEqual([UInt8](jpeg.prefix(2)), [0xFF, 0xD8], "JPEG magic")

        let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let width = try XCTUnwrap(properties?[kCGImagePropertyPixelWidth] as? Int)
        let height = try XCTUnwrap(properties?[kCGImagePropertyPixelHeight] as? Int)
        XCTAssertLessThanOrEqual(max(width, height), 1568, "pixel cap: \(width)x\(height)")
        XCTAssertNil(
            properties?[kCGImagePropertyGPSDictionary],
            "GPS (and all other metadata) must be dropped")
    }

    func testTinyImageIsStillShown() throws {
        XCTAssertNotNil(jpegDataForDisplay(try noisyPNGData(width: 64, height: 48, withGPS: false)))
    }

    func testSmallImageStaysAtItsSize() throws {
        let png = try noisyPNGData(width: 320, height: 200, withGPS: false)
        let url = try makeRootFile("aa/small.png", contents: png)
        try addAttachment(
            id: 11, filename: url.path, mimeType: "image/png", uti: "public.png")
        let blocks = try contentBlocks(try view(11))
        let jpeg = try XCTUnwrap(
            Data(base64Encoded: try XCTUnwrap(blocks.first?["data"] as? String)))
        let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        XCTAssertEqual(properties?[kCGImagePropertyPixelWidth] as? Int, 320)
        XCTAssertEqual(properties?[kCGImagePropertyPixelHeight] as? Int, 200)
    }

    // MARK: - PDF and text

    func testPDFTextIsExtracted() throws {
        let url = try makeRootFile("aa/note.pdf", contents: try pdfData(text: "Hello PDF fixture"))
        try addAttachment(
            id: 12, filename: url.path, mimeType: "application/pdf", uti: "com.adobe.pdf")
        let result = try view(12)
        XCTAssertTrue(mcpToolText(result).contains("Hello PDF fixture"), mcpToolText(result))
    }

    func testPDFWithoutTextSaysSo() throws {
        let url = try makeRootFile("aa/blank.pdf", contents: try pdfData(text: nil))
        try addAttachment(
            id: 13, filename: url.path, mimeType: "application/pdf", uti: "com.adobe.pdf")
        let text = mcpToolText(try view(13))
        XCTAssertTrue(text.contains("no extractable text"), text)
    }

    func testPlainTextAttachment() throws {
        let url = try makeRootFile(
            "aa/readme.txt", contents: Data("plain text body".utf8))
        try addAttachment(
            id: 14, filename: url.path, mimeType: "text/plain", uti: "public.text")
        XCTAssertEqual(mcpToolText(try view(14)), "plain text body")
    }

    // MARK: - Refusals and unsupported

    func testUnsupportedTypeIsDescribedNotShown() throws {
        let bytes = Data([0x50, 0x4B, 0x03, 0x04, 0x00, 0xFF, 0x10, 0x80])
        let url = try makeRootFile("aa/archive.bin", contents: bytes)
        try addAttachment(
            id: 15, filename: url.path, mimeType: "application/octet-stream",
            transferName: "archive.bin")
        let result = try view(15)
        XCTAssertNil(result["isError"], "describing a type is not a failure")
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("archive.bin"), text)
        XCTAssertTrue(text.contains("application/octet-stream"), text)
        XCTAssertTrue(text.contains("8 B"), text)
        XCTAssertTrue(text.contains("can't be shown here"), text)
        XCTAssertFalse(text.contains(chat.dir.path), "no path is ever named: \(text)")
    }

    func testUnavailableAttachmentIsIsErrorWithoutPath() throws {
        try addAttachment(
            id: 16, filename: rootURL.appendingPathComponent("aa/missing.jpg").path,
            mimeType: "image/jpeg", uti: "public.jpeg", transferName: "missing.jpg")
        let result = try view(16)
        XCTAssertEqual(result["isError"] as? Bool, true)
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("not available on this Mac"), text)
        XCTAssertFalse(text.contains(chat.dir.path), text)
        XCTAssertFalse(text.contains("missing.jpg"), "no file name leaked: \(text)")
    }

    func testUnknownAttachmentIdIsIsError() throws {
        let result = try view(999_999)
        XCTAssertEqual(result["isError"] as? Bool, true)
        XCTAssertTrue(mcpToolText(result).contains("not found"), mcpToolText(result))
    }

    func testOversizeAttachmentRefusedBeforeFetchingBody() throws {
        final class Counter { var attachmentCalls = 0 }
        let counter = Counter()
        let huge = AttachmentInfo(
            id: 99, name: "huge.jpg", mimeType: "image/jpeg", uti: "public.jpeg",
            byteCount: 201 * 1024 * 1024, isAvailable: true)
        let stub = MCPServer(fetch: { request in
            guard case .attachment(_, let offset, let length) = request else {
                return .failure(AgentFailure(code: .internal, message: "unexpected"))
            }
            counter.attachmentCalls += 1
            return .attachment(AttachmentChunk(
                info: huge, offset: offset, data: Data(repeating: 0, count: length)))
        })
        let response = mcpParsed(stub.handle(line: Data(mcpJSONLine([
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": ["name": "view_attachment", "arguments": ["id": 99]],
        ]).utf8)))
        let result = try XCTUnwrap(response?["result"] as? [String: Any])
        XCTAssertEqual(result["isError"] as? Bool, true)
        XCTAssertTrue(mcpToolText(result).contains("too large"), mcpToolText(result))
        XCTAssertEqual(
            counter.attachmentCalls, 1,
            "refused from the probe's metadata, before the body is fetched")
    }

    // MARK: - Declared-type gating (the body is not fetched to describe it)

    func testUnshowableDeclaredTypesSkipTheBodyFetch() throws {
        let cases: [(name: String, mime: String, uti: String)] = [
            ("clip.mp4", "video/mp4", "public.movie"),
            ("archive.zip", "application/zip", "public.zip-archive"),
        ]
        for declared in cases {
            let counter = FetchCounter()
            let info = AttachmentInfo(
                id: 40, name: declared.name, mimeType: declared.mime, uti: declared.uti,
                byteCount: 12_345, isAvailable: true)
            let stub = stubViewServer(counter: counter) { _, offset, length in
                self.stubChunk(info, data: Data(repeating: 0xAB, count: 12_345),
                          offset: offset, length: length)
            }
            let result = try callView(stub, 40)
            XCTAssertNil(result["isError"], declared.name)
            XCTAssertEqual(
                counter.calls, 1,
                "\(declared.name): probe only — the body is never fetched")
            let text = mcpToolText(result)
            XCTAssertTrue(text.contains(declared.name), text)
            XCTAssertTrue(text.contains(declared.mime), text)
            XCTAssertTrue(text.contains("can't be shown here"), text)
        }
    }

    func testFileGrowingPastCapInsideLoopIsRefused() throws {
        let counter = FetchCounter()
        let small = AttachmentInfo(
            id: 41, name: "growing.txt", mimeType: "text/plain", uti: "public.text",
            byteCount: 100, isAvailable: true)
        let huge = AttachmentInfo(
            id: 41, name: "growing.txt", mimeType: "text/plain", uti: "public.text",
            byteCount: 201 * 1024 * 1024, isAvailable: true)
        let stub = stubViewServer(counter: counter) { call, offset, length in
            // The probe (call 1) still sees the small file; every chunk
            // after it reports the grown size.
            self.stubChunk(call == 1 ? small : huge,
                      data: Data(repeating: 0x61, count: 1024),
                      offset: offset, length: length)
        }
        let result = try callView(stub, 41)
        XCTAssertEqual(result["isError"] as? Bool, true)
        XCTAssertTrue(mcpToolText(result).contains("too large"), mcpToolText(result))
        XCTAssertEqual(counter.calls, 2, "refused on the first body chunk, not at the end")
    }

    func testRTFIsDescribedNotDumpedAndNotFetched() throws {
        let counter = FetchCounter()
        let info = AttachmentInfo(
            id: 42, name: "note.rtf", mimeType: "text/rtf", uti: "public.rtf",
            byteCount: 25, isAvailable: true)
        let stub = stubViewServer(counter: counter) { _, offset, length in
            self.stubChunk(info, data: Data("{\\rtf1\\ansi hello}".utf8),
                      offset: offset, length: length)
        }
        let result = try callView(stub, 42)
        XCTAssertNil(result["isError"])
        XCTAssertEqual(counter.calls, 1, "RTF body is never fetched")
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("can't be shown here"), text)
        XCTAssertFalse(text.contains("\\rtf1"), "markup is not shown as text: \(text)")
    }

    // MARK: - transfer_name paths never surface

    func testTransferNamePathNeverSurfacesInSearchOrView() throws {
        let textURL = try makeRootFile(
            "aa/leaf.txt", contents: Data("leaf body".utf8))
        try addAttachment(
            id: 43, filename: textURL.path, mimeType: "text/plain", uti: "public.text",
            transferName: "/Users/tester/secret/leaf.txt")
        let binURL = try makeRootFile(
            "aa/archive2.bin", contents: Data([0x50, 0x4B, 0x00, 0xFF]))
        try addAttachment(
            id: 44, filename: binURL.path, mimeType: "application/octet-stream",
            transferName: "..\\..\\hidden\\archive2.bin")

        let search = try searchText(["keyword": "lunch"])
        XCTAssertTrue(search.contains("attachment 43: leaf.txt"), search)
        XCTAssertFalse(search.contains("/Users/tester"), search)
        XCTAssertFalse(search.contains("secret"), search)

        let viewText = mcpToolText(try view(44))
        XCTAssertTrue(viewText.contains("archive2.bin"), viewText)
        XCTAssertFalse(viewText.contains("hidden"), viewText)
        XCTAssertFalse(viewText.contains("\\"), viewText)
    }

    // MARK: - PDF rules

    func testPDFExtractionStopsOnceAccumulatedTextPassesTheLimit() throws {
        let data = try pdfData(pages: [
            String(repeating: "a", count: 30),
            String(repeating: "b", count: 30),
            "AFTERLIMITMARKER",
        ])
        let stopped = try XCTUnwrap(pdfText(data, stopAfterCharacters: 40))
        XCTAssertTrue(stopped.contains("aaa"), stopped)
        XCTAssertTrue(stopped.contains("bbb"), stopped)
        XCTAssertFalse(
            stopped.contains("AFTERLIMITMARKER"),
            "pages past the limit are never walked: \(stopped)")
        let whole = try XCTUnwrap(pdfText(data, stopAfterCharacters: 10_000))
        XCTAssertTrue(whole.contains("AFTERLIMITMARKER"), whole)
    }

    func testDeclaredNonPDFWinsOverPDFMagic() throws {
        let url = try makeRootFile(
            "aa/fake.png", contents: try pdfData(text: "Hello PDF fixture"))
        try addAttachment(
            id: 45, filename: url.path, mimeType: "image/png", uti: "public.png")
        let result = try view(45)
        let text = mcpToolText(result)
        XCTAssertTrue(text.contains("can't be shown here"), text)
        XCTAssertFalse(
            text.contains("Hello PDF fixture"),
            "declared image/png wins over the %PDF- magic: \(text)")
    }

    func testDeclaredPDFThatCannotOpenFallsThroughToSniffing() throws {
        let textURL = try makeRootFile(
            "aa/notpdf.pdf", contents: Data("just plain text here".utf8))
        try addAttachment(
            id: 46, filename: textURL.path, mimeType: "application/pdf",
            uti: "com.adobe.pdf")
        XCTAssertEqual(mcpToolText(try view(46)), "just plain text here")

        let pngURL = try makeRootFile(
            "aa/notpdf2.pdf",
            contents: try noisyPNGData(width: 320, height: 200, withGPS: false))
        try addAttachment(
            id: 47, filename: pngURL.path, mimeType: "application/pdf",
            uti: "com.adobe.pdf")
        let blocks = try contentBlocks(try view(47))
        XCTAssertEqual(blocks.first?["type"] as? String, "image",
                       "a declared PDF whose bytes are an image shows the image")
    }

    func testUndeclaredPDFMagicStillReadsAsPDF() throws {
        let url = try makeRootFile(
            "aa/magic.bin", contents: try pdfData(text: "Hello PDF fixture"))
        try addAttachment(id: 48, filename: url.path, mimeType: nil, uti: nil)
        let text = mcpToolText(try view(48))
        XCTAssertTrue(text.contains("Hello PDF fixture"), text)
    }

    // MARK: - Text decoding

    func testWindows1252TextDecodes() throws {
        // "caf\xE9" in Windows-1252: invalid UTF-8, no NULs.
        let url = try makeRootFile(
            "aa/cafe.txt", contents: Data([0x63, 0x61, 0x66, 0xE9]))
        try addAttachment(
            id: 49, filename: url.path, mimeType: "text/plain", uti: "public.text")
        XCTAssertEqual(mcpToolText(try view(49)), "café")
    }

    func testUTF16BOMTextDecodes() throws {
        var bytes = Data([0xFF, 0xFE]) // UTF-16LE BOM
        for unit in "héllo".utf16 {
            bytes.append(UInt8(unit & 0xFF)); bytes.append(UInt8(unit >> 8))
        }
        let url = try makeRootFile("aa/bom.txt", contents: bytes)
        try addAttachment(
            id: 50, filename: url.path, mimeType: "text/plain", uti: "public.text")
        XCTAssertEqual(mcpToolText(try view(50)), "héllo")

        // Big-endian BOM (FE FF) honoured the same way.
        var beBytes = Data([0xFE, 0xFF])
        for unit in "héllo".utf16 {
            beBytes.append(UInt8(unit >> 8)); beBytes.append(UInt8(unit & 0xFF))
        }
        let beURL = try makeRootFile("aa/bombe.txt", contents: beBytes)
        try addAttachment(
            id: 53, filename: beURL.path, mimeType: "text/plain", uti: "public.text")
        XCTAssertEqual(mcpToolText(try view(53)), "héllo")
    }

    func testBinaryTextWithNULsIsDescribedNotDecoded() throws {
        let url = try makeRootFile(
            "aa/bin.txt", contents: Data([0xFF, 0x00, 0x41, 0xFE]))
        try addAttachment(
            id: 51, filename: url.path, mimeType: "text/plain", uti: "public.text")
        let result = try view(51)
        XCTAssertNil(result["isError"])
        XCTAssertTrue(
            mcpToolText(result).contains("can't be shown here"), mcpToolText(result))
    }

    func testUndeclaredWindows1252SniffsAsText() throws {
        let url = try makeRootFile(
            "aa/cafe2.bin", contents: Data([0x63, 0x61, 0x66, 0xE9]))
        try addAttachment(id: 52, filename: url.path, mimeType: nil, uti: nil)
        XCTAssertEqual(mcpToolText(try view(52)), "café")
    }

    // MARK: - Image conversion edges

    func testJPEGHelpersRejectNonImages() {
        XCTAssertNil(jpegDataForDisplay(Data("not an image".utf8)))
        XCTAssertNil(jpegDataIfImage(Data("not an image".utf8)))
        XCTAssertNil(jpegDataForDisplay(Data()))
    }
}
