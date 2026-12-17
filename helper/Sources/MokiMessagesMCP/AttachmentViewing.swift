import Foundation
import MokiMessages
import PDFKit
import UniformTypeIdentifiers

// `view_attachment`: one attachment, named by ROWID only, rendered for a
// model instead of saved — images as capped JPEGs, PDFs and plain text
// as extracted text, everything else described. Nothing is written and
// no path is ever named: the fetch closure is the only way bytes move.
//
// What is shown is decided by the declared type first. The probe's
// metadata gates the body fetch: a type that can never be shown here
// (video, an archive, RTF) is described from the probe alone and its
// bytes are never fetched. Bytes are sniffed only when the type is
// undeclared — both channels missing or generic (`application/
// octet-stream`, `public.data`) — or when a declared PDF turns out not
// to be one PDFKit can open.

/// Attachments larger than this are refused, from the probe's metadata
/// before the body is fetched and again inside the fetch loop (a file
/// that grows mid-transfer is refused too).
private let maxViewableAttachmentBytes: Int64 = 200 * 1024 * 1024

extension ToolExecutor {
    func viewAttachment(_ args: ToolArguments) throws -> ToolResult {
        try args.validate(allowedKeys: ["id"])
        guard let id = try args.integer("id"), id > 0 else {
            throw ToolCallError.badArguments(
                "tool view_attachment requires a positive integer \"id\" argument")
        }
        let (info, data) = try collectAttachment(id: id)
        return ToolResult(content: [viewingContent(info: info, data: data)])
    }

    /// The attachment's bytes and metadata. A one-byte probe comes first:
    /// its metadata refuses an over-200 MB file, and a declared type that
    /// cannot be shown here (video, zip, RTF…) skips the body fetch
    /// altogether — the caller describes it from the probe alone.
    private func collectAttachment(id: Int64) throws -> (info: AttachmentInfo, data: Data) {
        let probe = try fetchChunk(id: id, offset: 0, length: 1)
        if probe.info.byteCount > maxViewableAttachmentBytes {
            throw ToolCallError.failureText(
                "attachment \(id) is too large to show here (\(formatByteCount(probe.info.byteCount)))")
        }
        guard isShowable(probe.info) || isUndeclared(probe.info) else {
            return (probe.info, Data())
        }
        var info = probe.info
        var data = Data()
        do {
            _ = try forEachAttachmentChunk(
                id: id,
                fetch: { chunkID, offset, length in
                    try self.fetchChunk(id: chunkID, offset: offset, length: length)
                },
                onChunk: { chunkInfo, chunkData in
                    // The size is re-checked per chunk, not trusted from
                    // the probe: a file that grew past the cap since the
                    // probe (or mid-transfer) is refused here too.
                    if chunkInfo.byteCount > maxViewableAttachmentBytes
                        || data.count + chunkData.count > maxViewableAttachmentBytes
                    {
                        throw ToolCallError.failureText(
                            "attachment \(id) is too large to show here (\(formatByteCount(chunkInfo.byteCount)))")
                    }
                    info = chunkInfo
                    data.append(chunkData)
                })
        } catch is AttachmentFetchError {
            throw ToolCallError.failureText("attachment \(id) changed size while reading")
        }
        return (info, data)
    }

    /// Whether the declared type is one this tool can show: an image, a
    /// PDF, or text that is not RTF (RTF is markup, not message text —
    /// it is described, never dumped).
    private func isShowable(_ info: AttachmentInfo) -> Bool {
        isImageAttachment(info) || isDeclaredPDF(info)
            || (!isRTF(info) && isTextAttachment(info))
    }

    /// One chunk through the injected fetch, failures already in CLI
    /// wording. The loop in `forEachAttachmentChunk` turns any throw
    /// here into the end of the transfer.
    private func fetchChunk(id: Int64, offset: Int64, length: Int) throws -> AttachmentChunk {
        let reply: AgentReply
        do {
            reply = try fetch(.attachment(id: id, offset: offset, length: length))
        } catch let error as MCPFetchError {
            throw ToolCallError.failureText(fetchErrorText(error))
        } catch let failure as AgentFailure {
            throw ToolCallError.failureText(failureText(failure, attachmentID: id))
        } catch {
            throw ToolCallError.failureText(fetchErrorText(.other))
        }
        switch reply {
        case .attachment(let chunk):
            return chunk
        case .failure(let failure):
            throw ToolCallError.failureText(failureText(failure, attachmentID: id))
        default:
            throw ToolCallError.failureText(fetchErrorText(.other))
        }
    }
}

/// What a viewed attachment becomes: an image block, a capped text
/// block, or the description of something that cannot be shown here.
private func viewingContent(info: AttachmentInfo, data: Data) -> ToolContent {
    let typeName = sanitizedForDisplay(info.mimeType ?? info.uti ?? "unknown type")
    let displayName = sanitizedForDisplay(info.name)
    func unsupported() -> ToolContent {
        .text(cappedText(
            "\(displayName) (\(typeName), \(formatByteCount(info.byteCount))) can't be shown here."))
    }
    func pdfContent(_ text: String) -> ToolContent {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return .text(cappedText(
                "\(displayName) (\(typeName), \(formatByteCount(info.byteCount))) has no extractable text."))
        }
        return .text(cappedText(text))
    }
    /// The undeclared sniff, in order: a verified image conversion, then
    /// decodable text. Anything else is described.
    func sniffed() -> ToolContent {
        if let jpeg = jpegDataForDisplay(data) {
            return .image(jpeg, mimeType: "image/jpeg")
        }
        if let text = decodeText(data) {
            return .text(cappedText(text))
        }
        return unsupported()
    }

    if isRTF(info) {
        return unsupported()
    }
    if isDeclaredPDF(info) {
        if let text = pdfText(data) {
            return pdfContent(text)
        }
        // Declared PDF that PDFKit cannot open: the bytes get the same
        // sniff an undeclared attachment gets, not a hard stop.
        return sniffed()
    }
    if isUndeclared(info) {
        // The "%PDF-" magic counts only here, where nothing informative
        // was declared; a declared non-PDF type wins over it.
        if hasPDFMagic(data), let text = pdfText(data) {
            return pdfContent(text)
        }
        return sniffed()
    }
    // An informative declared type that is not a PDF.
    if isImageAttachment(info), let jpeg = jpegDataForDisplay(data) {
        return .image(jpeg, mimeType: "image/jpeg")
    }
    if isTextAttachment(info), let text = decodeText(data) {
        return .text(cappedText(text))
    }
    return unsupported()
}

// MARK: - Declared types

/// No informative type was declared: each channel is missing/empty or
/// generic (`application/octet-stream` / `public.data` say nothing).
private func isUndeclared(_ info: AttachmentInfo) -> Bool {
    isGeneric(info.mimeType, generic: "application/octet-stream")
        && isGeneric(info.uti, generic: "public.data")
}

private func isGeneric(_ value: String?, generic: String) -> Bool {
    guard let value else { return true }
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return trimmed.isEmpty || trimmed == generic
}

private func isDeclaredPDF(_ info: AttachmentInfo) -> Bool {
    if info.mimeType?.lowercased() == "application/pdf" { return true }
    if let uti = info.uti, let type = UTType(uti), type.conforms(to: .pdf) { return true }
    return false
}

private func hasPDFMagic(_ data: Data) -> Bool {
    data.count >= 5 && data.prefix(5) == Data("%PDF-".utf8)
}

private func isRTF(_ info: AttachmentInfo) -> Bool {
    let mime = info.mimeType?.lowercased()
    if mime == "text/rtf" || mime == "application/rtf" { return true }
    if info.uti?.lowercased() == "public.rtf" { return true }
    if let uti = info.uti, let type = UTType(uti), type.conforms(to: .rtf) { return true }
    return false
}

private func isTextAttachment(_ info: AttachmentInfo) -> Bool {
    if isRTF(info) { return false }
    if let mime = info.mimeType?.lowercased(), mime.hasPrefix("text/") { return true }
    if let uti = info.uti, let type = UTType(uti), type.conforms(to: .text) { return true }
    return false
}

// MARK: - Text decoding

/// Attachment text as a string: valid UTF-8 as-is; else a UTF-16 BOM
/// honoured (LE or BE); else, when the bytes hold no NULs (so they are
/// not UTF-16 without a BOM, or binary that happens to decode), the
/// bytes read as Windows-1252; else nil — not text, describe it.
private func decodeText(_ data: Data) -> String? {
    if let text = String(validating: data, as: UTF8.self) {
        return droppingBOM(text)
    }
    let bytes = [UInt8](data)
    if bytes.count >= 2, bytes[0] == 0xFF, bytes[1] == 0xFE,
        let text = String(data: data, encoding: .utf16LittleEndian)
    {
        return droppingBOM(text)
    }
    if bytes.count >= 2, bytes[0] == 0xFE, bytes[1] == 0xFF,
        let text = String(data: data, encoding: .utf16BigEndian)
    {
        return droppingBOM(text)
    }
    guard !data.contains(0) else { return nil }
    return String(data: data, encoding: .windowsCP1252)
}

private func droppingBOM(_ text: String) -> String {
    text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
}

// MARK: - PDF text

/// The text PDFKit extracts, page by page, or nil when the bytes are not
/// a readable PDF at all (the caller then sniffs or describes instead).
/// Walking stops once the accumulated text passes `limit` characters,
/// so the caller's text cap bounds the extraction work too, not just
/// the size of the result.
func pdfText(_ data: Data, stopAfterCharacters limit: Int = maxTextCharacters) -> String? {
    guard let document = PDFDocument(data: data) else { return nil }
    var pages: [String] = []
    var accumulated = 0
    for index in 0..<document.pageCount {
        guard let page = document.page(at: index)?.string else { continue }
        pages.append(page)
        accumulated += page.count + 2 // the "\n\n" page separator
        if accumulated > limit { break }
    }
    return pages.joined(separator: "\n\n")
}
