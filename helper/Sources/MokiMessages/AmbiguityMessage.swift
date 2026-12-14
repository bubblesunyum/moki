import Foundation

/// stderr lines for an ambiguous --person query: the header, then each
/// candidate display name indented two spaces. `candidates` is the
/// ambiguousPerson failure message (one name per line). Names only, never
/// handles.
public func ambiguousPersonLines(query: String, candidates: String) -> [String] {
    let names = candidates.split(separator: "\n").map(String.init)
    return ["moki-imessage: \"\(query)\" matches several contacts — use a fuller name:"]
        + names.map { "  \($0)" }
}
