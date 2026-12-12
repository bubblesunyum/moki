import Foundation
import Security
import MokiMessages

// Peer verification for moki-messages-agent: proves the connected client is
// the codesigned moki-imessage CLI before any request is read.
//
// The caller passes the expected client requirement text, read once from the
// agent app's Info.plist (`AgentWire.clientRequirementInfoKey`) at startup.
// That key is written at install time and covered by the app's signature and
// its Full Disk Access grant, so it cannot be altered without breaking both.
// This verifier never touches Bundle.main and has no dev-bypass parameter:
// the insecure dev bypass lives only at the call site in main.swift, which
// skips the signing check only when started with `--socket` plus
// `--insecure-dev-allow-any-client` AND the bundle has no requirement key.
enum PeerVerifier {
    static func isTrustedClient(fd: Int32, requirementText: String) -> Bool {
        guard let token = UnixSocket.peerAuditToken(fd: fd) else { return false }
        let tokenData = withUnsafeBytes(of: token) { Data($0) }
        var guest: SecCode?
        let attributes = [kSecGuestAttributeAudit as String: tokenData] as CFDictionary
        guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &guest) == errSecSuccess,
              let guest
        else {
            return false
        }
        var requirement: SecRequirement?
        guard SecRequirementCreateWithString(requirementText as CFString, [], &requirement)
            == errSecSuccess, let requirement
        else {
            return false
        }
        // Strict validation: fail closed on any chain or revocation problem
        // rather than accepting a merely well-formed signature.
        let flags = SecCSFlags(rawValue: UInt32(kSecCSStrictValidate))
        return SecCodeCheckValidity(guest, flags, requirement) == errSecSuccess
    }
}
