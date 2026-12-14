import { useCallback, useEffect, useRef, useState } from 'react'
import { onBridge } from '../../../rpc/bridge'
import { normalizeAddress } from './webviewShared'

/* Minimal webview surface: jsdom has no <webview>, so every method is
 * optional and every call is guarded. */
export interface WebviewGuestElement extends HTMLElement {
  goBack?(): void
  goForward?(): void
  reload?(): void
  canGoBack?(): boolean
  canGoForward?(): boolean
  getWebContentsId?(): number
  executeJavaScript?(code: string, userGesture?: boolean): Promise<unknown>
}

export interface WebviewGuestEvents {
  onNavigate(url: string): void
  /* Load-state signal: the guest's `dom-ready` fired and first paint is
   * imminent. Optional so existing consumers (Day tile, Peek) keep their
   * behavior untouched. */
  onReady?(): void
  /* In-page signal: the guest's main-frame `did-navigate-in-page` fired —
   * history.pushState hops included — so an already-painted app routed
   * without reloading. Optional, same as onReady: consumers that ignore
   * it behave exactly as before. */
  onInPage?(url: string): void
}

/* Popup route, renderer half. Main denies the native window and forwards
 * the URL over `web.popup`; this validates it again (strict allowlist) and
 * hands clean URLs to the tile. The params-shape guard is load-bearing: the
 * `rpc:notify` channel multiplexes a second sender (the helper fan-out), so
 * a param-less notification must be ignored, never destructured. */
export function useWebviewPopup(onPopup: (url: string) => void): void {
  const onPopupRef = useRef(onPopup)
  useEffect(() => {
    onPopupRef.current = onPopup
  })
  useEffect(
    () =>
      onBridge('web.popup', (params: unknown) => {
        const url = (params as { url?: unknown } | null | undefined)?.url
        if (typeof url !== 'string' || normalizeAddress(url) === null) return
        onPopupRef.current(url)
      }),
    []
  )
}

/* Guest right-click route: main forwards the guest's `context-menu` as a
 * signal carrying its webContentsId. The tile toggles its toolbar only
 * for its own guest's signals — its Peek's guest is a different id and is
 * ignored. Unknown or id-less signals never toggle. */
export function useWebviewContextMenu(onToggle: () => void, isOwnGuest: (id: unknown) => boolean): void {
  const onToggleRef = useRef(onToggle)
  const isOwnGuestRef = useRef(isOwnGuest)
  useEffect(() => {
    onToggleRef.current = onToggle
    isOwnGuestRef.current = isOwnGuest
  })
  useEffect(
    () =>
      onBridge('web.contextMenu', (params: unknown) => {
        const guestId = (params as { guestId?: unknown } | null | undefined)?.guestId
        if (!isOwnGuestRef.current(guestId)) return
        onToggleRef.current()
      }),
    []
  )
}

/* Shared sandboxed <webview> guest capability for the Day Web tile and its
 * Peek overlay: one place for the allowlist validation and the navigation
 * listener wiring. The guest attributes live in WEBVIEW_GUEST_ATTRS
 * (webviewShared) and are applied declaratively at both createElement
 * call sites, present before the guest is created.
 *
 * Popups need `allowpopups` on the element or Chromium swallows them before
 * anything fires. The renderer-side `new-window` webview event was removed
 * in Electron 22, so popups are intercepted in main instead
 * (setupWebviewPopups): the native window is denied and the URL arrives
 * back here over `web.popup`, where the tile opens it as a Peek.
 *
 * Listeners attach through a stable callback ref, so a replaced guest node
 * never drops them; both `did-navigate` and `did-navigate-in-page` are
 * followed (subframe-only in-page events are ignored), `dom-ready` feeds
 * the optional load-state event, and handlers receive validated http(s)
 * URLs only — unsafe schemes never reach the callers. The hook also tracks
 * the guest's own Back/Forward availability after each navigation for chrome
 * outside the guest (the window sidebar); callers that render their own pill
 * ignore it, and the setters bail when the value is unchanged. */
export function useSandboxedWebview(events: WebviewGuestEvents): {
  setView: (el: WebviewGuestElement | null) => void
  go: (where: 'back' | 'forward' | 'reload') => void
  isOwnGuest: (id: unknown) => boolean
  getGuestId: () => number | undefined
  routeInPage: (url: string) => Promise<void>
  canGoBack: boolean
  canGoForward: boolean
} {
  const viewRef = useRef<WebviewGuestElement | null>(null)
  const eventsRef = useRef(events)
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  useEffect(() => {
    eventsRef.current = events
  })

  /* Read the guest's history availability after every navigation/detach.
   * Guarded like go(): no guest and jsdom both read as "nowhere to go". */
  const syncHistory = useCallback((): void => {
    const view = viewRef.current
    let back = false
    let forward = false
    try {
      back = view?.canGoBack?.() === true
      forward = view?.canGoForward?.() === true
    } catch {
      /* No guest under test — both stay false. */
    }
    setCanGoBack((prev) => (prev === back ? prev : back))
    setCanGoForward((prev) => (prev === forward ? prev : forward))
  }, [])

  const onNavigate = useCallback((e: Event): void => {
    const url = (e as Event & { url?: unknown }).url
    if (typeof url !== 'string' || normalizeAddress(url) === null) return
    syncHistory()
    eventsRef.current.onNavigate(url)
  }, [syncHistory])

  const onInPage = useCallback(
    (e: Event): void => {
      /* Electron also emits this for subframes — only the main frame
       * tracks where the page actually landed. */
      if ((e as Event & { isMainFrame?: unknown }).isMainFrame === false) return
      onNavigate(e)
      const url = (e as Event & { url?: unknown }).url
      if (typeof url !== 'string' || normalizeAddress(url) === null) return
      eventsRef.current.onInPage?.(url)
    },
    [onNavigate]
  )

  /* First-paint signal: `dom-ready` means the guest's document exists, so
   * a loading overlay can lift. Optional, like the other events, so jsdom
   * (no guest) and consumers without it stay safe. */
  const onDomReady = useCallback((): void => {
    syncHistory()
    eventsRef.current.onReady?.()
  }, [syncHistory])

  const setView = useCallback(
    (el: WebviewGuestElement | null) => {
      const prev = viewRef.current
      if (prev) {
        prev.removeEventListener('did-navigate', onNavigate)
        prev.removeEventListener('did-navigate-in-page', onInPage)
        prev.removeEventListener('dom-ready', onDomReady)
      }
      viewRef.current = el
      if (!el) return
      /* Attributes (partition/sandbox/webpreferences/allowpopups) are
       * declarative JSX props on the element, set before attach: the
       * popup permission in particular may only be read at guest
       * creation, so setting it here would be too late. */
      el.addEventListener('did-navigate', onNavigate)
      el.addEventListener('did-navigate-in-page', onInPage)
      el.addEventListener('dom-ready', onDomReady)
      /* A re-attached guest can already carry history. */
      syncHistory()
    },
    [onNavigate, onInPage, onDomReady, syncHistory]
  )

  const go = useCallback((where: 'back' | 'forward' | 'reload'): void => {
    try {
      if (where === 'back') viewRef.current?.goBack?.()
      else if (where === 'forward') viewRef.current?.goForward?.()
      else viewRef.current?.reload?.()
    } catch {
      /* No webview under test — the chrome still works. */
    }
  }, [])

  /* Whether a main-routed signal came from this hook's live guest.
   * Read lazily: the id exists only once the guest is attached, and the
   * node can be replaced under us. Unknown guests never match. */
  const isOwnGuest = useCallback((id: unknown): boolean => {
    try {
      const mine = viewRef.current?.getWebContentsId?.()
      return typeof mine === 'number' && mine === id
    } catch {
      return false
    }
  }, [])

  /* The guest's own id for lifecycle reporting (useGuestLifecycle): the
   * webContentsId exists only once the guest is attached, so callers read
   * it lazily and treat unknown as not-yet-reportable. Never throws —
   * jsdom and detached guests read as undefined. */
  const getGuestId = useCallback((): number | undefined => {
    try {
      const id = viewRef.current?.getWebContentsId?.()
      return typeof id === 'number' ? id : undefined
    } catch {
      return undefined
    }
  }, [])

  /* In-page route hop for warm app switching (the docs preview pane):
   * runs a history.pushState + popstate hop inside the live guest so the
   * site's running app routes itself without reloading. The URL rides
   * the same http(s) allowlist as every other navigation, and is
   * JSON-embedded into the script string, never interpolated raw.
   * Guarded like every other guest call: rejects — never throws — when
   * there is no live guest, the guest cannot run script (jsdom), or the
   * URL is unsafe, so the caller can fall back to a full src load.
   * Same-origin callers only: the guest element outlives the hop, so a
   * cross-origin hop would inherit the old page's storage. */
  const routeInPage = useCallback((url: string): Promise<void> => {
    try {
      const view = viewRef.current
      if (typeof view?.executeJavaScript !== 'function')
        return Promise.reject(new Error('no live webview guest'))
      if (normalizeAddress(url) === null) return Promise.reject(new Error('unsafe route url'))
      const script =
        `history.pushState({}, '', ${JSON.stringify(url)});` +
        `dispatchEvent(new PopStateEvent('popstate', { state: null }));`
      return view.executeJavaScript(script, false).then(() => undefined)
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error('route hop failed'))
    }
  }, [])

  return { setView, go, isOwnGuest, getGuestId, routeInPage, canGoBack, canGoForward }
}
