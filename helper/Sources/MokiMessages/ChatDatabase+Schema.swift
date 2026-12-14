import Foundation

extension ChatDatabase {
    static let reportedTables = [
        "message", "chat", "handle", "chat_message_join", "chat_handle_join", "attachment",
    ]

    /// Table sizes, indexes and storage facts for `AgentRequest.profile`.
    /// Read-only: SELECT and PRAGMA queries, plus file sizes. Missing
    /// tables are skipped.
    public func schemaReport() throws -> SchemaReport {
        var rows: [String: Int64] = [:]
        var indexes: [IndexInfo] = []
        for table in Self.reportedTables where try db.tableExists(table) {
            rows[table] = try db.query("SELECT MAX(ROWID) FROM \(table)").first?.integer(at: 0) ?? 0
            for row in try db.query(
                "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name",
                parameters: [.text(table)])
            {
                guard let name = row.string(at: 0) else { continue }
                let quoted = name.replacingOccurrences(of: "\"", with: "\"\"")
                let columns = try db.query("PRAGMA index_info(\"\(quoted)\")").map { $0.string(at: 2) ?? "<expr>" }
                indexes.append(IndexInfo(table: table, name: name, columns: columns))
            }
        }
        return SchemaReport(
            approximateRows: rows,
            indexes: indexes,
            hasJoinMessageDate: sql.hasJoinMessageDate,
            hasSecondsScaleRows: hasSecondsScaleDates,
            journalMode: try db.query("PRAGMA journal_mode").first?.string(at: 0) ?? "",
            pageSize: Int(try db.query("PRAGMA page_size").first?.integer(at: 0) ?? 0),
            databaseBytes: Self.fileSize(url.path),
            walBytes: Self.fileSize(url.path + "-wal"))
    }

    private static func fileSize(_ path: String) -> Int64 {
        let attributes = try? FileManager.default.attributesOfItem(atPath: path)
        return (attributes?[.size] as? NSNumber)?.int64Value ?? 0
    }
}
