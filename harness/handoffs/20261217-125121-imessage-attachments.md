# iMessage attachments (mok-9vb)

`moki-imessage search --attachments` lists messages that carry files, with attachment ids; `moki-imessage save ID... --out DIR [--jpeg]` writes copies. The agent (the only Full Disk Access holder) serves bytes by attachment id and never takes a path; the CLI writes the copies and converts images, so image data is never parsed in the agent.

Installed on this Mac and proved on six real photos; the Full Disk Access grant survived the reinstall.

Use --jpeg when a model has to look at the picture: HEIC becomes JPEG, 2048 px at most, GPS dropped.

Open: reaching this from the rest of Claude is bubbles's call (desktop extension on the Mac, or a public endpoint). Nothing is exposed beyond the Mac. The CLI-side save loop has no unit tests yet; a bead is filed.
