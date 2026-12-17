import Foundation

// Chunked attachment transfer, shared by `save` (streaming to disk) and
// the MCP `view_attachment` tool (collecting in memory). The loop owns
// the offset arithmetic and the size-stability check; what a chunk fetch
// does (socket, in-process handler) and where bytes go (file sink, memory)
// stay with the caller, so errors keep each caller's own wording.

public enum AttachmentFetchError: Error, Equatable, Sendable {
    /// The attachment's size or the chunk offsets moved mid-transfer:
    /// the bytes seen so far are not one file, so they are not used.
    case changedSize
}

/// Fetches one attachment chunk by chunk, calling `onChunk` for each in
/// order (the last call carries empty data at end of file), and returns
/// the total byte count seen. `fetch` names chunks by (id, offset,
/// length) and throws its own errors; a chunk whose size or offset
/// disagrees with the first chunk throws `.changedSize`.
public func forEachAttachmentChunk(
    id: Int64,
    chunkLength: Int = 4 * 1024 * 1024,
    fetch: (_ id: Int64, _ offset: Int64, _ length: Int) throws -> AttachmentChunk,
    onChunk: (_ info: AttachmentInfo, _ data: Data) throws -> Void
) throws -> Int64 {
    let length = min(AgentWire.maxAttachmentChunkBytes, max(1, chunkLength))
    var totalBytes: Int64?
    var written: Int64 = 0
    var offset: Int64 = 0
    while true {
        let chunk = try fetch(id, offset, length)
        if totalBytes == nil { totalBytes = chunk.info.byteCount }
        guard chunk.info.byteCount == totalBytes, chunk.offset == offset else {
            throw AttachmentFetchError.changedSize
        }
        try onChunk(chunk.info, chunk.data)
        written += Int64(chunk.data.count)
        if chunk.data.isEmpty { break }
        offset += Int64(chunk.data.count)
        if offset > totalBytes! {
            throw AttachmentFetchError.changedSize
        }
    }
    return written
}
