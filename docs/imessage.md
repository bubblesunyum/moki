# moki-imessage

Read-only command-line reader for local Apple Messages. It searches and lists
what is already on this Mac: no network, no writes, no sending (there is
deliberately no send command).

## Build

```sh
cd helper && swift build -c release --product moki-imessage
```

The binary lands at `helper/.build/release/moki-imessage`.

## Full Disk Access (one-time)

macOS gates `~/Library/Messages/chat.db` and the AddressBook behind Full Disk
Access. If the tool reports access denied: System Settings → Privacy &
Security → Full Disk Access → turn on Claude (add it with + if it's not
listed), then quit and reopen Claude.

1. Open System Settings → Privacy & Security → Full Disk Access.
2. Turn on Claude (add it with + if it's not listed).
3. Quit and reopen Claude, then try again.

## Examples

```sh
# Newest 50 messages with Sam, shown oldest first
moki-imessage search --person Sam

# Keyword search in a date range (both bounds inclusive, local time)
moki-imessage search --keyword "cabin" --since 2026-11-01 --until 2026-12-01

# A group chat, including tapbacks, as JSON
moki-imessage search --chat "Climbing crew" --groups --reactions --json

# Recent chats
moki-imessage chats --limit 10

# Who is "Sam" in the AddressBook
moki-imessage contacts Sam

# Readiness check (exit 0 means chat.db is readable)
moki-imessage doctor

# Fixtures instead of the real libraries
moki-imessage --db /tmp/fixture/chat.db --contacts-dir /tmp/fixture/AB search --json
```

`search` returns the newest N matches (default 50) and prints those N oldest
first (chronological) — plain output and `--json` alike. Dates passed with
`--since`/`--until` are calendar days in the local time zone.

If Messages has chat.db busy, `search` and `chats` read an immutable snapshot
instead and print one stderr note that the newest unsynced messages may be
missing (`doctor` reports the fallback as `immutable fallback: yes`). If
contacts are unreadable, `search` and `chats` print one stderr warning and
show raw handles instead of names; `contacts NAME` exits 2 with the Full Disk
Access fix above.

## Read-only guarantee

- The database is opened `mode=ro` with `query_only=1`; if that open fails the
  tool retries once with `immutable=1` and `doctor` reports it. It is never
  opened writable, and the tool never writes any file.
- The `moki-imessage` target has no package dependencies and no networking
  APIs: no URLSession, Network, sockets, or child processes.
- Message text is only ever printed as the command's requested output, never
  to logs or diagnostics.
