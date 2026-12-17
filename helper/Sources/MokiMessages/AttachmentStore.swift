import Foundation

/// How serving an attachment can fail, before AgentHandler maps it onto a
/// fixed-string wire failure. No case carries a path or a file name: the
/// filename comes from chat.db, and failures must never echo it.
enum AttachmentStoreError: Error, Equatable, Sendable {
    /// No such attachment ROWID — or the row is joined to no message, which
    /// looks the same to a client by design.
    case notFound
    /// The file is not on this Mac, or its path escapes the root.
    case unavailable
    case badRequest
}

/// Serves attachment bytes from `<chat.db directory>/Attachments`.
///
/// The checks run on the open descriptor, not the path, so swapping a path
/// component between check and open cannot escape the root: open with
/// O_NOFOLLOW (a symlinked final component is refused outright), require a
/// regular file by fstat, then require F_GETPATH — the descriptor's own
/// path — to sit inside the realpath of the root, compared component by
/// component, never by string prefix (a sibling "AttachmentsEvil" must not
/// pass for "Attachments").
final class AttachmentStore {
    let rootURL: URL

    init(databaseDirectory: URL) {
        rootURL = databaseDirectory.appendingPathComponent("Attachments", isDirectory: true)
    }

    /// An open, validated attachment file. Closing is idempotent and the
    /// descriptor closes itself at the end of its scope.
    final class OpenedAttachment {
        let size: Int64
        private(set) var fd: Int32

        init(fd: Int32, size: Int64) {
            self.fd = fd; self.size = size
        }

        func close() {
            if fd >= 0 {
                _ = Darwin.close(fd)
                fd = -1
            }
        }

        deinit { close() }
    }

    /// Expands a database filename: a leading "~/" becomes the home
    /// directory, an absolute path stands, and anything else is taken
    /// relative to the database directory (the root's parent).
    static func expandedPath(
        _ filename: String, homeDirectory: String, databaseDirectory: URL
    ) -> String {
        if filename.hasPrefix("~/") {
            return homeDirectory + String(filename.dropFirst())
        }
        if filename.hasPrefix("/") { return filename }
        return databaseDirectory.appendingPathComponent(filename).path
    }

    func expandedPath(_ filename: String) -> String {
        Self.expandedPath(
            filename,
            homeDirectory: FileManager.default.homeDirectoryForCurrentUser.path,
            databaseDirectory: rootURL.deletingLastPathComponent())
    }

    /// True when `path` is strictly inside `root`, component by component.
    static func isInsideRoot(path: String, root: String) -> Bool {
        let pathParts = path.split(separator: "/", omittingEmptySubsequences: true)
        let rootParts = root.split(separator: "/", omittingEmptySubsequences: true)
        guard pathParts.count > rootParts.count else { return false }
        return zip(pathParts, rootParts).allSatisfy { $0 == $1 }
    }

    private static func realpath(_ path: String) -> String? {
        var buffer = [CChar](repeating: 0, count: 4096)
        guard Darwin.realpath(path, &buffer) != nil else { return nil }
        return string(buffer)
    }

    private static func string(_ buffer: [CChar]) -> String {
        String(decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }

    /// F_GETPATH on an open descriptor: its real path, intermediate
    /// symlinks resolved.
    private static func descriptorPath(_ fd: Int32) -> String? {
        var buffer = [CChar](repeating: 0, count: 4096)
        // The Darwin overlay's three-argument fcntl takes a non-optional
        // raw pointer; the buffer is 4096 bytes, so baseAddress is set.
        let rc: Int32 = buffer.withUnsafeMutableBytes {
            Darwin.fcntl(fd, F_GETPATH, $0.baseAddress!)
        }
        guard rc == 0 else { return nil }
        return string(buffer)
    }

    /// Opens `filename` (as stored in chat.db) read-only and proves the
    /// descriptor is a regular file inside the root. Every refusal —
    /// missing, outside, symlinked, wrong kind — is `.unavailable`.
    func open(filename: String) throws -> OpenedAttachment {
        guard let rootReal = Self.realpath(rootURL.path) else {
            throw AttachmentStoreError.unavailable
        }
        let path = expandedPath(filename)
        let fd = path.withCString {
            Darwin.open($0, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        }
        guard fd >= 0 else { throw AttachmentStoreError.unavailable }
        do {
            var info = stat()
            guard Darwin.fstat(fd, &info) == 0,
                  (info.st_mode & mode_t(S_IFMT)) == mode_t(S_IFREG)
            else { throw AttachmentStoreError.unavailable }
            // The descriptor's own path must be inside the root. F_GETPATH
            // resolves intermediate symlinks, so a symlinked directory
            // escaping the root is caught here, on the inode actually
            // opened — a swapped path cannot sneak past.
            guard let descriptorPath = Self.descriptorPath(fd) else {
                throw AttachmentStoreError.unavailable
            }
            guard Self.isInsideRoot(path: descriptorPath, root: rootReal) else {
                throw AttachmentStoreError.unavailable
            }
            // Belt and braces tied to the same inode: the canonical path
            // must also be inside, and must name the file we opened. A
            // component swapped between this check and the open shows up
            // as an inode mismatch and fails closed.
            guard let canonical = Self.realpath(path),
                  Self.isInsideRoot(path: canonical, root: rootReal)
            else { throw AttachmentStoreError.unavailable }
            var canonicalInfo = stat()
            // lstat on the canonical path: `stat` the function is shadowed
            // by the `stat` type in Swift's Darwin overlay, and the
            // canonical path has no final symlink left to follow anyway.
            let statRC = canonical.withCString { Darwin.lstat($0, &canonicalInfo) }
            guard statRC == 0,
                  canonicalInfo.st_dev == info.st_dev,
                  canonicalInfo.st_ino == info.st_ino
            else { throw AttachmentStoreError.unavailable }
            return OpenedAttachment(fd: fd, size: Int64(info.st_size))
        } catch {
            _ = Darwin.close(fd)
            throw error
        }
    }

    /// Whether `filename` can be served now, and its size on disk then.
    /// One open-and-validate, closed again at once.
    func probe(filename: String) -> (isAvailable: Bool, size: Int64?) {
        guard let opened = try? open(filename: filename) else { return (false, nil) }
        defer { opened.close() }
        return (true, opened.size)
    }

    /// Up to `length` bytes at `offset`, stopping at end of file. A
    /// negative offset is a bad request; an offset at or past the end is
    /// an empty read, never a crash.
    func read(_ opened: OpenedAttachment, offset: Int64, length: Int) throws -> Data {
        guard offset >= 0, length >= 0 else { throw AttachmentStoreError.badRequest }
        // At or past the end is an empty read — short-circuit before pread
        // so a huge offset cannot surface as an OS error instead.
        if offset >= opened.size { return Data() }
        let fd = opened.fd
        var data = Data()
        data.reserveCapacity(min(length, 1 << 20))
        var current = offset
        while data.count < length {
            let wanted = min(length - data.count, 1 << 20)
            var chunk = [UInt8](repeating: 0, count: wanted)
            let count: Int = chunk.withUnsafeMutableBufferPointer {
                Darwin.pread(fd, $0.baseAddress, $0.count, off_t(current))
            }
            if count < 0 {
                if errno == EINTR { continue }
                throw AttachmentStoreError.unavailable
            }
            if count == 0 { break }
            data.append(contentsOf: chunk[..<count])
            current += Int64(count)
        }
        return data
    }
}
