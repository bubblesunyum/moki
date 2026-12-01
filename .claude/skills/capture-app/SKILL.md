---
name: capture-app
description: Screenshot the real Moki app (Electron + helper) for verification or a review packet, including on fixture mail. Use when you need to see what a change actually renders.
---

# Capture the running app

The app photographs its own page, so this works with the display locked or
asleep (OS screen capture does not).

**A scripted run never shows its window.** A capture keeps the window hidden:
the renderer still paints while initially hidden, so the PNG is the same page,
and nothing appears on screen or takes the focus — safe to run while the user
is working in another app. `MOKI_VISIBLE=1` puts a capture back on screen
(without activating Moki) when you want to watch it by eye; a plain
`pnpm dev` shows the window inactively too. The capture log reports both
states:

```
[capture] wrote …/app.png (window focused: false, visible: false)
```

```bash
pkill -f "/dev/moki/node_modules/.pnpm/electron"; pkill -f electron-vite   # stale instances
MOKI_FIXTURES=1 MOKI_CAPTURE=$PWD/.tmp/app.png MOKI_CAPTURE_QUIT=1 \
  MOKI_CAPTURE_DELAY=4000 pnpm --filter moki-desktop dev > .tmp/dev.log 2>&1
grep capture .tmp/dev.log        # "[capture] wrote …"
```

Prefix the base command with `MOKI_THREAD=<id>` to open that thread
instead of the first row (fixture `f3` is the 3-message Priya dinner
thread), `MOKI_SEGMENT=<source>` for that Messages segment
(`Text` shows the Coming soon state), or `MOKI_LENS=docs` plus
`MOKI_TAB=<all|notion|craft|drive>` for that Docs list — its popover
opens on load (composes with `MOKI_DOC=<row id>` to pin the preview).
All compose; unknown values warn and keep the defaults.

- `MOKI_SCROLL_TO=<test id>` — scroll that `data-testid` into view (tall
  lenses; the Docs sections below the fold, or a feed section row).
- `MOKI_FEED_PAGES=<n>` — fetch that many feed pages on load, so
  below-the-fold feed states exist to scroll to (the compact strip only
  appears once enough threads have arrived; compose with
  `MOKI_SCROLL_TO=feed-compact-row-<section index>`). Unknown values warn
  and keep one page.
- `MOKI_FEED_STATUS=<address>` — fake that account as unreachable and open
  the toolbar status popover at rest, so a capture can pin the popover's
  surface without scripting a click (e.g. `MOKI_FEED_STATUS=work@example.com`).
- `MOKI_DAY_PEEK=<https url>` — open the Day web tile's Peek on that URL at
  rest, so a capture can pin the shared peek surface (unknown or unsafe
  values stay shut — a peek must never load them).
- `MOKI_FEED_PEEK=<thread id>` — open that feed thread in the same shared
  peek overlay at rest, exactly like a card click (composes with
  `MOKI_LENS=feed`; unknown ids warn and stay shut, never a blank pane).
- `MOKI_ATLAS_DETAIL=<row id>` — open that Atlas tile's detail at rest,
  exactly like a tile click (composes with `MOKI_LENS=atlas`; unknown ids
  warn and stay shut).
- `MOKI_ATLAS_HOVER=<row id>` — light that Atlas tile's dependency chain
  at rest, exactly like a hover (composes with `MOKI_LENS=atlas`; unknown
  ids warn and stay unlit).
- `MOKI_ATLAS_AREA=<area name>` — open that Atlas area at rest, exactly
  like an area click (composes with `MOKI_LENS=atlas`; unknown names warn
  and stay shut).
- `MOKI_FIXTURES=1` — canned mail and accounts, no network, no sign-in, no
  macOS consent prompt. Drop it to see real Gmail.
- `MOKI_VISIBLE=1` — watch a capture on screen instead of hidden; overrides
  `MOKI_CAPTURE`. The window shows without activating Moki.
- `MOKI_THREAD=<id>` — select that thread instead of the first row, e.g.
  `MOKI_THREAD=f3` opens the 3-message Priya dinner thread on fixture mail.
  Unknown ids warn in the console and keep the first-row default — never a
  blank pane.
- `MOKI_SEGMENT=<source>` — open that Messages segment (`Email`, `Text`,
  `Slack`, `Discord`, `All`; case-insensitive). `MOKI_SEGMENT=Text` shows
  the Text "Coming soon" state. Unknown values warn and keep Email.
- `MOKI_TAB=<all|notion|craft|drive>` — select that Docs list and open
  its popover (`MOKI_LENS=docs`). Unknown values warn and keep All
  (still opened).
- `MOKI_PIN=<row id[,row id…]>` — pin those Docs rows (to the sidebar
  pop-out and the top grids) once sections arrive, so captures show the
  pin features. Unknown ids warn and are skipped. Composes with
  `MOKI_LENS=docs` and `MOKI_TAB`.
- `MOKI_SIDEBAR=<1|0>` / `MOKI_INSPECTOR=<1|0>` — force the panel state
  for the capture. The stored panel flags persist across runs on the
  pinned dev origin; use these so residue never decides what a screenshot
  shows (junk values warn and the stored flag stands).
- Unset vars behave exactly as today (first row + Email).
- The capture is the page only: native traffic lights are not in it.
- For a review packet, copy the PNG to `/tmp/mok-<name>.png`; the packet's
  Captures section picks up `mok-*.png`.
- Without `MOKI_CAPTURE_QUIT=1` the app stays open; kill it when done —
  leftover instances pile up and hold the helper.
