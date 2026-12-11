import Foundation

// MARK: - File secret store
//
// Production home for helper-held secrets: one owner-only (0600) JSON file
// in Application Support, keyed by service + account. Not the Keychain on
// purpose — a legacy login-keychain ACL trusts the creating binary's code
// signature, and a dev rebuild ad-hoc re-signs moki-helper, so every
// `pnpm dev` was a "new app" and "Always Allow" never stuck (same reason
// the Google token and Craft connection files exist, ccp-1be9).
//
// Migration: the first read of a key the file lacks tries the legacy store
// (the Keychain) once; a hit moves into the file and is deleted from the
// Keychain. Either way the key is recorded as checked, so the Keychain is
// never consulted for it again — at most one last prompt per item.
// Secrets never reach logs; failures throw `KeychainError` with a generic
// message.

/// What the file holds. `legacyChecked` lists the keys already migrated
/// (or found absent) so a later launch never touches the Keychain for them.
struct SecretFileContents: Codable, Sendable, Equatable {
    var secrets: [String: [String: String]] = [:]
    var legacyChecked: [String: [String]] = [:]

    func secret(service: String, account: String) -> String? {
        secrets[service]?[account]
    }

    func isChecked(service: String, account: String) -> Bool {
        legacyChecked[service]?.contains(account) ?? false
    }

    mutating func markChecked(service: String, account: String) {
        guard !isChecked(service: service, account: account) else { return }
        legacyChecked[service, default: []].append(account)
    }
}

public final class FileSecretStore: SecretStoring, @unchecked Sendable {
    /// One lock for every instance: services built with default arguments
    /// each make their own store, and they all share one file.
    private static let lock = NSLock()

    public let fileURL: URL
    private let legacy: (any SecretStoring)?

    /// Production defaults: the real file and the login Keychain as the
    /// one-time migration source. Tests pass a temp file and an
    /// `InMemorySecretStore` (or nil) — never the real Keychain.
    public init(
        fileURL: URL = FileSecretStore.productionURL(),
        legacy: (any SecretStoring)? = KeychainSecretStore()
    ) {
        self.fileURL = fileURL
        self.legacy = legacy
    }

    /// `~/Library/Application Support/Moki/secrets.json`.
    public static func productionURL(
        homeDirectoryURL: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> URL {
        homeDirectoryURL.appendingPathComponent("Library/Application Support/Moki/secrets.json")
    }

    public func read(service: String, account: String) -> String? {
        Self.lock.withLock {
            var contents = load()
            if let secret = contents.secret(service: service, account: account), !secret.isEmpty {
                return secret
            }
            guard let legacy, !contents.isChecked(service: service, account: account) else {
                return nil
            }
            let migrated = legacy.read(service: service, account: account)
            if let migrated, !migrated.isEmpty {
                contents.secrets[service, default: [:]][account] = migrated
            }
            contents.markChecked(service: service, account: account)
            // Only drop the Keychain copy once the file holds it.
            guard (try? save(contents)) != nil else { return migrated }
            if migrated != nil {
                try? legacy.delete(service: service, account: account)
            }
            return migrated
        }
    }

    public func write(_ secret: String, service: String, account: String) throws {
        guard !secret.isEmpty else {
            throw KeychainError("Cannot store an empty secret.")
        }
        try Self.lock.withLock {
            var contents = load()
            contents.secrets[service, default: [:]][account] = secret
            // A fresh write supersedes any Keychain copy; leave it for the
            // sign-out sweep rather than reading (and prompting) here.
            try save(contents)
        }
    }

    /// Removes the file entry and, for a key never migrated, any lingering
    /// Keychain item too — sign-out must leave no stale grant behind.
    /// Missing entries succeed.
    public func delete(service: String, account: String) throws {
        try Self.lock.withLock {
            var contents = load()
            let hadEntry = contents.secrets[service]?.removeValue(forKey: account) != nil
            if contents.secrets[service]?.isEmpty == true {
                contents.secrets.removeValue(forKey: service)
            }
            let needsSweep = legacy != nil && !contents.isChecked(service: service, account: account)
            if needsSweep {
                try? legacy?.delete(service: service, account: account)
                contents.markChecked(service: service, account: account)
            }
            if hadEntry || needsSweep {
                try save(contents)
            }
        }
    }

    // MARK: File I/O (call with the lock held)

    /// Missing, empty or corrupt files read as empty; the next save heals.
    private func load() -> SecretFileContents {
        guard let data = try? Data(contentsOf: fileURL), !data.isEmpty,
            let contents = try? JSONDecoder().decode(SecretFileContents.self, from: data)
        else { return SecretFileContents() }
        return contents
    }

    /// Atomic and owner-only from the first byte: the temp file is created
    /// 0600, then renamed over the target.
    private func save(_ contents: SecretFileContents) throws {
        let manager = FileManager.default
        let directory = fileURL.deletingLastPathComponent()
        do {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            throw KeychainError("Could not create the secrets folder.")
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(contents) else {
            throw KeychainError("Could not encode secrets.")
        }
        let tempURL = directory.appendingPathComponent(".secrets-\(UUID().uuidString).tmp")
        let fd = open(tempURL.path, O_WRONLY | O_CREAT | O_EXCL, 0o600)
        guard fd >= 0 else { throw KeychainError("Could not save secret.") }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        do {
            try handle.write(contentsOf: data)
            try handle.synchronize()
            try handle.close()
        } catch {
            try? manager.removeItem(at: tempURL)
            throw KeychainError("Could not save secret.")
        }
        guard rename(tempURL.path, fileURL.path) == 0 else {
            try? manager.removeItem(at: tempURL)
            throw KeychainError("Could not save secret.")
        }
    }
}
