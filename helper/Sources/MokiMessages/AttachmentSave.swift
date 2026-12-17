import Foundation

/// What `moki-imessage save` asks for: copies of the named attachments in
/// an output directory, optionally with images converted to JPEG. The pure
/// parser lives here (not in the CLI target) so tests can reach it; the
/// CLI maps `AttachmentSaveParseError` onto its own `ParseError`.
public struct AttachmentSaveOptions: Sendable, Equatable {
    public var ids: [Int64]
    public var outDirectory: String
    public var jpeg: Bool

    public init(ids: [Int64], outDirectory: String, jpeg: Bool = false) {
        self.ids = ids; self.outDirectory = outDirectory; self.jpeg = jpeg
    }
}

public enum AttachmentSaveParseError: Error, Equatable, Sendable {
    case missingValue(String)
    case unknownFlag(String)
    case badValue(flag: String, value: String, hint: String)
    case unexpectedArgument(String)
    case missingArgument(String)

    public var message: String {
        switch self {
        case .missingValue(let s):
            return "flag \"\(s)\" needs a value."
        case .unknownFlag(let s):
            return "unknown flag \"\(s)\"."
        case .badValue(let flag, let value, let hint):
            return "bad value \"\(value)\" for \(flag) (\(hint))."
        case .unexpectedArgument(let s):
            return "unexpected argument \"\(s)\"."
        case .missingArgument(let s):
            return "missing \(s)."
        }
    }
}

/// Parses `save ID... --out DIR [--jpeg]`. Ids are attachment ROWIDs.
public func parseAttachmentSaveOptions(_ args: [String]) throws -> AttachmentSaveOptions {
    var ids: [Int64] = []
    var out: String?
    var jpeg = false
    var i = 0
    while i < args.count {
        let token = args[i]
        switch token {
        case "--jpeg":
            jpeg = true; i += 1
        case "--out":
            guard i + 1 < args.count else { throw AttachmentSaveParseError.missingValue(token) }
            out = args[i + 1]; i += 2
        default:
            if let eq = token.firstIndex(of: "="), token.hasPrefix("--out=") {
                let value = String(token[token.index(after: eq)...])
                guard !value.isEmpty else { throw AttachmentSaveParseError.missingValue("--out") }
                out = value; i += 1; continue
            }
            if token.hasPrefix("-") { throw AttachmentSaveParseError.unknownFlag(token) }
            guard let id = Int64(token), id > 0 else {
                throw AttachmentSaveParseError.badValue(
                    flag: "ID", value: token, hint: "expected a positive integer attachment id")
            }
            ids.append(id); i += 1
        }
    }
    guard !ids.isEmpty else { throw AttachmentSaveParseError.missingArgument("ID...") }
    guard let out, !out.isEmpty else { throw AttachmentSaveParseError.missingArgument("--out DIR") }
    return AttachmentSaveOptions(ids: ids, outDirectory: out, jpeg: jpeg)
}
