import Foundation
import Testing

@testable import MokiHelperCore

/// `FileSecretStore` against a temp dir. The legacy Keychain is stood in by
/// an `InMemorySecretStore` — the real Keychain is never touched.
@Suite
struct FileSecretStoreTests {
    private let service = MokiKeychainIDs.service
    private let account = MokiKeychainIDs.notionTokenAccount

    private func makeTempFile() -> (URL, URL) {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("moki-secrets-\(UUID().uuidString)")
        return (dir, dir.appendingPathComponent("nested/Moki/secrets.json"))
    }

    @Test func roundTripCreatesOwnerOnlyFile() throws {
        let (dir, file) = makeTempFile()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = FileSecretStore(fileURL: file, legacy: nil)

        try store.write("secret-a", service: service, account: account)
        #expect(store.read(service: service, account: account) == "secret-a")
        try store.write("secret-b", service: service, account: account)
        #expect(FileSecretStore(fileURL: file, legacy: nil)
            .read(service: service, account: account) == "secret-b")

        let attrs = try FileManager.default.attributesOfItem(atPath: file.path)
        #expect((attrs[.posixPermissions] as? NSNumber)?.intValue == 0o600)
        // No temp files left beside it.
        let siblings = try FileManager.default.contentsOfDirectory(
            atPath: file.deletingLastPathComponent().path)
        #expect(siblings == ["secrets.json"])
    }

    @Test func emptySecretIsRejected() {
        let (dir, file) = makeTempFile()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = FileSecretStore(fileURL: file, legacy: nil)
        #expect(throws: KeychainError.self) {
            try store.write("", service: service, account: account)
        }
    }

    @Test func deleteRemovesOnlyThatAccount() throws {
        let (dir, file) = makeTempFile()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = FileSecretStore(fileURL: file, legacy: nil)
        try store.write("a", service: service, account: account)
        try store.write("b", service: service, account: MokiKeychainIDs.notionMCPGrantAccount)

        try store.delete(service: service, account: account)
        #expect(store.read(service: service, account: account) == nil)
        #expect(store.read(service: service, account: MokiKeychainIDs.notionMCPGrantAccount) == "b")
        // Deleting what is not there succeeds.
        try store.delete(service: service, account: account)
    }

    @Test func missingOrCorruptFileReadsEmpty() throws {
        let (dir, file) = makeTempFile()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = FileSecretStore(fileURL: file, legacy: nil)
        #expect(store.read(service: service, account: account) == nil)
        try store.delete(service: service, account: account)
        #expect(!FileManager.default.fileExists(atPath: file.path))

        try FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("not json".utf8).write(to: file)
        #expect(store.read(service: service, account: account) == nil)
        try store.write("healed", service: service, account: account)
        #expect(store.read(service: service, account: account) == "healed")
    }

    @Test func migratesFromLegacyOnceAndDeletesIt() throws {
        let (dir, file) = makeTempFile()
        defer { try? FileManager.default.removeItem(at: dir) }
        let legacy = InMemorySecretStore()
        try legacy.write("from-keychain", service: service, account: account)
        let store = FileSecretStore(fileURL: file, legacy: legacy)

        #expect(store.read(service: service, account: account) == "from-keychain")
        #expect(legacy.read(service: service, account: account) == nil)
        // A later process reads the file, not the legacy store.
        #expect(FileSecretStore(fileURL: file, legacy: nil)
            .read(service: service, account: account) == "from-keychain")
    }

    @Test func absentLegacyItemIsCheckedOnlyOnce() throws {
        let (dir, file) = makeTempFile()
        defer { try? FileManager.default.removeItem(at: dir) }
        let legacy = InMemorySecretStore()
        let store = FileSecretStore(fileURL: file, legacy: legacy)

        #expect(store.read(service: service, account: account) == nil)
        // An item appearing later in the Keychain is never consulted again.
        try legacy.write("late", service: service, account: account)
        #expect(store.read(service: service, account: account) == nil)
        #expect(legacy.read(service: service, account: account) == "late")
    }

    @Test func deleteSweepsUnmigratedLegacyItem() throws {
        let (dir, file) = makeTempFile()
        defer { try? FileManager.default.removeItem(at: dir) }
        let legacy = InMemorySecretStore()
        try legacy.write("stale", service: service, account: "craft-mcp-oauth-token")
        let store = FileSecretStore(fileURL: file, legacy: legacy)

        craftClearOAuthMaterial(secrets: store)
        #expect(legacy.read(service: service, account: "craft-mcp-oauth-token") == nil)
        #expect(store.read(service: service, account: "craft-mcp-oauth-token") == nil)
    }
}
