import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { getBridge } from '../../rpc/bridge'
import { ContextMenu, Icon, QuietState, Text, type ContextMenuItem } from '../../ui'
import { WebPeek } from '../day/widgets/WebPeek'
import { useGuestLifecycle } from '../day/widgets/useGuestLifecycle'
import { useSandboxedWebview, useWebviewContextMenu, useWebviewPopup } from '../day/widgets/useWebviewGuest'
import { hostOf, isSecureUrl, originOf, WEBVIEW_GUEST_ATTRS } from '../day/widgets/webviewShared'
import { activatePoolEntry, GUEST_POOL_CAP } from './guestPool'
import { isWarmHopOrigin } from './warmHop'
import type { DocItem } from '../../../../../../../packages/protocol/src/index'

/* Right-pane preview: the picked doc loads in a pool of hardened guests
 * (same persist:moki-websites session as the Day tile and Peek, so a
 * sign-in started anywhere finishes logged in) with no always-visible
 * chrome — the Back / Forward / Reload / Open in browser actions live on
 * a right-click context menu instead. Guest right-clicks arrive over
 * `web.contextMenu` carrying their guestId (guest input never reaches
 * the DOM); chrome right-clicks on the frame toggle through the wrapper
 * below. The menu only opens for the ACTIVE pane guest (a Peek's guest
 * is a different id and is ignored). The pool is keyed by app origin:
 * up to GUEST_POOL_CAP guests stay attached and stacked, the active
 * origin's guest visible and the rest hidden with visibility (never
 * display:none, never detached — Electron guests must not resize/reload
 * churn, and hidden guests keep their session state alive). A pick whose
 * origin is already pooled reactivates that guest with no reload; a pick
 * whose origin is not pooled mounts a fresh guest exactly as the old
 * single guest did, and the LRU tail past the cap unmounts. A same-app
 * pick keeps its origin's live guest for apps verified to route in-page
 * (WARM_HOP_ORIGINS) and hops without reloading, while any other pick —
 * cross-app or same-app — commits src as a real load. Auth redirects
 * inside a pane follow along and retitle it; popups (OAuth windows,
 * target=_blank) open as a Peek over the shell. */

interface PooledGuestEntry {
  /* Pool key: the app origin this guest belongs to. React keys the
   * element on it, so the element — and the page inside — survives every
   * reactivation untouched; only a fresh mount or an eviction moves it. */
  origin: string
  /* This guest's src prop, committed on user intent only — never on
   * guest navigations, which would reload the page out from under
   * itself. Frozen per origin exactly like the old single committedSrc,
   * except each pooled guest owns its own. */
  committedSrc: string
  /* Where this guest actually is: every validated navigation (full or
   * in-page) and every cold commit adopts it, and picks never clear it.
   * The hop effect compares picks against this, so reselecting the doc
   * a warm hop landed on hops back instead of stranding the overlay over
   * the wrong page (mok-tlq; the strand itself was mok-ic6's). */
  liveUrl: string
  /* What the chrome shows for this guest: the wanted URL while a pick
   * or Expand is in flight, the landing URL once navigations report in.
   * Always truthy once the entry exists, so the menu head and Open in
   * browser never render stale. */
  current: string
  /* Load-state gate for the overlay: false from the same commit that
   * mounts the guest (no post-paint lag, no white flash) or that routes
   * it somewhere new, true once the guest's dom-ready — or the hop's
   * own in-page navigation — reports the wanted page painted. A pooled
   * guest reactivated onto the page it already shows keeps its true. */
  ready: boolean
}

/* Imperative seams of one pooled guest, registered by the child that
 * owns the hook so the pane can drive whichever guest is active. */
interface GuestHandle {
  go(where: 'back' | 'forward' | 'reload'): void
  routeInPage(url: string): Promise<void>
  isOwnGuest(id: unknown): boolean
}

/* DOM-stable render order for the guest stack: the pool STATE stays LRU
 * (eviction reads it), but what React renders must never reorder — array
 * order is reconciliation order, and moving a live webview node churns
 * the guest's compositing (the pane-switch flicker, mok-gzm). One shared
 * comparator so any second sorted render of the pool cannot drift from
 * this one. */
const byOrigin = (a: PooledGuestEntry, b: PooledGuestEntry): number =>
  a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0

/* One pooled guest: its own sandboxed hook bound to its own element, so
 * navigations, readiness and in-page events report per origin. The pane
 * owns the entry state; this child only wires the element and registers
 * its handle. The testid rides the active guest alone — hidden guests
 * keep a sibling testid — so single-frame queries keep meaning "the
 * page the pane is showing", and pool tests address guests by origin. */
function PooledGuest({
  entry,
  visible,
  onEvent,
  register
}: {
  entry: PooledGuestEntry
  visible: boolean
  onEvent(origin: string, kind: 'navigate' | 'ready' | 'inpage', url?: string): void
  register(origin: string, handle: GuestHandle | null): void
}): React.JSX.Element {
  const origin = entry.origin
  const { setView, go, isOwnGuest, getGuestId, routeInPage } = useSandboxedWebview({
    onNavigate: (url) => onEvent(origin, 'navigate', url),
    onReady: () => onEvent(origin, 'ready'),
    onInPage: (url) => onEvent(origin, 'inpage', url)
  })
  /* Pooled visibility: the active origin's guest reports visible, every
   * other attached guest reports hidden — so main freezes hidden
   * standard-tier guests and keeps live-tier ones running. Readiness is
   * the entry's own gate (born unready, lifted on dom-ready). */
  useGuestLifecycle({ getGuestId, visible, url: entry.liveUrl, ready: entry.ready })
  useEffect(() => {
    register(origin, { go, routeInPage, isOwnGuest })
    return () => {
      register(origin, null)
    }
  }, [origin, go, routeInPage, isOwnGuest, register])
  return createElement('webview', {
    ref: setView,
    className: visible
      ? 'moki-docs-preview-frame moki-docs-pool-guest'
      : 'moki-docs-preview-frame moki-docs-pool-guest moki-docs-pool-hidden',
    'data-testid': visible ? 'docs-preview-frame' : 'docs-preview-frame-hidden',
    'data-guest-origin': origin,
    src: entry.committedSrc,
    ...WEBVIEW_GUEST_ATTRS
  })
}

export function DocPreview({ doc }: { doc: DocItem | null }): React.JSX.Element {
  const [peek, setPeek] = useState<string | null>(null)
  const [pool, setPool] = useState<PooledGuestEntry[]>([])
  /* Guest handles by origin: children register on mount and unregister
   * on unmount (eviction included). The active origin ref below decides
   * which handle the chrome drives — the stable callbacks read both at
   * call time, so a reactivation never strands the menu on a hidden
   * guest's id. */
  const handlesRef = useRef(new Map<string, GuestHandle>())
  const activeOriginRef = useRef<string | null>(null)
  const registerGuest = useCallback((origin: string, handle: GuestHandle | null): void => {
    if (handle === null) {
      handlesRef.current.delete(origin)
    } else {
      handlesRef.current.set(origin, handle)
    }
  }, [])
  const goActive = useCallback((where: 'back' | 'forward' | 'reload'): void => {
    handlesRef.current.get(activeOriginRef.current ?? '')?.go(where)
  }, [])
  /* Whether a main-routed signal came from the ACTIVE pane guest.
   * Read lazily: the handle exists once the guest mounts, and the
   * element can be replaced under us. Unknown guests never match. */
  const isOwnGuestActive = useCallback((id: unknown): boolean => {
    const handle = handlesRef.current.get(activeOriginRef.current ?? '')
    return handle ? handle.isOwnGuest(id) : false
  }, [])
  const routeActive = useCallback((url: string): Promise<void> => {
    const handle = handlesRef.current.get(activeOriginRef.current ?? '')
    if (!handle) return Promise.reject(new Error('no pooled guest for origin'))
    return handle.routeInPage(url)
  }, [])

  /* Per-guest event route: each guest reports its own navigations and
   * readiness tagged by origin. Full navigations adopt the live URL;
   * dom-ready and in-page events lift that guest's overlay gate. Untouched
   * entries keep their object identity, so the hop effect below only
   * re-runs when the active entry itself moves. */
  const onGuestEvent = useCallback(
    (origin: string, kind: 'navigate' | 'ready' | 'inpage', url?: string): void => {
      setPool((prev) =>
        prev.map((entry) => {
          if (entry.origin !== origin) return entry
          switch (kind) {
            case 'navigate':
              if (typeof url !== 'string' || (entry.liveUrl === url && entry.current === url)) return entry
              return { ...entry, liveUrl: url, current: url }
            case 'inpage':
              if (typeof url !== 'string') return entry.ready ? entry : { ...entry, ready: true }
              return { ...entry, liveUrl: url, current: url, ready: true }
            case 'ready':
              return entry.ready ? entry : { ...entry, ready: true }
          }
        })
      )
    },
    []
  )
  useWebviewPopup(setPeek)
  const [menuOpen, setMenuOpen] = useState(false)
  const openMenu = useCallback(() => setMenuOpen(true), [])
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  /* Guest right-clicks arrive over `web.contextMenu` — open the menu only
   * for the active pane guest, same as the day tile's pill toggle. */
  useWebviewContextMenu(openMenu, isOwnGuestActive)

  /* Expand target: promoting a peeked page loads it in this pane (the
   * routing below commits or hops on user intent only — never on guest
   * navigations, which would reload the page out from under itself).
   * Cleared per doc so a new pick never inherits the old page. The
   * overlay for the swap is raised by the routing itself: a fresh mount
   * is born unready, a hop or cold commit marks its guest unready — an
   * Expand onto the already-shown page raises nothing. */
  const [override, setOverride] = useState<string | null>(null)

  /* A new pick replaces the pane: drop any Expand override, close an
   * open peek — it belongs to the old pick, and the pane is long-lived
   * now, so nothing else owns that reset. The right-click menu closes
   * too: it unmounts with the empty pane, and a stale open flag would
   * reopen it unprompted on the next pick. Readiness is per guest and is
   * owned by the routing below, not blanket-cleared here: reactivating a
   * pooled guest onto its already-painted page must not flash the
   * overlay. */
  const docId = doc?.id
  useEffect(() => {
    setOverride(null)
    setPeek(null)
    setMenuOpen(false)
  }, [docId])

  /* The URL the pane wants to show. Pre-return (doc may be null): the
   * pool reconciliation below must sit above the empty-state return with
   * the other hooks. Past the return this always equals `loaded`. */
  const nextUrl: string | null = override ?? doc?.openUrl ?? null
  const nextOrigin: string | null = nextUrl === null ? null : originOf(nextUrl)

  /* Pool reconciliation, during render: a pick whose origin is already
   * pooled moves that entry to the front and touches nothing else — its
   * src stays frozen, its readiness stays established, no reload, no
   * overlay. A pick whose origin is not pooled mounts a fresh guest born
   * unready (same commit as the mount — a post-paint effect would lag a
   * frame and flash the blank page with the overlay down), and the LRU
   * tail past the cap unmounts. An empty pane clears everything — the
   * guests unmount with the pane, so a stale src must never pre-load the
   * next pick's app. Null means already front: no setState, no loop. */
  if (nextUrl === null) {
    if (pool.length > 0) setPool([])
  } else if (nextOrigin !== null) {
    const wantedUrl = nextUrl
    const wantedOrigin = nextOrigin
    const transition = activatePoolEntry(
      pool,
      (entry) => entry.origin,
      wantedOrigin,
      () => ({ origin: wantedOrigin, committedSrc: wantedUrl, liveUrl: wantedUrl, current: wantedUrl, ready: false }),
      GUEST_POOL_CAP
    )
    if (transition !== null) setPool(transition.entries)
  }
  activeOriginRef.current = nextOrigin
  const wantedRef = useRef<string | null>(null)
  wantedRef.current = nextUrl
  const active: PooledGuestEntry | null =
    nextOrigin === null ? null : (pool.find((entry) => entry.origin === nextOrigin) ?? null)

  /* Same-app warm switch for verified apps only (WARM_HOP_ORIGINS): the
   * pooled guest's frozen src stays put and the live guest hops in-page
   * — a history.pushState the site's running app routes itself (popstate
   * is the router contract; the pane's Reload is the honest escape hatch
   * if an app misroutes). The comparison is against that guest's live
   * URL, not its frozen src — a warm hop never rewrites the src, so the
   * pick that lands back on the live URL (a reselect) must still hop,
   * and the pick that equals it must not re-load the page out from
   * under itself. Any other same-origin pick (Drive file views, Docs
   * editors, future apps) commits src — a real load, because those pages
   * never service a synthetic popstate and a hop would strand the pane
   * on the old doc. The hop's own in-page navigation event lifts the
   * overlay; a cold commit waits for the new document's dom-ready. The
   * mark-unready and the route share one effect, so the overlay and the
   * load commit together with no flash between. Injection failure falls
   * back to the cold src commit: correct, just not warm. Unsafe URLs
   * never reach either path — the hook rejects them — and cross-origin
   * picks mount above, so this effect only ever sees same-origin
   * http(s) pairs.
   *
   * Loop guards (all three are load-bearing): every setPool updater
   * below returns the previous array untouched when its entry already
   * matches, so our own updates never retrigger the effect;
   * handledRef records the origin→URL pick already acted on, so guest
   * wanderings (a subframe's did-navigate adopts a foreign live URL)
   * and StrictMode's double-invoke never re-mark or re-route — only a
   * genuinely new pick acts; and the hop fallback applies only while
   * its URL is still wanted, so a superseded pick's late rejection
   * never clobbers the newer route. Without these the effect re-fires
   * on its own update forever. */
  const handledRef = useRef<string | null>(null)
  useEffect(() => {
    if (nextUrl === null || active === null) return
    if (originOf(nextUrl) !== active.origin) return
    if (nextUrl === active.liveUrl) return
    const routeKey = `${active.origin}→${nextUrl}`
    if (handledRef.current === routeKey) return
    handledRef.current = routeKey
    const routeOrigin = active.origin
    if (!isWarmHopOrigin(nextUrl)) {
      const coldUrl = nextUrl
      setPool((prev) => {
        const target = prev.find((entry) => entry.origin === routeOrigin)
        if (
          !target ||
          (target.committedSrc === coldUrl &&
            target.liveUrl === coldUrl &&
            target.current === coldUrl &&
            !target.ready)
        )
          return prev
        return prev.map((entry) =>
          entry.origin === routeOrigin
            ? { ...entry, committedSrc: coldUrl, liveUrl: coldUrl, current: coldUrl, ready: false }
            : entry
        )
      })
      return
    }
    const hopUrl = nextUrl
    setPool((prev) => {
      const target = prev.find((entry) => entry.origin === routeOrigin)
      if (!target || (target.current === hopUrl && !target.ready)) return prev
      return prev.map((entry) =>
        entry.origin === routeOrigin ? { ...entry, current: hopUrl, ready: false } : entry
      )
    })
    routeActive(hopUrl).catch(() => {
      /* Superseded picks must not clobber the newer route: only the
       * still-wanted URL falls back. This reads the latest render's
       * want, not a run-scoped cancelled flag — our own mark update
       * re-runs the effect (firing any cleanup) before the rejection
       * lands, so a cleanup flag would swallow the fallback entirely. */
      if (wantedRef.current !== hopUrl) return
      setPool((prev) => {
        const target = prev.find((entry) => entry.origin === routeOrigin)
        if (!target || (target.committedSrc === hopUrl && target.liveUrl === hopUrl)) return prev
        return prev.map((entry) =>
          entry.origin === routeOrigin
            ? { ...entry, committedSrc: hopUrl, liveUrl: hopUrl, current: hopUrl }
            : entry
        )
      })
    })
  }, [nextUrl, active, routeActive])

  if (doc === null) {
    return (
      <div className="moki-docs-empty" data-testid="docs-preview-empty">
        <QuietState icon="notes" text="Select a doc to preview" label="No doc selected" />
      </div>
    )
  }

  const loaded = override ?? doc.openUrl
  const shown = active?.current ?? loaded

  function openOutside(): void {
    getBridge()?.openExternal(shown).catch(() => undefined)
  }

  /* Right-click menu rows: the old always-visible bar's four actions, run
   * through the active guest's go()/openExternal seams. The host head is
   * one short line — it says which page the actions apply to. */
  const menuItems: ContextMenuItem[] = [
    { id: 'back', label: 'Back', icon: 'chevron-left', onSelect: () => goActive('back') },
    { id: 'forward', label: 'Forward', icon: 'chevron-right', onSelect: () => goActive('forward') },
    { id: 'reload', label: 'Reload', icon: 'rotate-cw', onSelect: () => goActive('reload') },
    { id: 'open', label: 'Open in browser', icon: 'external-link', onSelect: openOutside }
  ]
  const menuHeader = (
    <span className="lens-small tone-faint moki-context-menu-host" title={shown}>
      {isSecureUrl(shown) ? <Icon name="lock" size={12} aria-hidden /> : null}
      {hostOf(shown)}
    </span>
  )

  function expandPeek(url: string): void {
    /* The routing above owns the route by the same rules as a pick: a
     * verified-app expand hops the pooled guest, anything else commits
     * or mounts. Either way the routing raises the overlay — until the
     * in-page event for a hop, until the new page's first dom-ready for
     * a cold load. */
    setOverride(url)
    setPeek(null)
  }

  return (
    <div
      className="moki-docs-preview"
      data-testid="docs-preview"
      onContextMenu={(e) => {
        /* Chrome-area right-clicks toggle here (the guest swallows its own —
         * those arrive over `web.contextMenu` above); suppress the native
         * menu either way. */
        e.preventDefault()
        openMenu()
      }}
    >
      <div className="moki-docs-preview-frame-wrap">
        {/* Rendered byOrigin, NOT in the pool's LRU order: array order is
         * reconciliation order, and reordering keyed children physically
         * MOVES the live webview nodes — Electron guests churn their
         * compositing on a DOM move, which reads as the pane flickering on
         * every switch (mok-gzm). Stacking is owned by visibility alone, so
         * DOM order carries no paint meaning; the LRU order stays in state
         * where only eviction reads it. */}
        {[...pool].sort(byOrigin).map((entry) => (
            <PooledGuest
              key={entry.origin}
              entry={entry}
              visible={entry.origin === nextOrigin}
              onEvent={onGuestEvent}
              register={registerGuest}
            />
          ))}
        {(active?.ready ?? false) === false && (
          <div
            className="moki-docs-preview-loading"
            data-testid="docs-preview-loading"
            role="status"
            aria-label="Loading preview"
          >
            <Text variant="small" tone="muted" as="p" className="moki-docs-preview-loading-text">
              Loading…
            </Text>
          </div>
        )}
        {menuOpen && (
          <ContextMenu
            label="Preview navigation"
            header={menuHeader}
            items={menuItems}
            onClose={closeMenu}
            className="moki-docs-menu"
          />
        )}
      </div>
      {peek !== null && <WebPeek key={peek} url={peek} onClose={() => setPeek(null)} onExpand={expandPeek} />}
    </div>
  )
}
