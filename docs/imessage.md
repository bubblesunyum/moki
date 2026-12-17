# moki-imessage

Read-only command-line reader for local Apple Messages. It searches and lists
what is already on this Mac: no network, no sending (there is deliberately
no send command), and the agent never writes anything. The one exception is
`save`, where the CLI writes copies of attachments you ask for, where you
ask for them (below).

## Architecture: the CLI never reads your messages itself

`moki-imessage` never opens `~/Library/Messages/chat.db` or the AddressBook
in normal use. Every command builds a query and asks the **Moki Messages
Agent** — a small signed app that is the only thing holding Full Disk Access
— over a Unix-domain socket. Least privilege in practice: Claude, Terminal,
and the CLI itself are never granted access to your messages; only the agent
app is.

- Install: `scripts/imessage-agent install`. This signs the CLI, installs the
  agent app to `~/Applications/Moki Messages Agent.app`, and loads its
  launchd job.
- The CLI reaches the agent at
  `~/Library/Application Support/Moki/messages-agent.sock`
  (override with `--socket PATH`). The socket file is mode `0600` inside a
  `0700` directory, so only your user can connect; there is no network port.
  launchd starts the agent on demand the first time the CLI connects, and the
  agent exits after 30 s idle.
- While it runs (up to 30 s idle) the agent keeps `chat.db` and the parsed
  contacts open, so follow-up requests skip the reopen and the contact reload.
  New messages show up without a reopen. It reloads contacts when any
  `AddressBook-v22.abcddb` (or its `-wal`) changes, and reopens `chat.db` if
  the file is replaced or a query fails.
- The agent only answers a client running as the same user whose binary
  satisfies the code-signing requirement baked into the agent at install
  time (expected identifier `com.moki.imessage`, installed and signed at
  `~/.local/bin/moki-imessage`).
- Residual risk, stated plainly: any program running as you that can run the
  signed CLI can query your messages through it, read-only, and can save
  copies of attachments to a folder of its choosing.
- Attachments are named by their database id only: the agent serves their
  metadata and bytes, rejecting files outside `~/Library/Messages/
  Attachments`; a client can never name a path. The CLI, which holds no
  special access, writes the copies and does any image conversion, so
  untrusted image data is never parsed in the agent process.

## Full Disk Access (one-time, for the agent only)

If the agent reports it can't read Messages yet:

1. Open System Settings → Privacy & Security → Full Disk Access.
2. Turn on **"Moki Messages Agent"** (add `~/Applications/Moki Messages
   Agent.app` with `+` if it's not listed).
3. No restart needed — try the command again.

Never grant Full Disk Access to Claude or Terminal for this; they don't need
it.

## Uninstall

`scripts/imessage-agent uninstall`. This unloads the launchd job
(`com.moki.messages-agent`), removes the agent app and the socket directory,
and leaves your messages untouched.

## Build

```sh
cd helper && swift build -c release --product moki-imessage
```

The binary lands at `helper/.build/release/moki-imessage`.

## Examples

`--person` picks one contact: an exact full name first, then first- or last-name prefixes, then nickname or organization; if one person is stored on several contact cards, their cards are combined; if several different people match it fails and lists their names so you can use a fuller name. `contacts NAME` lists every match, best first.

```sh
# Newest 50 messages with Sam, shown oldest first
moki-imessage search --person Sam

# Keyword search in a date range (both bounds inclusive, local time)
moki-imessage search --keyword "cabin" --since 2026-11-01 --until 2026-12-01

# A group chat, including tapbacks, as JSON
moki-imessage search --chat "Climbing crew" --groups --reactions --json

# Only messages with attachments, each listed under its line. An attachment
# that is not on this Mac is marked "(not on this Mac)"; --json always
# carries the attachments (id, name, type, size, availability) and applies
# the same filter when --attachments is given.
moki-imessage search --person Sam --attachments

# Copy attachments 412 and 413 to a folder (created 0700 if missing).
# Files land as "<id>-<name>", mode 0600, and are never overwritten:
# if the name is taken, that id fails and the exit code is 1.
moki-imessage save 412 413 --out ~/Pictures/from-messages

# Same, converting images (HEIC and friends) to JPEG: longest side
# 2048 px, orientation applied, metadata such as GPS dropped.
# Non-images are saved unchanged.
moki-imessage save 412 --out ~/Pictures/from-messages --jpeg

# Recent chats
moki-imessage chats --limit 10

# Who is "Sam" in the AddressBook
moki-imessage contacts Sam

# Readiness check (exit 0 means the agent answered and chat.db is readable)
moki-imessage doctor

# Talk to an agent socket somewhere else
moki-imessage --socket /tmp/messages-agent.sock doctor

# Fixtures instead of the real libraries (direct in-process mode, no agent)
moki-imessage --db /tmp/fixture/chat.db --contacts-dir /tmp/fixture/AB search --json
```

`search` returns the newest N matches (default 50) and prints those N oldest
first (chronological) — plain output and `--json` alike. Dates passed with
`--since`/`--until` are calendar days in the local time zone.

If Messages has chat.db busy, `search` and `chats` read an immutable snapshot
instead and print one stderr note that the newest unsynced messages may be
missing (`doctor` reports the fallback as `immutable fallback: yes`). If
contacts are unreadable, `search` and `chats` show raw handles instead of
names; `contacts NAME` with no match exits 1, and a denied AddressBook exits 2
with the Full Disk Access fix above. `doctor` never prints message text.

Exit codes: 0 ok · 1 failed (or no contact match) · 2 Full Disk Access needed
· 3 agent not installed · 4 client rejected · 64 bad usage.

## Profiling

`moki-imessage profile` takes the same options as `search` (plus `--plans`) and
runs the same search, but prints only where the time went: total time, result
and decoded-row counts, per-phase timings (slowest first), the ten slowest
query arms (`--plans` adds each one's query plan), and schema facts (approximate
table sizes, indexes, journal mode, page size, db and WAL size). `--json` prints
`{"roundTripMilliseconds": …, "profile": {…}}`. It shows no message text, names
or handles; arm labels carry chat ROWIDs only.

Over the socket the first line is
`round trip 1,512 ms · agent 679 ms · transport+startup 833 ms`: the CLI's wall
time around the request, the agent's own total, and the difference (connect,
signing check, launchd starting the agent, JSON both ways). Direct mode prints
no such line (there is no transport); its JSON still reports the wall time of
the in-process call.

Resource phases show whether the agent's warm state was used:

- `agent.startup`: agent process start to its first connection being ready;
  nonzero only on the request that found the agent freshly launched, 0 after.
  It sits outside the total and its share is not shown. Absent in direct mode.
- counters `cache.hit` and `cache.miss`: how many of the two resources
  (contacts, database) were served warm. All misses is a cold agent; all hits
  a fully warm one. Counters print in their own block after the phases.
- `contacts.load` and `database.open`: the time to validate or load them
  (about 0 ms when warm), with count 0 when served from cache; otherwise the
  contacts parsed and 1 connection opened.

## Direct `--db` mode (fixtures and development)

Passing `--db PATH` (and optionally `--contacts-dir PATH`) answers the request
in-process through the same request handling the agent uses, instead of
talking to the agent over the socket. It exists for fixture databases and
development — not for dodging Full Disk Access on real data.

## Read-only guarantee

- The database is opened `mode=ro` with `query_only=1`; if that open fails the
  agent retries once with `immutable=1` and `doctor` reports it. It is never
  opened writable, and nothing under `~/Library/Messages` is ever written or
  deleted — the agent opens attachment files read-only as well.
- `save` is the one writing command, and it writes only outside Messages:
  the copies named on its command line, into the `--out` directory it is
  given. Files are created once (`O_EXCL`, mode `0600`, directory `0700`)
  and never overwritten; a failure mid-save deletes the partial file.
- The `moki-imessage` target has no package dependencies and no networking
  APIs: no URLSession, Network, sockets to the network, or child processes.
  Its only IPC is the Unix-domain socket to the agent. (ImageIO runs in the
  CLI for `save --jpeg`; the agent never parses image data.)
- Message text is only ever printed as the command's requested output, never
  to logs or diagnostics. Attachment failures likewise report a fixed
  string — no path or file name from the database is ever echoed.
