import Foundation

/// Which optional `attachment` columns this database has; a missing one is
/// selected as NULL rather than failing the whole query.
struct AttachmentColumns {
    var filename = false
    var transferName = false
    var mimeType = false
    var uti = false
    var totalBytes = false
}

/// Attachments for a page of messages. `fallbackCounts` is set only in the
/// odd schema with a join table but no `attachment` table: counts ride the
/// join as before and the infos stay empty.
struct LoadedAttachments {
    var infos: [Int64: [AttachmentInfo]] = [:]
    var fallbackCounts: [Int64: Int]?
}

/// One `attachment` row, decoded once. The queries below select the
/// attachment columns in a fixed order (filename, transfer_name, mime_type,
/// uti, total_bytes) after whatever key columns they lead with; `base` is
/// where that run starts, and decoding here means no caller does index
/// arithmetic on the row.
private struct AttachmentRow {
    var filename: String?
    var transferName: String?
    var mimeType: String?
    var uti: String?
    var totalBytes: Int64?

    init(row: SQLite.Row, base: Int) {
        filename = row.string(at: base)
        transferName = row.string(at: base + 1)
        mimeType = row.string(at: base + 2)
        uti = row.string(at: base + 3)
        totalBytes = row.integer(at: base + 4)
    }
}

extension ChatDatabase {
    /// The attachment columns the queries below read, NULL for whichever
    /// this database lacks, so one missing optional column cannot fail a
    /// search. Order matches `AttachmentRow`: filename, transfer_name,
    /// mime_type, uti, total_bytes.
    func attachmentColumnExpressions() -> String {
        let columns = attachmentColumns
        func expression(_ name: String, present: Bool) -> String {
            present ? "a.\(name)" : "NULL"
        }
        return [
            expression("filename", present: columns.filename),
            expression("transfer_name", present: columns.transferName),
            expression("mime_type", present: columns.mimeType),
            expression("uti", present: columns.uti),
            expression("total_bytes", present: columns.totalBytes),
        ].joined(separator: ", ")
    }

    /// One decoded attachment row made into display info. Availability is
    /// the store's live verdict — the file can be served now — and the byte
    /// count is its size on disk, else the recorded total_bytes. When
    /// `servedSize` is given the file was just opened for bytes, so that
    /// verdict and size are used instead of probing again.
    fileprivate func attachmentInfo(id: Int64, from row: AttachmentRow, servedSize: Int64? = nil) -> AttachmentInfo {
        let probe = servedSize == nil
            ? row.filename.map { attachmentStore.probe(filename: $0) } : nil
        let isAvailable = servedSize != nil || (probe?.isAvailable ?? false)
        let byteCount: Int64
        if let servedSize {
            byteCount = servedSize
        } else if let size = probe?.size {
            byteCount = size
        } else {
            byteCount = row.totalBytes ?? 0
        }
        return AttachmentInfo(
            id: id,
            name: AttachmentInfo.derivedName(
                id: id, transferName: row.transferName, filename: row.filename),
            mimeType: row.mimeType,
            uti: row.uti,
            byteCount: byteCount,
            isAvailable: isAvailable)
    }

    /// Every attachment of the given messages, in one query, ordered by
    /// attachment ROWID within each message. A join row whose attachment row
    /// is gone still counts, as an unavailable one.
    func loadAttachments(for messageIDs: [Int64]) throws -> LoadedAttachments {
        guard hasAttachmentJoin, !messageIDs.isEmpty else { return LoadedAttachments() }
        guard hasAttachmentTable else {
            return LoadedAttachments(infos: [:], fallbackCounts: try attachmentCounts(for: messageIDs))
        }
        var params: [SQLite.Value] = []
        let rows = try db.query(
            "SELECT maj.message_id, maj.attachment_id, "
                + attachmentColumnExpressions()
                + " FROM message_attachment_join maj"
                + " LEFT JOIN attachment a ON a.ROWID = maj.attachment_id"
                + " WHERE maj.message_id IN "
                + inPlaceholders(Set(messageIDs), into: &params)
                + " ORDER BY maj.message_id, maj.attachment_id",
            parameters: params)
        var out: [Int64: [AttachmentInfo]] = [:]
        for row in rows {
            guard let messageID = row.integer(at: 0), let attachmentID = row.integer(at: 1) else { continue }
            let decoded = AttachmentRow(row: row, base: 2)
            out[messageID, default: []].append(attachmentInfo(id: attachmentID, from: decoded))
        }
        return LoadedAttachments(infos: out, fallbackCounts: nil)
    }

    func attachmentCounts(for messageIDs: [Int64]) throws -> [Int64: Int] {
        guard hasAttachmentJoin, !messageIDs.isEmpty else { return [:] }
        var params: [SQLite.Value] = []
        let rows = try db.query(
            "SELECT message_id, COUNT(*) FROM message_attachment_join WHERE message_id IN "
                + inPlaceholders(Set(messageIDs), into: &params)
                + " GROUP BY message_id",
            parameters: params)
        var out: [Int64: Int] = [:]
        for row in rows {
            if let messageID = row.integer(at: 0), let count = row.integer(at: 1) {
                out[messageID] = Int(count)
            }
        }
        return out
    }

    /// One chunk of one attachment's bytes, by ROWID only. The row must be
    /// joined to a message; an unknown id and an unjoined row both read as
    /// not-found, and a file that is missing or escapes the root reads as
    /// unavailable — the client cannot tell those cases apart.
    public func attachmentChunk(id: Int64, offset: Int64, length: Int) throws -> AttachmentChunk {
        guard offset >= 0 else { throw AttachmentStoreError.badRequest }
        guard hasAttachmentJoin, hasAttachmentTable else {
            throw AttachmentStoreError.notFound
        }
        let rows = try db.query(
            "SELECT " + attachmentColumnExpressions()
                + " FROM attachment a WHERE a.ROWID = ?"
                + " AND EXISTS (SELECT 1 FROM message_attachment_join maj"
                + " WHERE maj.attachment_id = a.ROWID)",
            parameters: [.integer(id)])
        guard let row = rows.first else {
            throw AttachmentStoreError.notFound
        }
        let decoded = AttachmentRow(row: row, base: 0)
        guard let filename = decoded.filename, !filename.isEmpty else {
            throw AttachmentStoreError.unavailable
        }
        let opened = try attachmentStore.open(filename: filename)
        defer { opened.close() }
        let data = try attachmentStore.read(opened, offset: offset, length: length)
        let info = attachmentInfo(id: id, from: decoded, servedSize: opened.size)
        return AttachmentChunk(info: info, offset: offset, data: data)
    }
}
