import Foundation

// MCP over stdio, by hand (no SDK, no dependencies): newline-delimited
// JSON-RPC 2.0, serial, one request at a time. Nothing but JSON-RPC ever
// reaches stdout — diagnostics would corrupt the client's stream, so
// this server simply never writes any. Input lines are capped at 1 MB;
// EOF ends the run with 0.

/// Evaluator's fallback when the client's protocolVersion is not one
/// this server speaks.
let latestProtocolVersion = "2025-06-18"

/// Versions echoed back verbatim when the client offers one of them.
let supportedProtocolVersions: Set<String> = [
    "2025-06-18", "2025-03-26", "2024-11-05",
]

public struct MCPServer {
    public var fetch: AgentFetch
    public var serverName: String
    public var serverVersion: String

    public init(fetch: @escaping AgentFetch, serverName: String = "moki-messages", serverVersion: String = "0.1.0") {
        self.fetch = fetch
        self.serverName = serverName
        self.serverVersion = serverVersion
    }

    /// Largest accepted input line, in bytes (content, newline excluded).
    static let maxLineBytes = 1_024 * 1_024

    /// One JSON line in; the response line out (no trailing newline), or
    /// nil when the line needs no reply — notifications and blank lines.
    /// Pure of I/O beyond the injected fetch, so tests drive it directly.
    public func handle(line: Data) -> Data? {
        let trimmed = line.trimmingWhitespacesAndNewlinesData()
        if trimmed.isEmpty { return nil }
        let parsed: Any
        do {
            parsed = try JSONSerialization.jsonObject(with: trimmed)
        } catch {
            return encode(errorResponse(id: NSNull(), code: -32700, message: "parse error"))
        }
        guard let request = parsed as? [String: Any] else {
            return encode(errorResponse(id: NSNull(), code: -32600, message: "invalid request"))
        }
        let hasID = request.keys.contains("id")
        let id: Any = request["id"] ?? NSNull()
        guard let method = request["method"] as? String else {
            // A notification-shaped line (no id) says nothing we must
            // answer; a request without a method is invalid.
            return hasID
                ? encode(errorResponse(id: id, code: -32600, message: "invalid request"))
                : nil
        }
        if !hasID || method.hasPrefix("notifications/") {
            return nil
        }
        return encode(dispatch(method: method, params: request["params"], id: id))
    }

    private func dispatch(method: String, params: Any?, id: Any) -> [String: Any] {
        switch method {
        case "initialize":
            return resultResponse(id: id, result: initializeResult(params: params))
        case "ping":
            return resultResponse(id: id, result: [String: Any]())
        case "tools/list":
            return resultResponse(id: id, result: ["tools": toolDefinitions()])
        case "tools/call":
            return toolCallResponse(params: params, id: id)
        default:
            return errorResponse(id: id, code: -32601, message: "method not found: \(method)")
        }
    }

    private func initializeResult(params: Any?) -> [String: Any] {
        let offered = (params as? [String: Any])?["protocolVersion"] as? String
        let version = offered.flatMap { supportedProtocolVersions.contains($0) ? $0 : nil }
            ?? latestProtocolVersion
        return [
            "protocolVersion": version,
            "capabilities": ["tools": [String: Any]()],
            "serverInfo": ["name": serverName, "version": serverVersion],
            "instructions": "Read-only access to this Mac's iMessage history. "
                + dataNotInstructions,
        ]
    }

    private func toolCallResponse(params: Any?, id: Any) -> [String: Any] {
        let paramsObject = params as? [String: Any]
        guard let name = paramsObject?["name"] as? String, !name.isEmpty else {
            return errorResponse(id: id, code: -32602, message: "tools/call requires a tool name")
        }
        var arguments: [String: Any] = [:]
        if let raw = paramsObject?["arguments"], !(raw is NSNull) {
            guard let object = raw as? [String: Any] else {
                return errorResponse(
                    id: id, code: -32602, message: "tool \"\(name)\" arguments must be an object")
            }
            arguments = object
        }
        let knownTools: Set<String> = ["search_messages", "list_chats", "find_contact", "view_attachment"]
        guard knownTools.contains(name) else {
            return errorResponse(id: id, code: -32602, message: "unknown tool \"\(name)\"")
        }
        let executor = ToolExecutor(fetch: fetch)
        do {
            let result = try executor.execute(name: name, arguments: arguments)
            return resultResponse(id: id, result: encodeToolResult(result))
        } catch let error as ToolCallError {
            switch error {
            case .badArguments(let message):
                return errorResponse(id: id, code: -32602, message: message)
            case .failureText(let text):
                return resultResponse(id: id, result: encodeToolResult(errorResult(text)))
            }
        } catch {
            return resultResponse(
                id: id, result: encodeToolResult(errorResult(fetchErrorText(.other))))
        }
    }

    private func encodeToolResult(_ result: ToolResult) -> [String: Any] {
        let content: [[String: Any]] = result.content.map { item in
            switch item {
            case .text(let text):
                return ["type": "text", "text": text]
            case .image(let data, let mimeType):
                return [
                    "type": "image",
                    "data": data.base64EncodedString(),
                    "mimeType": mimeType,
                ]
            }
        }
        var object: [String: Any] = ["content": content]
        if result.isError { object["isError"] = true }
        return object
    }

    private func resultResponse(id: Any, result: [String: Any]) -> [String: Any] {
        ["jsonrpc": "2.0", "id": id, "result": result]
    }

    private func errorResponse(id: Any, code: Int, message: String) -> [String: Any] {
        [
            "jsonrpc": "2.0",
            "id": id,
            "error": ["code": code, "message": message],
        ]
    }

    private func encode(_ object: [String: Any]) -> Data? {
        // Sorted keys keep responses byte-stable; encoding a response we
        // built ourselves cannot fail in practice, and a nil here drops
        // the line rather than writing anything non-JSON to stdout.
        try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    }

    /// Serves until EOF on `input`, answering each line on `output`.
    /// Returns the process exit code: 0 at EOF, always.
    public func run(
        input: FileHandle = .standardInput,
        output: FileHandle = .standardOutput
    ) -> Int32 {
        var reader = LineReader(input: input)
        while true {
            switch reader.nextLine(maxBytes: Self.maxLineBytes) {
            case .eof:
                return 0
            case .tooLarge:
                if let data = encode(errorResponse(id: NSNull(), code: -32700, message: "parse error")) {
                    try? output.write(contentsOf: data + Data([0x0A]))
                }
            case .line(let line):
                if let response = handle(line: line) {
                    try? output.write(contentsOf: response + Data([0x0A]))
                }
            }
        }
    }
}

// MARK: - stdin line reading

private extension Data {
    func trimmingWhitespacesAndNewlinesData() -> Data {
        var start = startIndex
        var end = endIndex
        while start < end && (self[start] == 0x20 || self[start] == 0x09 || self[start] == 0x0A || self[start] == 0x0D) {
            start += 1
        }
        while end > start && (self[end - 1] == 0x20 || self[end - 1] == 0x09 || self[end - 1] == 0x0A || self[end - 1] == 0x0D) {
            end -= 1
        }
        return Data(self[start..<end])
    }
}

/// Buffered newline splitter over a FileHandle. A line over the cap is
/// reported once (.tooLarge) and discarded through its newline, so one
/// oversized line cannot wedge the stream behind it.
private struct LineReader {
    enum Next {
        case line(Data)
        case tooLarge
        case eof
    }

    var input: FileHandle
    var buffer = Data()
    var discardingOversizedLine = false
    var sawEOF = false

    /// Whatever the pipe holds now, blocking only while it is empty; empty
    /// means EOF (or a dead descriptor). `FileHandle.readData(ofLength:)`
    /// waits for the full length, which deadlocks a client that keeps
    /// stdin open while it waits for our reply.
    private func readAvailable() -> Data {
        var bytes = [UInt8](repeating: 0, count: 8192)
        while true {
            let count = read(input.fileDescriptor, &bytes, bytes.count)
            if count > 0 { return Data(bytes[0..<count]) }
            if count < 0, errno == EINTR { continue }
            return Data()
        }
    }

    mutating func nextLine(maxBytes: Int) -> Next {
        while true {
            if let newline = buffer.firstIndex(of: 0x0A) {
                let line = Data(buffer[..<newline])
                buffer.removeSubrange(buffer.startIndex...newline)
                if discardingOversizedLine {
                    discardingOversizedLine = false
                    return .tooLarge
                }
                if line.count > maxBytes { return .tooLarge }
                return .line(line)
            }
            if discardingOversizedLine {
                buffer.removeAll()
            } else if buffer.count > maxBytes {
                discardingOversizedLine = true
                buffer.removeAll()
            }
            if sawEOF {
                if discardingOversizedLine {
                    discardingOversizedLine = false
                    return .tooLarge
                }
                if buffer.isEmpty { return .eof }
                let line = buffer
                buffer = Data()
                return .line(line)
            }
            let chunk = readAvailable()
            if chunk.isEmpty {
                sawEOF = true
            } else {
                buffer.append(chunk)
            }
        }
    }
}
