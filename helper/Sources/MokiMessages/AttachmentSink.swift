import Foundation

/// Where one saved attachment's bytes go: streamed to a file this sink
/// created, or collected in memory (for the CLI to convert before writing).
///
/// The file mode is the safety core of `save`: the URL is recorded only
/// after an O_EXCL create succeeds, so `discard()` can never unlink a file
/// that was already there — a failed create (name taken, symlink in the
/// way) throws from the factory and leaves the existing file untouched,
/// byte for byte. `save 412 412` keeps the first copy and fails the second.
public final class AttachmentFileSink {
    public enum SinkError: Error, Equatable, Sendable {
        /// The target already exists (or is a symlink): never overwritten.
        case alreadyExists(URL)
        case createFailed(URL)
        case writeFailed
        case alreadyFinished
    }

    private enum Mode {
        case file(URL)
        case memory
    }

    private let mode: Mode
    /// Set only once this sink has created its file (see type comment);
    /// `discard()` unlinks exactly this, and nothing else, ever.
    public private(set) var url: URL?
    /// Bytes collected in memory mode; nil in file mode and after discard.
    public private(set) var collected: Data?
    private var fd: Int32 = -1
    private var finished = false

    private init(mode: Mode, fd: Int32, collected: Data?) {
        self.mode = mode
        self.fd = fd
        self.collected = collected
    }

    /// Streams to `url`, created now with O_CREAT|O_EXCL|O_NOFOLLOW mode
    /// 0600. Throws — creating nothing — when the name is taken.
    public static func file(at url: URL) throws -> AttachmentFileSink {
        let fd = url.path.withCString {
            Darwin.open($0, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        }
        guard fd >= 0 else {
            throw errno == EEXIST ? SinkError.alreadyExists(url) : SinkError.createFailed(url)
        }
        _ = Darwin.fchmod(fd, 0o600)
        let sink = AttachmentFileSink(mode: .file(url), fd: fd, collected: nil)
        sink.url = url
        return sink
    }

    /// Collects in memory instead of writing; the caller converts or
    /// writes `collected` itself (through a file sink) when done.
    public static func memory() -> AttachmentFileSink {
        AttachmentFileSink(mode: .memory, fd: -1, collected: Data())
    }

    public func append(_ data: Data) throws {
        guard !finished else { throw SinkError.alreadyFinished }
        switch mode {
        case .memory:
            collected?.append(contentsOf: data)
        case .file:
            var written = 0
            while written < data.count {
                let count: Int = data.withUnsafeBytes { buffer in
                    Darwin.write(
                        fd, buffer.baseAddress!.advanced(by: written),
                        data.count - written)
                }
                if count < 0 {
                    if errno == EINTR { continue }
                    throw SinkError.writeFailed
                }
                if count == 0 { throw SinkError.writeFailed }
                written += count
            }
        }
    }

    /// Closes a file sink, keeping its file. After this, `append` throws
    /// and `discard()` is a no-op: a finished copy is never deleted.
    public func finish() throws {
        if finished { return }
        if case .file = mode {
            let closing = fd
            // The descriptor is gone whatever close() reports. A failed close
            // leaves the sink unfinished, so discard() still removes the file.
            fd = -1
            guard closing >= 0, Darwin.close(closing) == 0 else { throw SinkError.writeFailed }
        }
        finished = true
    }

    /// Abandons the transfer: closes and unlinks a file sink's own file,
    /// or drops a memory sink's bytes. Never touches any other file, and
    /// is a no-op once `finish()` has succeeded.
    public func discard() {
        guard !finished else { return }
        finished = true
        switch mode {
        case .file(let fileURL):
            if fd >= 0 {
                _ = Darwin.close(fd)
                fd = -1
            }
            if url == fileURL {
                _ = Darwin.unlink(fileURL.path)
            }
            url = nil
        case .memory:
            collected = nil
        }
    }

    deinit {
        // A sink that goes out of scope unfinished must not leave its
        // partial file behind.
        if !finished { discard() }
    }
}
