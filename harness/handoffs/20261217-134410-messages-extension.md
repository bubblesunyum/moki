# iMessage in Claude on the Mac (mok-3gr)

`moki-imessage mcp` is a read-only MCP server over stdio: search messages, list chats, find a contact, view an attachment. No save, write or send tool, no port, no network. `scripts/imessage-agent extension` packs the installed signed CLI into `helper/.build/moki-messages.mcpb` for the Claude desktop app. The agent is still the only Full Disk Access holder.

Order matters: `scripts/imessage-agent install`, then `extension`, because the bundle carries the installed CLI.

Proved with the binary unzipped from the bundle, against the real agent, with stdin held open: chats, search and three photos came back. Not proved: the install inside Claude itself. That click is bubbles's.

Trap: `FileHandle.readData(ofLength:)` waits for the full length on a pipe, so a stdio server built on it never answers a live client. Tests that close the pipe first do not catch it.

Scope: bubbles chose Claude on the Mac only. Nothing off the Mac is approved.
