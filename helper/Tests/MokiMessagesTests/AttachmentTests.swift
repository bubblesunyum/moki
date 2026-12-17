import Foundation
import SQLite3
import XCTest
@testable import MokiMessages

// Attachments end to end on throwaway fixtures: metadata on the records,
// the attachmentsOnly filter in every search arm, chunked serving through
// the handler, and every path-escape refusal the store promises. Files
// live only under the fixture's own Attachments root (plus the outside
// files the escape tests plant next to it); nothing touches real Messages.
final class AttachmentTests: XCTestCase {
    private var chat: Fixtures.ChatFixture!
    private var addressBook: Fixtures.AddressBookFixture!
    private var contacts: ContactBook!
    private var db: ChatDatabase!
    private var handler: AgentHandler!

    override func setUpWithError() throws {
        chat = try Fixtures.makeChatDB()
        addressBook = try Fixtures.makeAddressBook()
        contacts = try ContactBook.load(roots: [addressBook.root])
        db = try ChatDatabase(url: chat.dbURL, contacts: contacts)
        handler = AgentHandler(
            chatDatabaseURL: chat.dbURL, contactRoots: [addressBook.root], version: "test-9")
        addTeardownBlock { [chat, addressBook] in
            if let chat { try? FileManager.default.removeItem(at: chat.dir) }
            if let addressBook { try? FileManager.default.removeItem(at: addressBook.dir) }
        }
    }

    // MARK: - Helpers

    private var rootURL: URL {
        chat.dir.appendingPathComponent("Attachments", isDirectory: true)
    }

    /// Creates `relative` under the Attachments root with `contents`.
    private func makeRootFile(_ relative: String, contents: Data) throws -> URL {
        let url = rootURL.appendingPathComponent(relative)
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try contents.write(to: url)
        return url
    }

    private func mutate(_ body: (OpaquePointer) throws -> Void) throws {
        let writer = try Fixtures.openWritable(at: chat.dbURL)
        defer { _ = sqlite3_close(writer) }
        try body(writer)
    }

    /// Inserts an attachment row (joined to `messageID` unless nil).
    private func addAttachment(
        id: Int64, messageID: Int64? = 1, filename: String?,
        transferName: String? = nil, mimeType: String? = nil, uti: String? = nil,
        totalBytes: Int64? = nil
    ) throws {
        let text = { (value: String?) in value.map(SQLite.Value.text) ?? .null }
        try mutate { writer in
            try Fixtures.run(writer, """
                INSERT INTO attachment (ROWID, filename, uti, mime_type, transfer_name, total_bytes)
                VALUES (?, ?, ?, ?, ?, ?)
                """, [.integer(id), text(filename), text(uti), text(mimeType),
                      text(transferName), totalBytes.map(SQLite.Value.integer) ?? .null])
            if let messageID {
                try Fixtures.run(writer, """
                    INSERT INTO message_attachment_join (message_id, attachment_id) VALUES (?, ?)
                    """, [.integer(messageID), .integer(id)])
            }
        }
    }

    private func chunk(id: Int64, offset: Int64 = 0, length: Int = 1024) -> AttachmentChunk? {
        guard case .attachment(let chunk) = handler.handle(
            .attachment(id: id, offset: offset, length: length))
        else { return nil }
        return chunk
    }

    private func failure(id: Int64, offset: Int64 = 0, length: Int = 1024) -> AgentFailure? {
        guard case .failure(let failure) = handler.handle(
            .attachment(id: id, offset: offset, length: length))
        else { return nil }
        return failure
    }

    /// The refusal is the expected fixed string, holding no path or name.
    private func assertRefused(
        _ failure: AgentFailure?, code: AgentFailure.Code, message: String,
        forbidden: [String] = [], file: StaticString = #filePath, line: UInt = #line
    ) {
        guard let failure else {
            return XCTFail("expected a \(code.rawValue) failure", file: file, line: line)
        }
        XCTAssertEqual(failure.code, code, file: file, line: line)
        XCTAssertEqual(failure.message, message, file: file, line: line)
        for needle in forbidden where !needle.isEmpty {
            XCTAssertFalse(
                failure.message.contains(needle),
                "failure message leaks \"\(needle)\": \(failure.message)",
                file: file, line: line)
        }
    }

    private func record(_ id: Int64, in records: [MessageRecord]) -> MessageRecord? {
        records.first { $0.id == id }
    }

    // MARK: - Metadata

    func testMetadataOnMessageRecord() throws {
        try addAttachment(
            id: 2, filename: rootURL.appendingPathComponent("aa/missing.jpg").path,
            transferName: "Holiday Pic.jpg", mimeType: "image/jpeg",
            uti: "public.jpeg", totalBytes: 12_345)
        try addAttachment(id: 3, filename: nil, totalBytes: 42)

        let results = try db.search(MessageQuery())
        let message = try XCTUnwrap(record(1, in: results))
        XCTAssertEqual(message.attachmentCount, 3)
        XCTAssertEqual(message.attachments.map(\.id), [1, 2, 3], "ordered by attachment ROWID")

        let photo = message.attachments[0]
        XCTAssertEqual(photo.name, "photo.txt", "no transfer_name: last path component")
        XCTAssertEqual(photo.mimeType, "text/plain")
        XCTAssertEqual(photo.uti, "public.text")
        XCTAssertEqual(photo.byteCount, 16, "size on disk beats the row's total_bytes of 999")
        XCTAssertTrue(photo.isAvailable)

        let missing = message.attachments[1]
        XCTAssertEqual(missing.name, "Holiday Pic.jpg", "transfer_name wins")
        XCTAssertEqual(missing.mimeType, "image/jpeg")
        XCTAssertEqual(missing.uti, "public.jpeg")
        XCTAssertEqual(missing.byteCount, 12_345, "unavailable: total_bytes")
        XCTAssertFalse(missing.isAvailable)

        let unnamed = message.attachments[2]
        XCTAssertEqual(unnamed.name, "attachment-3")
        XCTAssertNil(unnamed.mimeType)
        XCTAssertNil(unnamed.uti)
        XCTAssertEqual(unnamed.byteCount, 42)
        XCTAssertFalse(unnamed.isAvailable)

        let plain = try XCTUnwrap(record(2, in: results))
        XCTAssertEqual(plain.attachmentCount, 0)
        XCTAssertTrue(plain.attachments.isEmpty)
    }

    func testJoinRowWithoutAttachmentRowStillCounts() throws {
        try mutate { writer in
            try Fixtures.run(
                writer, "INSERT INTO message_attachment_join (message_id, attachment_id) VALUES (1, 99)", [])
        }
        let message = try XCTUnwrap(record(1, in: try db.search(MessageQuery())))
        XCTAssertEqual(message.attachments.map(\.id), [1, 99])
        XCTAssertFalse(message.attachments[1].isAvailable)
    }

    func testAttachmentInfoNameFallbacks() {
        XCTAssertEqual(
            AttachmentInfo.derivedName(id: 1, transferName: "  ", filename: "~/x/y.png"), "y.png")
        XCTAssertEqual(
            AttachmentInfo.derivedName(id: 2, transferName: nil, filename: nil), "attachment-2")
        XCTAssertEqual(
            AttachmentInfo.derivedName(id: 3, transferName: "Custom.jpg", filename: "~/x/y.png"),
            "Custom.jpg")
        XCTAssertEqual(
            AttachmentInfo.derivedName(id: 4, transferName: nil, filename: "/"), "attachment-4")
        // A transfer_name holding a path surfaces only its last component,
        // after either separator; an unusable one falls back sensibly.
        XCTAssertEqual(
            AttachmentInfo.derivedName(
                id: 5, transferName: "/Users/tester/secret/photo.jpg", filename: nil),
            "photo.jpg")
        XCTAssertEqual(
            AttachmentInfo.derivedName(
                id: 6, transferName: "C:\\Users\\tester\\photo.jpg", filename: nil),
            "photo.jpg")
        XCTAssertEqual(
            AttachmentInfo.derivedName(
                id: 7, transferName: "../../etc/passwd", filename: nil), "passwd")
        XCTAssertEqual(
            AttachmentInfo.derivedName(
                id: 8, transferName: "/", filename: "/a/b.png"), "b.png")
        XCTAssertEqual(
            AttachmentInfo.derivedName(
                id: 9, transferName: "..", filename: nil), "attachment-9")
    }

    // MARK: - attachmentsOnly in every arm

    func testAttachmentsOnlyEverythingArm() throws {
        XCTAssertEqual(
            try db.search(MessageQuery(attachmentsOnly: true)).map(\.id), [1])
        // A file need not exist for the filter; the join is what counts.
        try addAttachment(id: 4, messageID: 5, filename: nil)
        XCTAssertEqual(
            try db.search(MessageQuery(attachmentsOnly: true)).map(\.id), [5, 1])
        // Without the flag the search is unchanged.
        XCTAssertEqual(try db.search(MessageQuery()).map(\.id), [5, 4, 3, 2, 1])
    }

    func testAttachmentsOnlyChatArm() throws {
        XCTAssertEqual(
            try db.search(MessageQuery(chat: "Weekend", attachmentsOnly: true)).map(\.id), [])
        XCTAssertEqual(
            try db.search(MessageQuery(chat: "+14155551234", attachmentsOnly: true)).map(\.id),
            [1], "the 1:1 chat by identifier")
        try addAttachment(id: 4, messageID: 4, filename: nil)
        XCTAssertEqual(
            try db.search(MessageQuery(chat: "Weekend", attachmentsOnly: true)).map(\.id), [4])
    }

    func testAttachmentsOnlySenderArm() throws {
        // Message 4 is Sam's own message in the group: read through the
        // sender arm when groups are not included.
        try addAttachment(id: 4, messageID: 4, filename: nil)
        let own = try db.search(MessageQuery(person: "Sam Rivera", attachmentsOnly: true))
        XCTAssertEqual(own.map(\.id), [4, 1])
        let groups = try db.search(MessageQuery(
            person: "Sam Rivera", includeGroups: true, attachmentsOnly: true))
        XCTAssertEqual(groups.map(\.id), [4, 1])

        // The filter sits in the arm's SQL, and is absent without the flag.
        let query = MessageQuery(person: "Sam Rivera", attachmentsOnly: true)
        let arms = try db.plan(query, handleMap: db.loadHandles())
        let senderArms = arms.filter { if case .sender = $0.source { return true } else { return false } }
        XCTAssertFalse(senderArms.isEmpty)
        for arm in senderArms {
            let (sql, _) = db.sql.statement(for: arm, query: query, after: nil, limit: 50)
            XCTAssertTrue(sql.contains("message_attachment_join"), sql)
        }
        let plain = MessageQuery(person: "Sam Rivera")
        for arm in try db.plan(plain, handleMap: db.loadHandles()) {
            let (sql, _) = db.sql.statement(for: arm, query: plain, after: nil, limit: 50)
            XCTAssertFalse(sql.contains("message_attachment_join"), sql)
        }
    }

    func testAttachmentsOnlyWithoutJoinTableUsesCacheFlag() throws {
        try mutate { try Fixtures.exec($0, "DROP TABLE message_attachment_join") }
        let fresh = try ChatDatabase(url: chat.dbURL, contacts: contacts)
        XCTAssertEqual(
            try fresh.search(MessageQuery(attachmentsOnly: true)).map(\.id), [1],
            "message 1 carries cache_has_attachments = 1")
        let all = try fresh.search(MessageQuery())
        XCTAssertEqual(all.map(\.id), [5, 4, 3, 2, 1])
        let message = try XCTUnwrap(record(1, in: all))
        XCTAssertEqual(message.attachmentCount, 1, "the cache-flag fallback count")
        XCTAssertTrue(message.attachments.isEmpty, "no join table, no infos")
    }

    func testMissingOptionalAttachmentColumnsTolerated() throws {
        try mutate { writer in
            for column in ["mime_type", "uti", "transfer_name", "total_bytes"] {
                try Fixtures.exec(writer, "ALTER TABLE attachment DROP COLUMN \(column)")
            }
        }
        let fresh = try ChatDatabase(url: chat.dbURL, contacts: contacts)
        let message = try XCTUnwrap(record(1, in: try fresh.search(MessageQuery())))
        let photo = try XCTUnwrap(message.attachments.first)
        XCTAssertEqual(photo.name, "photo.txt")
        XCTAssertNil(photo.mimeType)
        XCTAssertNil(photo.uti)
        XCTAssertEqual(photo.byteCount, 16)
        XCTAssertTrue(photo.isAvailable)
    }

    // MARK: - Chunked serving

    func testChunkedReadReassemblesByteForByte() throws {
        let content = Data((0 ..< 2560).map { UInt8($0 % 256) })
        let url = try makeRootFile("aa/blob.bin", contents: content)
        try addAttachment(id: 10, filename: url.path, mimeType: "application/octet-stream")

        var reassembled = Data()
        var offset: Int64 = 0
        while true {
            let chunk = try XCTUnwrap(self.chunk(id: 10, offset: offset, length: 257))
            XCTAssertEqual(chunk.offset, offset)
            XCTAssertEqual(chunk.info.byteCount, Int64(content.count))
            XCTAssertEqual(chunk.info.id, 10)
            XCTAssertEqual(chunk.info.name, "blob.bin")
            XCTAssertTrue(chunk.info.isAvailable)
            reassembled.append(contentsOf: chunk.data)
            if chunk.data.isEmpty { break }
            offset += Int64(chunk.data.count)
        }
        XCTAssertEqual(reassembled, content)
    }

    func testLengthClampedToOneThroughSixteenMiB() throws {
        // Message 1's photo.txt is the 16-byte "hello attachment".
        XCTAssertEqual(try XCTUnwrap(chunk(id: 1, length: 0)).data, Data("h".utf8))
        XCTAssertEqual(try XCTUnwrap(chunk(id: 1, length: -5)).data, Data("h".utf8))
        XCTAssertEqual(
            try XCTUnwrap(chunk(id: 1, length: Int.max)).data, Data("hello attachment".utf8))
    }

    func testNegativeOffsetBadRequestAndPastEndEmptyChunk() throws {
        assertRefused(
            failure(id: 1, offset: -1), code: .badRequest, message: "bad request",
            forbidden: [chat.dir.path, "photo.txt"])
        let atEnd = try XCTUnwrap(chunk(id: 1, offset: 16))
        XCTAssertTrue(atEnd.data.isEmpty)
        XCTAssertEqual(atEnd.info.byteCount, 16)
        let pastEnd = try XCTUnwrap(chunk(id: 1, offset: 999_999))
        XCTAssertTrue(pastEnd.data.isEmpty)
        XCTAssertEqual(pastEnd.info.byteCount, 16)
    }

    func testUnknownIdIsNotFound() {
        assertRefused(
            failure(id: 999_999), code: .notFound, message: "not found",
            forbidden: [chat.dir.path, "photo.txt"])
    }

    func testRowNotJoinedToAMessageRefused() throws {
        let url = try makeRootFile("aa/orphan.txt", contents: Data("orphan".utf8))
        try addAttachment(id: 77, messageID: nil, filename: url.path)
        assertRefused(
            failure(id: 77), code: .notFound, message: "not found",
            forbidden: [chat.dir.path, "orphan.txt"])
    }

    // MARK: - Path refusals (all read as attachment_unavailable)

    private func refuse(id: Int64, forbidden: [String]) {
        assertRefused(
            failure(id: id), code: .attachmentUnavailable, message: "attachment unavailable",
            forbidden: forbidden)
    }

    func testFileMissingRefused() throws {
        try addAttachment(
            id: 11, filename: rootURL.appendingPathComponent("aa/nope.jpg").path)
        refuse(id: 11, forbidden: [chat.dir.path, "nope.jpg"])
    }

    func testPathOutsideRootRefused() throws {
        let outside = chat.dir.appendingPathComponent("outside.txt")
        try Data("secret".utf8).write(to: outside)
        try addAttachment(id: 12, filename: outside.path)
        refuse(id: 12, forbidden: [chat.dir.path, "outside.txt"])
    }

    func testDotDotPathRefused() throws {
        let outside = chat.dir.appendingPathComponent("outside.txt")
        try Data("secret".utf8).write(to: outside)
        try addAttachment(id: 13, filename: rootURL.path + "/../outside.txt")
        refuse(id: 13, forbidden: [chat.dir.path, "outside.txt"])
    }

    func testSymlinkedFileRefused() throws {
        let outside = chat.dir.appendingPathComponent("outside.txt")
        try Data("secret".utf8).write(to: outside)
        let link = try makeRootFile("aa/placeholder.txt", contents: Data())
        try FileManager.default.removeItem(at: link)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: outside)
        try addAttachment(id: 14, filename: link.path)
        refuse(id: 14, forbidden: [chat.dir.path, "outside.txt", "link.txt"])
    }

    func testSymlinkedDirectoryEscapingRootRefused() throws {
        let outsideDir = chat.dir.appendingPathComponent("outsideDir", isDirectory: true)
        try FileManager.default.createDirectory(at: outsideDir, withIntermediateDirectories: true)
        let secret = outsideDir.appendingPathComponent("secret.txt")
        try Data("secret".utf8).write(to: secret)
        let linkDir = rootURL.appendingPathComponent("linkdir", isDirectory: true)
        try FileManager.default.createDirectory(
            at: rootURL, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: linkDir, withDestinationURL: outsideDir)
        try addAttachment(id: 15, filename: linkDir.appendingPathComponent("secret.txt").path)
        refuse(id: 15, forbidden: [chat.dir.path, "outsideDir", "secret.txt"])
    }

    func testSiblingDirectorySharingRootPrefixRefused() throws {
        let sibling = chat.dir.appendingPathComponent("AttachmentsEvil", isDirectory: true)
        try FileManager.default.createDirectory(at: sibling, withIntermediateDirectories: true)
        let evil = sibling.appendingPathComponent("evil.txt")
        try Data("evil".utf8).write(to: evil)
        try addAttachment(id: 16, filename: evil.path)
        refuse(id: 16, forbidden: [chat.dir.path, "AttachmentsEvil", "evil.txt"])
    }

    func testDirectoryRefused() throws {
        try addAttachment(id: 17, filename: rootURL.appendingPathComponent("aa").path)
        refuse(id: 17, forbidden: [chat.dir.path])
    }

    func testFIFORefused() throws {
        let fifo = try makeRootFile("aa/pipe", contents: Data())
        try FileManager.default.removeItem(at: fifo)
        XCTAssertEqual(Darwin.mkfifo(fifo.path, 0o600), 0)
        try addAttachment(id: 18, filename: fifo.path)
        refuse(id: 18, forbidden: [chat.dir.path, "pipe"])
    }

    // MARK: - Store path rules (pure)

    func testStorePathExpansionAndContainment() {
        let dbDir = URL(fileURLWithPath: "/db/dir", isDirectory: true)
        XCTAssertEqual(
            AttachmentStore.expandedPath(
                "~/Library/Messages/Attachments/a.jpg",
                homeDirectory: "/home/test", databaseDirectory: dbDir),
            "/home/test/Library/Messages/Attachments/a.jpg")
        XCTAssertEqual(
            AttachmentStore.expandedPath("/abs/a.jpg", homeDirectory: "/home/test",
                                         databaseDirectory: dbDir),
            "/abs/a.jpg")
        XCTAssertEqual(
            AttachmentStore.expandedPath("Attachments/a.jpg", homeDirectory: "/home/test",
                                         databaseDirectory: dbDir),
            "/db/dir/Attachments/a.jpg")
        XCTAssertTrue(AttachmentStore.isInsideRoot(
            path: "/tmp/x/Attachments/a/b.jpg", root: "/tmp/x/Attachments"))
        XCTAssertFalse(AttachmentStore.isInsideRoot(
            path: "/tmp/x/AttachmentsEvil/b.jpg", root: "/tmp/x/Attachments"))
        XCTAssertFalse(AttachmentStore.isInsideRoot(
            path: "/tmp/x/Attachments", root: "/tmp/x/Attachments"))
        XCTAssertFalse(AttachmentStore.isInsideRoot(
            path: "/tmp/x/other/b.jpg", root: "/tmp/x/Attachments"))
    }

    // MARK: - Codable

    func testCodableRoundTrip() throws {
        let info = AttachmentInfo(
            id: 5, name: "photo.jpg", mimeType: "image/jpeg", uti: "public.jpeg",
            byteCount: 3, isAvailable: true)
        let chunk = AttachmentChunk(info: info, offset: 3, data: Data([0, 159, 255]))
        let chunkData = try WireCoding.encoder.encode(chunk)
        XCTAssertEqual(try WireCoding.decoder.decode(AttachmentChunk.self, from: chunkData), chunk)

        let replyData = try WireCoding.encoder.encode(AgentReply.attachment(chunk))
        XCTAssertEqual(try WireCoding.decoder.decode(AgentReply.self, from: replyData),
                       .attachment(chunk))

        let request = AgentRequest.attachment(id: 5, offset: -1, length: 0)
        let requestData = try WireCoding.encoder.encode(request)
        XCTAssertEqual(try WireCoding.decoder.decode(AgentRequest.self, from: requestData), request)

        // A record straight from search, attachments and all.
        let record = try XCTUnwrap(db.search(MessageQuery()).first { $0.id == 1 })
        let recordData = try WireCoding.encoder.encode(record)
        XCTAssertEqual(try WireCoding.decoder.decode(MessageRecord.self, from: recordData), record)

        // Pre-attachments JSON still decodes: the new fields default.
        let queryJSON = Data("""
            {"includeGroups":false,"includeReactions":true,"limit":7}
            """.utf8)
        let query = try WireCoding.decoder.decode(MessageQuery.self, from: queryJSON)
        XCTAssertFalse(query.attachmentsOnly)
        XCTAssertTrue(query.includeReactions)
        XCTAssertEqual(query.limit, 7)

        let recordJSON = Data("""
            {"id":1,"date":"2026-01-01T00:00:00Z","isFromMe":true,"sender":"me",
             "isGroup":false,"text":"hi","attachmentCount":2,"service":"iMessage"}
            """.utf8)
        let oldRecord = try WireCoding.decoder.decode(MessageRecord.self, from: recordJSON)
        XCTAssertEqual(oldRecord.attachments, [])
        XCTAssertEqual(oldRecord.attachmentCount, 2)
    }

    // MARK: - Save parsing (pure parser in MokiMessages; the CLI maps its errors)

    func testSaveOptionsParsing() throws {
        XCTAssertEqual(
            try parseAttachmentSaveOptions(["12", "34", "--out", "/tmp/x", "--jpeg"]),
            AttachmentSaveOptions(ids: [12, 34], outDirectory: "/tmp/x", jpeg: true))
        XCTAssertEqual(
            try parseAttachmentSaveOptions(["--out=/tmp/y", "9"]),
            AttachmentSaveOptions(ids: [9], outDirectory: "/tmp/y", jpeg: false))
        XCTAssertThrowsError(try parseAttachmentSaveOptions([])) {
            XCTAssertEqual($0 as? AttachmentSaveParseError, .missingArgument("ID..."))
        }
        XCTAssertThrowsError(try parseAttachmentSaveOptions(["12"])) {
            XCTAssertEqual($0 as? AttachmentSaveParseError, .missingArgument("--out DIR"))
        }
        XCTAssertThrowsError(try parseAttachmentSaveOptions(["12", "--out"])) {
            XCTAssertEqual($0 as? AttachmentSaveParseError, .missingValue("--out"))
        }
        XCTAssertThrowsError(try parseAttachmentSaveOptions(["12", "--out", "/x", "--bogus"])) {
            XCTAssertEqual($0 as? AttachmentSaveParseError, .unknownFlag("--bogus"))
        }
        XCTAssertThrowsError(try parseAttachmentSaveOptions(["abc", "--out", "/x"])) {
            XCTAssertEqual(
                $0 as? AttachmentSaveParseError,
                .badValue(flag: "ID", value: "abc",
                          hint: "expected a positive integer attachment id"))
        }
        XCTAssertThrowsError(try parseAttachmentSaveOptions(["0", "--out", "/x"])) {
            XCTAssertEqual(
                $0 as? AttachmentSaveParseError,
                .badValue(flag: "ID", value: "0",
                          hint: "expected a positive integer attachment id"))
        }
    }

    // MARK: - Filename sanitising

    func testFilenameSanitising() {
        XCTAssertEqual(
            AttachmentFilename.sanitized("gpj\u{202E}exe.\u{200B}jpg", fallbackID: 7), "gpjexe.jpg")
        XCTAssertEqual(AttachmentFilename.sanitized("photo.jpg", fallbackID: 7), "photo.jpg")
        XCTAssertEqual(
            AttachmentFilename.sanitized("../../etc/passwd", fallbackID: 7), "etcpasswd")
        XCTAssertEqual(AttachmentFilename.sanitized("..hidden", fallbackID: 7), "hidden")
        XCTAssertEqual(
            AttachmentFilename.sanitized("a/b\\c.txt", fallbackID: 7), "abc.txt")
        XCTAssertFalse(
            AttachmentFilename.sanitized("a/b\\c.txt", fallbackID: 7).contains("/")
        )
        XCTAssertEqual(
            AttachmentFilename.sanitized("bad\u{01}name\u{7F}.txt", fallbackID: 7), "badname.txt")
        XCTAssertEqual(AttachmentFilename.sanitized("", fallbackID: 7), "attachment-7")
        XCTAssertEqual(AttachmentFilename.sanitized("...", fallbackID: 7), "attachment-7")
        XCTAssertEqual(
            AttachmentFilename.sanitized("  spaced name.txt  ", fallbackID: 7),
            "spaced name.txt")

        let longName = String(repeating: "a", count: 300) + ".jpg"
        let capped = AttachmentFilename.sanitized(longName, fallbackID: 7)
        XCTAssertEqual(capped.utf8.count, 200)
        XCTAssertTrue(capped.hasSuffix(".jpg"))

        let unicodeName = String(repeating: "é", count: 150) + ".txt"
        let cappedUnicode = AttachmentFilename.sanitized(unicodeName, fallbackID: 7)
        XCTAssertLessThanOrEqual(cappedUnicode.utf8.count, 200)
        XCTAssertTrue(cappedUnicode.hasSuffix(".txt"))
        XCTAssertFalse(cappedUnicode.contains("\u{FFFD}"), "no split scalar")
    }

    // MARK: - Display sanitising (sender-controlled fields)

    func testDisplaySanitisingStripsControlsNewlinesAndBidi() {
        XCTAssertEqual(
            sanitizedForDisplay("a\nb\tc\u{01}d\u{202E}e\u{200B}f\u{FEFF}g\u{2028}h\u{FFFC}i"),
            "abcdefghi")
        XCTAssertEqual(sanitizedForDisplay("photo\u{202E}gnp.jpg"), "photognp.jpg")
        XCTAssertEqual(sanitizedForDisplay("café photo.jpg"), "café photo.jpg")
        XCTAssertEqual(sanitizedForDisplay("image/jpeg"), "image/jpeg")
        XCTAssertEqual(sanitizedForDisplay("public.heic"), "public.heic")
    }

    // MARK: - File sink (the save-unlink data-loss regression)

    private func sinkURL(_ name: String) throws -> URL {
        let dir = chat.dir.appendingPathComponent("sink-out", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(name)
    }

    func testSinkExistingFileSurvivesByteForByte() throws {
        let url = try sinkURL("412-photo.jpg")
        try Data("keep me".utf8).write(to: url)
        XCTAssertThrowsError(try AttachmentFileSink.file(at: url)) { error in
            XCTAssertEqual(error as? AttachmentFileSink.SinkError, .alreadyExists(url))
        }
        XCTAssertEqual(try Data(contentsOf: url), Data("keep me".utf8))
    }

    func testSinkDuplicateKeepsFirstCopy() throws {
        let url = try sinkURL("412-photo.jpg")
        let first = try AttachmentFileSink.file(at: url)
        try first.append(Data("first".utf8))
        try first.finish()
        XCTAssertThrowsError(try AttachmentFileSink.file(at: url)) { error in
            XCTAssertEqual(error as? AttachmentFileSink.SinkError, .alreadyExists(url))
        }
        XCTAssertEqual(try Data(contentsOf: url), Data("first".utf8))
    }

    func testSinkDiscardRemovesOnlyItsOwnFile() throws {
        // Discard removes the partial file this sink created...
        let partial = try sinkURL("partial.bin")
        let sink = try AttachmentFileSink.file(at: partial)
        try sink.append(Data("partial".utf8))
        sink.discard()
        XCTAssertFalse(FileManager.default.fileExists(atPath: partial.path))

        // ...and never a neighbour it did not create.
        let neighbour = try sinkURL("neighbour.bin")
        try Data("neighbour".utf8).write(to: neighbour)
        XCTAssertEqual(try Data(contentsOf: neighbour), Data("neighbour".utf8))

        // Discard after finish keeps the completed copy.
        let done = try sinkURL("done.bin")
        let finished = try AttachmentFileSink.file(at: done)
        try finished.append(Data("done".utf8))
        try finished.finish()
        finished.discard()
        XCTAssertEqual(try Data(contentsOf: done), Data("done".utf8))
    }

    func testSinkCreatesMode0600() throws {
        let url = try sinkURL("mode.bin")
        let sink = try AttachmentFileSink.file(at: url)
        try sink.append(Data("x".utf8))
        try sink.finish()
        let permissions = try FileManager.default.attributesOfItem(atPath: url.path)[
            .posixPermissions] as? NSNumber
        XCTAssertEqual(permissions?.intValue ?? -1, 0o600)
    }

    func testSinkRefusesSymlinkAtTarget() throws {
        let victim = try sinkURL("victim.txt")
        try Data("victim".utf8).write(to: victim)
        let link = try sinkURL("link.txt")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: victim)
        XCTAssertThrowsError(try AttachmentFileSink.file(at: link)) { error in
            XCTAssertEqual(error as? AttachmentFileSink.SinkError, .alreadyExists(link))
        }
        XCTAssertEqual(try Data(contentsOf: victim), Data("victim".utf8))
        XCTAssertEqual(
            try FileManager.default.destinationOfSymbolicLink(atPath: link.path), victim.path)
    }

    func testSinkMemoryCollectsAndDiscardClears() throws {
        let sink = AttachmentFileSink.memory()
        try sink.append(Data("ab".utf8))
        try sink.append(Data("cd".utf8))
        XCTAssertEqual(sink.collected, Data("abcd".utf8))
        XCTAssertNil(sink.url)
        sink.discard()
        XCTAssertNil(sink.collected)
    }
}
