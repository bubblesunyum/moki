# Web guest lifecycle (mok-mxp, mok-bgc)

Hidden docs-pool webview guests now freeze 30 s after they are hidden (CDP Page.setWebLifecycleState via webContents.debugger, main/guestLifecycle.ts) and resume on show; live-tier origins (protocol LIVE_GUEST_ORIGINS: Gmail, Google Calendar, Slack, Messages, WhatsApp, Discord) never freeze, audible guests defer. Renderer reports visibility per guest with renderer/src/web/useGuestLifecycle — the hook future sidebar browser tabs should call.

Measured on Electron 45 (scratch probe): CSS visibility:hidden on a <webview> already makes the guest document hidden and throttles timers to ~1/s; freeze stops JS entirely, no reload; CSS show + 'active' restores visible in either order.

Note: the first cut of this work was swept into d3c3a4b (the moki-imessage profile commit) by a concurrent session; this commit carries the review fixes.
Open on demand already held (pool mounts on pick). Full sleep/restore (close + navigationHistory.restore) intentionally not built.
