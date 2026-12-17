import Foundation
import MokiMessages

// `save ID... --out DIR [--jpeg]`: the one command that writes files —
// copies of attachments the user named, into a folder the user named.
// The loop only fetches chunks and validates offsets and size; every
// write goes through AttachmentFileSink (MokiMessages), which creates its
// file O_EXCL|0600 and unlinks only a file it created itself, so a failed
// or duplicate save never deletes an existing copy. With --jpeg, small
// images are collected in memory for conversion; everything else streams
// to disk unchanged (a >200 MB image is never held in memory).

/// One requested chunk: big enough to keep round trips few, small enough
/// that a reply stays well inside the wire cap.
private let saveChunkLength = 4 * 1024 * 1024
/// Images larger than this are streamed unchanged even with --jpeg.
private let maxCollectedImageBytes: Int64 = 200 * 1024 * 1024

enum SaveError: Error {
    case message(String)

    var text: String {
        switch self {
        case .message(let text): return text
        }
    }
}

/// The run stops here: the shared message has already been printed by the
/// fetch that threw, and this carries only its exit code. The partial
/// file (if any) has already been discarded by `saveAttachment`.
struct SaveAbort: Error {
    var exitCode: Int32
}

func runSave(globals: GlobalOptions, options: AttachmentSaveOptions) -> Int32 {
    let outURL = URL(fileURLWithPath: options.outDirectory, isDirectory: true)
    do {
        try ensureOutputDirectory(outURL)
    } catch {
        eprint("moki-imessage: save: cannot use output directory \(options.outDirectory)")
        return ExitCode.error
    }
    var failures = 0
    for id in options.ids {
        do {
            let saved = try saveAttachment(
                id: id, globals: globals, outURL: outURL, jpeg: options.jpeg)
            print(saved.path)
        } catch let abort as SaveAbort {
            return abort.exitCode
        } catch let error as SaveError {
            eprint("moki-imessage: save \(id): \(error.text)")
            failures += 1
        } catch {
            eprint("moki-imessage: save \(id): could not be saved")
            failures += 1
        }
    }
    return failures == 0 ? ExitCode.ok : ExitCode.error
}

/// Creates the output directory 0700 when missing (intermediates included);
/// an existing directory is used as-is, an existing non-directory refused.
private func ensureOutputDirectory(_ url: URL) throws {
    var isDirectory: ObjCBool = false
    if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) {
        guard isDirectory.boolValue else {
            throw SaveError.message("output path is not a directory")
        }
        return
    }
    try FileManager.default.createDirectory(
        at: url, withIntermediateDirectories: true,
        attributes: [.posixPermissions: NSNumber(value: 0o700)])
    // The intermediate-creation attributes apply best-effort; pin the leaf.
    try? FileManager.default.setAttributes(
        [.posixPermissions: NSNumber(value: 0o700)], ofItemAtPath: url.path)
}

/// Fetches one attachment chunk by chunk into a sink and finishes it,
/// returning the saved file's URL. Any failure discards the sink — which
/// unlinks only the partial file this call created.
private func saveAttachment(
    id: Int64, globals: GlobalOptions, outURL: URL, jpeg: Bool
) throws -> URL {
    var sink: AttachmentFileSink?
    do {
        var info: AttachmentInfo?
        var totalBytes: Int64 = 0
        var written: Int64 = 0
        var offset: Int64 = 0
        while true {
            let chunk = try fetchChunk(
                globals: globals, id: id, offset: offset, length: saveChunkLength)
            if info == nil {
                info = chunk.info
                totalBytes = chunk.info.byteCount
                sink = try makeSink(info: chunk.info, id: id, outURL: outURL, jpeg: jpeg)
            }
            guard chunk.info.byteCount == totalBytes, chunk.offset == offset else {
                throw SaveError.message("attachment changed size while saving")
            }
            try sink?.append(chunk.data)
            written += Int64(chunk.data.count)
            if chunk.data.isEmpty { break }
            offset += Int64(chunk.data.count)
            if offset > totalBytes {
                throw SaveError.message("attachment changed size while saving")
            }
        }
        guard let collectedSink = sink, written == totalBytes else {
            throw SaveError.message("attachment changed size while saving")
        }
        if let collected = collectedSink.collected {
            // Memory mode (--jpeg on a plausible image): convert when the
            // bytes really are an image, then write through a file sink.
            let converted = jpegDataIfImage(collected)
            let name = converted != nil
                ? jpegFileName(id: id, name: info?.name ?? "")
                : savedFileName(id: id, name: info?.name ?? "")
            let fileSink = try AttachmentFileSink.file(
                at: outURL.appendingPathComponent(name))
            do {
                try fileSink.append(converted ?? collected)
                try fileSink.finish()
            } catch {
                fileSink.discard()
                throw error
            }
            guard let saved = fileSink.url else {
                throw SaveError.message("attachment could not be saved")
            }
            return saved
        }
        try collectedSink.finish()
        guard let saved = collectedSink.url else {
            throw SaveError.message("attachment could not be saved")
        }
        return saved
    } catch let error as AttachmentFileSink.SinkError {
        sink?.discard()
        throw SaveError.message(sinkErrorText(error))
    } catch {
        sink?.discard()
        throw error
    }
}

/// The sink for one transfer, chosen from the first chunk's metadata:
/// collect only a --jpeg image of at most 200 MB; stream everything else.
private func makeSink(
    info: AttachmentInfo, id: Int64, outURL: URL, jpeg: Bool
) throws -> AttachmentFileSink {
    if jpeg, isImageAttachment(info),
        info.byteCount >= 0, info.byteCount <= maxCollectedImageBytes
    {
        return .memory()
    }
    return try .file(at: outURL.appendingPathComponent(savedFileName(id: id, name: info.name)))
}

private func sinkErrorText(_ error: AttachmentFileSink.SinkError) -> String {
    switch error {
    case .alreadyExists(let url):
        return "already exists: \(url.path)"
    case .createFailed(let url):
        return "could not create \(url.path)"
    case .writeFailed, .alreadyFinished:
        return "write failed"
    }
}

/// One chunk fetch that throws instead of exiting: transport failures and
/// run-stopping reply failures (access denied, client rejected) print
/// their shared message and throw `SaveAbort` with its exit code, after
/// the caller discards its partial file. Attachment-level failures
/// (not found, unavailable) throw a per-id `SaveError` instead.
private func fetchChunk(
    globals: GlobalOptions, id: Int64, offset: Int64, length: Int
) throws -> AttachmentChunk {
    let reply: AgentReply
    do {
        reply = try fetchThrowing(
            globals: globals, request: .attachment(id: id, offset: offset, length: length))
    } catch FetchError.socket(let error) {
        throw SaveAbort(exitCode: handleSocketError(error))
    } catch FetchError.transport(let detail) {
        eprint("moki-imessage: agent request failed: \(detail)")
        throw SaveAbort(exitCode: ExitCode.error)
    } catch {
        throw SaveAbort(exitCode: ExitCode.error)
    }
    switch reply {
    case .attachment(let chunk):
        return chunk
    case .failure(let failure):
        switch failure.code {
        case .accessDenied:
            eprint(agentAccessDeniedMessage())
            throw SaveAbort(exitCode: ExitCode.accessDenied)
        case .clientRejected:
            eprint(clientRejectedMessage())
            throw SaveAbort(exitCode: ExitCode.clientRejected)
        default:
            throw SaveError.message(failureText(failure, id: id))
        }
    default:
        throw SaveError.message("unexpected reply from the Moki Messages agent")
    }
}

/// Agent failures carry fixed strings only; the CLI adds the id it asked
/// for and nothing from the reply beyond that.
private func failureText(_ failure: AgentFailure, id: Int64) -> String {
    switch failure.code {
    case .notFound:
        return "attachment \(id) not found"
    case .attachmentUnavailable:
        return "attachment \(id) is not available on this Mac"
    default:
        return "attachment \(id) could not be read"
    }
}

private func savedFileName(id: Int64, name: String) -> String {
    "\(id)-\(AttachmentFilename.sanitized(name, fallbackID: id))"
}

/// The saved-copy name for a converted image: same sanitised stem, .jpg.
private func jpegFileName(id: Int64, name: String) -> String {
    let saved = savedFileName(id: id, name: name)
    let stem = (saved as NSString).deletingPathExtension
    return AttachmentFilename.sanitized(stem + ".jpg", fallbackID: id)
}
