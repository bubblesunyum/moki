import Foundation
import SQLite3

/// A tiny read-only wrapper over the system SQLite3 C API.
///
/// Opens with `file:<path>?mode=ro` (falling back once to `immutable=1`),
/// pins `PRAGMA query_only = 1`, sizes the page cache and memory map (see
/// `cacheKiB`, `mmapBytes`), and only runs prepared statements with bound
/// parameters — user input is never interpolated into SQL.
/// One instance owns one connection; deliberately not `Sendable`.
final class SQLite {
    enum Value: Sendable {
        case null
        case integer(Int64)
        case real(Double)
        case text(String)
        case blob(Data)
    }

    struct Row {
        let values: [Value]

        var count: Int { values.count }

        func integer(at index: Int) -> Int64? {
            guard values.indices.contains(index) else { return nil }
            if case .integer(let v) = values[index] { return v }
            return nil
        }

        func double(at index: Int) -> Double? {
            guard values.indices.contains(index) else { return nil }
            if case .real(let v) = values[index] { return v }
            return nil
        }

        func string(at index: Int) -> String? {
            guard values.indices.contains(index) else { return nil }
            if case .text(let v) = values[index] { return v }
            return nil
        }

        func data(at index: Int) -> Data? {
            guard values.indices.contains(index) else { return nil }
            if case .blob(let v) = values[index] { return v }
            return nil
        }

        func isNull(at index: Int) -> Bool {
            guard values.indices.contains(index) else { return true }
            if case .null = values[index] { return true }
            return false
        }
    }

    /// Page cache ceiling, in KiB (`PRAGMA cache_size` takes it negated).
    /// A ceiling, not an allocation: small databases never reach it.
    static let cacheKiB = 65_536
    /// Read-only memory map of the main database file. SQLite only reads
    /// through the map (writes always go through write()), and this
    /// connection is mode=ro and query_only besides. WAL frames are still
    /// read with read().
    static let mmapBytes = 268_435_456

    let path: String
    private(set) var openedImmutable = false
    private var db: OpaquePointer?

    init(path: String) throws {
        self.path = path
        var isDirectory: ObjCBool = false
        let exists = FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory)
        guard exists, !isDirectory.boolValue else {
            // macOS may hide a TCC-protected file instead of reporting it: a
            // parent that exists but cannot be listed means denial, not absence.
            if Self.parentDirectoryDenied(path: path) {
                throw MessagesError.accessDenied(path: path)
            }
            throw MessagesError.notFound(path: path)
        }
        do {
            try open(uriSuffix: "?mode=ro", immutable: false)
            try smoke()
        } catch {
            // Permission failures never take the immutable retry.
            if Self.mapsToAccessDenied(error, path: path) {
                throw MessagesError.accessDenied(path: path)
            }
            if isRetryable(error) {
                do {
                    try open(uriSuffix: "?mode=ro&immutable=1", immutable: true)
                    try smoke()
                } catch {
                    if Self.mapsToAccessDenied(error, path: path) {
                        throw MessagesError.accessDenied(path: path)
                    }
                    throw error
                }
            } else {
                throw error
            }
        }
    }

    deinit {
        if let handle = db {
            _ = sqlite3_close(handle)
        }
    }

    /// Runs a statement and returns its rows. Parameters are bound, never
    /// interpolated.
    func query(_ sql: String, parameters: [Value] = []) throws -> [Row] {
        guard let db else {
            throw MessagesError.sqlite(code: SQLITE_MISUSE, message: "database is closed: \(path)")
        }
        var stmt: OpaquePointer?
        let prepared: Int32 = sql.withCString { sqlite3_prepare_v2(db, $0, -1, &stmt, nil) }
        guard prepared == SQLITE_OK, let stmt else {
            throw MessagesError.sqlite(code: prepared, message: errorMessage(db))
        }
        defer { _ = sqlite3_finalize(stmt) }
        try bind(parameters, to: stmt, db: db)
        var rows: [Row] = []
        while true {
            switch sqlite3_step(stmt) {
            case SQLITE_ROW:
                rows.append(readRow(stmt))
            case SQLITE_DONE:
                return rows
            case let code:
                throw MessagesError.sqlite(code: code, message: errorMessage(db))
            }
        }
    }

    /// True when a table with `name` exists. Shared by the ChatDatabase and
    /// ContactBook schema checks.
    func tableExists(_ name: String) throws -> Bool {
        let rows = try query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
            parameters: [.text(name)])
        return !rows.isEmpty
    }

#if DEBUG
    /// Test hook: runs raw SQL through this read-only connection so tests can
    /// prove writes are refused. Never used by production code.
    func _execForTesting(_ sql: String) throws {
        try runRaw(sql)
    }
#endif

    // MARK: - Private

    private func open(uriSuffix: String, immutable: Bool) throws {
        close()
        let uri = "file:" + Self.percentEncode(path: path) + uriSuffix
        var handle: OpaquePointer?
        var capturedErrno: Int32 = 0
        let rc: Int32 = uri.withCString { cstr in
            let rc = sqlite3_open_v2(cstr, &handle, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil)
            if rc != SQLITE_OK { capturedErrno = errno }
            return rc
        }
        if rc != SQLITE_OK {
            // A failed open may still leave a handle behind; close it to
            // avoid leaking, after reading its error message.
            let message: String
            if let handle {
                message = errorMessage(handle)
                _ = sqlite3_close(handle)
            } else {
                message = "could not open database"
            }
            throw mapOpenError(code: rc, message: message, errno: capturedErrno)
        }
        guard let handle else {
            throw MessagesError.sqlite(code: rc, message: "could not open database: \(path)")
        }
        db = handle
        openedImmutable = immutable
        try runRaw("PRAGMA query_only = 1")
        try runRaw("PRAGMA cache_size = -\(Self.cacheKiB)")
        try runRaw("PRAGMA mmap_size = \(Self.mmapBytes)")
    }

    private func smoke() throws {
        // Force the lazy read-only open to touch the file, so a WAL-locked
        // database surfaces CANTOPEN here (where we can retry immutable)
        // instead of on the first real query.
        _ = try query("SELECT count(*) FROM sqlite_schema")
    }

    // MARK: - Access-denied classification

    /// Pure classifier for the TCC mapping: true when the SQLite result code
    /// or the POSIX errno signals a permission failure. `sqliteCode` is the
    /// (possibly extended) result code, `err` a POSIX errno (0 when none was
    /// captured). Unit-tested directly; TCC itself cannot be fixture-built.
    static func isAccessDenied(sqliteCode: Int32, errno err: Int32) -> Bool {
        if err == EPERM || err == EACCES { return true }
        let primary = sqliteCode & 0xFF
        if primary == SQLITE_PERM || primary == SQLITE_AUTH { return true }
        if sqliteCode == (SQLITE_IOERR | (2 << 8)) { return true } // SQLITE_IOERR_ACCESS
        return false
    }

    /// POSIX probe: opens the path read-only (never writing) and closes it
    /// immediately. Returns 0 when the open succeeded, else the errno.
    static func probeOpenErrno(path: String) -> Int32 {
        let fd = path.withCString { Darwin.open($0, O_RDONLY) }
        if fd >= 0 {
            _ = Darwin.close(fd)
            return 0
        }
        return errno
    }

    /// True when the parent directory exists but cannot be listed because of
    /// EPERM/EACCES — the TCC "hidden file" signal.
    static func parentDirectoryDenied(path: String) -> Bool {
        let parent = (path as NSString).deletingLastPathComponent
        guard !parent.isEmpty else { return false }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: parent, isDirectory: &isDirectory),
              isDirectory.boolValue
        else {
            return false
        }
        do {
            _ = try FileManager.default.contentsOfDirectory(atPath: parent)
            return false
        } catch {
            return isFileDenial(error)
        }
    }

    /// True when `error` is a file-permission failure: POSIX EPERM/EACCES,
    /// Cocoa "no permission" (257 / NSFileReadNoPermissionError), or an
    /// underlying error saying so.
    static func isFileDenial(_ error: Error) -> Bool {
        let nsError = error as NSError
        if nsError.domain == NSPOSIXErrorDomain,
           nsError.code == Int(EACCES) || nsError.code == Int(EPERM)
        {
            return true
        }
        if nsError.domain == NSCocoaErrorDomain, nsError.code == NSFileReadNoPermissionError {
            return true
        }
        if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError {
            if isFileDenial(underlying) { return true }
        }
        let description = nsError.localizedDescription.lowercased()
        return description.contains("operation not permitted")
            || description.contains("permission denied")
    }

    /// True when an open/smoke failure must surface as `.accessDenied`:
    /// already-denied errors, denial codes/messages, or CANTOPEN/READONLY
    /// while a read-only POSIX probe of the path is refused.
    private static func mapsToAccessDenied(_ error: Error, path: String) -> Bool {
        if case .accessDenied = error as? MessagesError { return true }
        guard case .sqlite(let code, let message) = error as? MessagesError else { return false }
        if isAccessDenied(sqliteCode: code, errno: 0) { return true }
        let lower = message.lowercased()
        if lower.contains("authorization denied") || lower.contains("operation not permitted") {
            return true
        }
        if (code & 0xFF) == SQLITE_CANTOPEN || (code & 0xFF) == SQLITE_READONLY {
            let probed = probeOpenErrno(path: path)
            if probed == EPERM || probed == EACCES { return true }
        }
        return false
    }

    private func isRetryable(_ error: Error) -> Bool {
        guard case .sqlite(let code, _) = error as? MessagesError else { return false }
        let primary = code & 0xFF
        guard primary == SQLITE_CANTOPEN || primary == SQLITE_READONLY else { return false }
        guard FileManager.default.fileExists(atPath: path) else { return false }
        return FileManager.default.isReadableFile(atPath: path)
    }

    private func mapOpenError(code: Int32, message: String, errno err: Int32) -> MessagesError {
        if Self.isAccessDenied(sqliteCode: code, errno: err) {
            return .accessDenied(path: path)
        }
        let lower = message.lowercased()
        if code == SQLITE_AUTH
            || lower.contains("authorization denied")
            || lower.contains("operation not permitted")
        {
            return .accessDenied(path: path)
        }
        if (code & 0xFF) == SQLITE_CANTOPEN {
            let probed = Self.probeOpenErrno(path: path)
            if probed == EPERM || probed == EACCES {
                return .accessDenied(path: path)
            }
        }
        if !FileManager.default.isReadableFile(atPath: path) {
            if !FileManager.default.fileExists(atPath: path) {
                if Self.parentDirectoryDenied(path: path) {
                    return .accessDenied(path: path)
                }
                return .notFound(path: path)
            }
            return .accessDenied(path: path)
        }
        if (code & 0xFF) == SQLITE_CANTOPEN, !FileManager.default.fileExists(atPath: path) {
            if Self.parentDirectoryDenied(path: path) {
                return .accessDenied(path: path)
            }
            return .notFound(path: path)
        }
        return .sqlite(code: code, message: message)
    }

    private func runRaw(_ sql: String) throws {
        guard let db else {
            throw MessagesError.sqlite(code: SQLITE_MISUSE, message: "database is closed: \(path)")
        }
        var err: UnsafeMutablePointer<CChar>?
        let rc: Int32 = sql.withCString { sqlite3_exec(db, $0, nil, nil, &err) }
        defer { sqlite3_free(err) }
        if rc != SQLITE_OK {
            let message = err.map { String(cString: $0) } ?? "sqlite error \(rc)"
            if rc == SQLITE_AUTH || message.lowercased().contains("authorization denied") {
                throw MessagesError.accessDenied(path: path)
            }
            throw MessagesError.sqlite(code: rc, message: message)
        }
    }

    private func bind(_ parameters: [Value], to stmt: OpaquePointer, db: OpaquePointer) throws {
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (offset, param) in parameters.enumerated() {
            let index = Int32(offset + 1)
            let rc: Int32
            switch param {
            case .null:
                rc = sqlite3_bind_null(stmt, index)
            case .integer(let v):
                rc = sqlite3_bind_int64(stmt, index, v)
            case .real(let v):
                rc = sqlite3_bind_double(stmt, index, v)
            case .text(let s):
                rc = s.withCString { sqlite3_bind_text(stmt, index, $0, -1, transient) }
            case .blob(let d):
                rc = d.withUnsafeBytes {
                    sqlite3_bind_blob(stmt, index, $0.baseAddress, Int32($0.count), transient)
                }
            }
            if rc != SQLITE_OK {
                throw MessagesError.sqlite(code: rc, message: errorMessage(db))
            }
        }
    }

    private func readRow(_ stmt: OpaquePointer) -> Row {
        let count = Int(sqlite3_column_count(stmt))
        var values: [Value] = []
        values.reserveCapacity(count)
        for i in 0 ..< count {
            let index = Int32(i)
            switch sqlite3_column_type(stmt, index) {
            case SQLITE_INTEGER:
                values.append(.integer(sqlite3_column_int64(stmt, index)))
            case SQLITE_FLOAT:
                values.append(.real(sqlite3_column_double(stmt, index)))
            case SQLITE_TEXT:
                if let ptr = sqlite3_column_text(stmt, index) {
                    let data = Data(bytes: UnsafeRawPointer(ptr), count: Int(sqlite3_column_bytes(stmt, index)))
                    values.append(.text(String(data: data, encoding: .utf8) ?? ""))
                } else {
                    values.append(.null)
                }
            case SQLITE_BLOB:
                if let ptr = sqlite3_column_blob(stmt, index) {
                    values.append(.blob(Data(bytes: ptr, count: Int(sqlite3_column_bytes(stmt, index)))))
                } else {
                    values.append(sqlite3_column_bytes(stmt, index) == 0 ? .blob(Data()) : .null)
                }
            default:
                values.append(.null)
            }
        }
        return Row(values: values)
    }

    private func errorMessage(_ db: OpaquePointer) -> String {
        if let ptr = sqlite3_errmsg(db) {
            return String(cString: ptr)
        }
        return "sqlite error"
    }

    private func close() {
        if let handle = db {
            db = nil
            _ = sqlite3_close(handle)
        }
    }

    /// Percent-encodes a filesystem path for the `file:` URI filename, so
    /// `?`, `#`, `%` and spaces cannot leak into URI query parameters.
    private static func percentEncode(path: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_.~/:@,;=$()!'*")
        return path.addingPercentEncoding(withAllowedCharacters: allowed) ?? path
    }
}
