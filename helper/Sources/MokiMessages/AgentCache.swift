import Foundation

/// What AgentHandler keeps warm between requests: the parsed AddressBook and
/// the chat.db connection. Each resource decides for itself whether the copy
/// it holds is still good; the handler only composes them.
///
/// Deliberately a non-Sendable class with no locking: the agent is
/// single-threaded and serial, and each CLI process makes one handler, so
/// only one thread ever touches it.
///
/// Invalidation rules:
/// - contacts: reload when any AddressBook-v22.abcddb or -wal under the
///   roots (root, and root/Sources/*) changes modification time or size, or
///   appears or disappears. A failed load is never cached.
/// - database: reopen when chat.db's device/inode changes, when the contacts
///   it was built with were reloaded, when it opened as an immutable
///   snapshot (never kept), or when the handler drops it after an SQLite error.
final class AgentCache {
    private(set) var book: ContactBook?
    private(set) var bookStamp: [FileStamp] = []
    /// Bumped whenever the contacts in use change; a database built with an
    /// older generation holds stale names and is reopened.
    private(set) var bookGeneration = 0

    private(set) var database: ChatDatabase?
    private(set) var databaseIdentity: FileIdentity?
    private(set) var databaseGeneration = 0

    /// The contacts for one request. Best effort: `book` is `.empty` when the
    /// load failed, and `error` says why for the callers that must report it.
    struct ContactsResult {
        var book: ContactBook
        var error: Error?
        /// True when the cached book was still current.
        var hit: Bool
        /// How many contacts this call parsed (0 on a hit or a failure).
        var loaded: Int
    }

    /// Serves the cached ContactBook while every AddressBook-v22.abcddb (and
    /// -wal) under the roots keeps its modification time and size; otherwise
    /// reloads. A failed load is never cached, so a later Full Disk Access
    /// grant takes effect on the next request.
    func contacts(roots: [URL]) -> ContactsResult {
        let stamp = Self.contactStamp(roots: roots)
        if let book, stamp == bookStamp {
            return ContactsResult(book: book, error: nil, hit: true, loaded: 0)
        }
        do {
            let loaded = try ContactBook.load(roots: roots)
            book = loaded
            bookStamp = stamp
            bookGeneration += 1
            return ContactsResult(book: loaded, error: nil, hit: false, loaded: loaded.count)
        } catch {
            if book != nil {
                book = nil
                bookStamp = []
                bookGeneration += 1
            }
            return ContactsResult(book: .empty, error: error, hit: false, loaded: 0)
        }
    }

    /// Serves the cached connection while chat.db is the same file (device
    /// and inode) and the contacts it was built with are still current;
    /// otherwise opens a new one. A read-only connection sees new messages at
    /// each new read transaction, so freshness never needs a reopen. An
    /// immutable-snapshot connection never sees them, so it is not kept.
    func database(at url: URL, contacts: ContactBook) throws -> (database: ChatDatabase, hit: Bool) {
        let identity = Self.fileIdentity(url.path)
        if let database, let identity, identity == databaseIdentity,
           databaseGeneration == bookGeneration
        {
            return (database, true)
        }
        dropDatabase()
        let opened = try ChatDatabase(url: url, contacts: contacts)
        if !opened.openedImmutable, let identity {
            database = opened
            databaseIdentity = identity
            databaseGeneration = bookGeneration
        }
        return (opened, false)
    }

    /// Forgets the connection, so the next request opens afresh.
    func dropDatabase() {
        database = nil
        databaseIdentity = nil
    }

    // MARK: - Change detection

    struct FileStamp: Equatable {
        var path: String
        var seconds: Int
        var nanoseconds: Int
        var size: Int64
    }

    struct FileIdentity: Equatable {
        var device: Int64
        var inode: UInt64
    }

    /// Cheap change detector for the AddressBook: one stat per database and
    /// its -wal, plus one directory listing of root/Sources.
    static func contactStamp(roots: [URL]) -> [FileStamp] {
        var stamps: [FileStamp] = []
        for root in roots {
            var databases = [root.appendingPathComponent("AddressBook-v22.abcddb").path]
            let sources = root.appendingPathComponent("Sources", isDirectory: true)
            let children = (try? FileManager.default.contentsOfDirectory(atPath: sources.path)) ?? []
            for child in children.sorted() where !child.hasPrefix(".") {
                databases.append(
                    sources.appendingPathComponent(child, isDirectory: true)
                        .appendingPathComponent("AddressBook-v22.abcddb").path)
            }
            for path in databases {
                for candidate in [path, path + "-wal"] {
                    if let stamp = fileStamp(candidate) { stamps.append(stamp) }
                }
            }
        }
        return stamps
    }

    static func fileStamp(_ path: String) -> FileStamp? {
        var info = stat()
        guard stat(path, &info) == 0 else { return nil }
        return FileStamp(
            path: path, seconds: Int(info.st_mtimespec.tv_sec),
            nanoseconds: Int(info.st_mtimespec.tv_nsec), size: Int64(info.st_size))
    }

    static func fileIdentity(_ path: String) -> FileIdentity? {
        var info = stat()
        guard stat(path, &info) == 0 else { return nil }
        return FileIdentity(device: Int64(info.st_dev), inode: UInt64(info.st_ino))
    }
}
