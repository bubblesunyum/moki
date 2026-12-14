import { createElement, useEffect, useRef, useState } from 'react'
import { getBridge } from '../../../rpc/bridge'
import { useOverlayNavigation } from '../../../shell/screenHistory'
import { Icon, IconButton, Peek, Text } from '../../../ui'
import { useGuestLifecycle } from './useGuestLifecycle'
import { useSandboxedWebview } from './useWebviewGuest'
import { hostOf, isSecureUrl, WEBVIEW_GUEST_ATTRS } from './webviewShared'
import './WebPeek.css'

export interface WebPeekProps {
  url: string
  onClose(): void
  onExpand(url: string): void
  /* Visible while mounted — the future sidebar-tab seam, one prop away. */
  visible?: boolean
}

/* Arc-style Peek: the popup floats as a centered card over a dimmed
 * backdrop while the board stays behind. The shared Peek primitive owns
 * the portal target (shell content area, so the Peek covers the screen
 * area only — the sidebar and inspector stay visible and interactive),
 * the dialog semantics, Esc and backdrop dismiss; this keeps its nav pill,
 * ⌘O expand, host label, popup handling and the sandboxed <webview>.
 * Same partition as the tile, so a sign-in started in the peek finishes
 * logged in. */
export function WebPeek({ url, onClose, onExpand, visible = true }: WebPeekProps): React.JSX.Element | null {
  const [current, setCurrent] = useState<string>(url)
  const currentRef = useRef<string>(url)
  const [guestReady, setGuestReady] = useState(false)

  /* Auth redirects stay in the peek: follow validated navigations so the
   * title bar and Expand track where the flow actually landed. Popups from
   * inside the peek route through main back to the tile, which swaps the
   * peek content — no peek-in-peek. */
  const { setView, go, canGoBack, canGoForward, getGuestId } = useSandboxedWebview({
    onNavigate: (next) => {
      currentRef.current = next
      setCurrent(next)
    },
    onReady: () => setGuestReady(true)
  })
  useGuestLifecycle({ getGuestId, visible, url: current, ready: guestReady })

  /* The window chrome's Back/Forward follow the peek while it is open, the
   * way they follow the front-most surface in a browser: walk the guest's
   * own history first, and at its base Back dismisses the peek (Forward has
   * nowhere to go once the guest cannot move forward). */
  useOverlayNavigation({
    canGoBack: true,
    canGoForward,
    goBack: () => {
      if (canGoBack) go('back')
      else onClose()
    },
    goForward: () => go('forward')
  })

  /* Prop callbacks ride refs so listeners never go stale or re-subscribe
   * mid-peek. Esc is the shared Peek's — this listener handles ⌘O only,
   * so there is exactly one Esc path. */
  const expandRef = useRef(onExpand)
  useEffect(() => {
    expandRef.current = onExpand
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        expandRef.current(currentRef.current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function openOutside(): void {
    getBridge()?.openExternal(current).catch(() => undefined)
  }

  return (
    <Peek label={`Preview of ${hostOf(current)}`} onDismiss={onClose} data-testid="web-peek">
      <div className="moki-peek-head">
        <div className="moki-peek-nav" role="toolbar" aria-label="Preview navigation">
          <IconButton icon="chevron-left" label="Back" size="sm" iconSize={16} onClick={() => go('back')} />
          <IconButton
            icon="chevron-right"
            label="Forward"
            size="sm"
            iconSize={16}
            onClick={() => go('forward')}
          />
          <IconButton icon="rotate-cw" label="Reload" size="sm" iconSize={16} onClick={() => go('reload')} />
        </div>
        <Text variant="small" as="p" className="moki-peek-host" title={current}>
          {isSecureUrl(current) ? <Icon name="lock" size={12} aria-hidden /> : null} {hostOf(current)}
        </Text>
        <div className="moki-peek-actions" role="toolbar" aria-label="Preview actions">
          <IconButton
            icon="expand"
            label="Open in tile"
            title="Keep this page in the tile (⌘O)"
            size="sm"
            iconSize={16}
            onClick={() => onExpand(current)}
          />
          <IconButton
            icon="external-link"
            label="Open in browser"
            size="sm"
            iconSize={16}
            onClick={openOutside}
          />
          <IconButton icon="x" label="Close preview" title="Close (Esc)" size="sm" iconSize={16} onClick={onClose} />
        </div>
      </div>
      {createElement('webview', {
        ref: setView,
        className: 'moki-peek-frame',
        'data-testid': 'web-peek-frame',
        src: url,
        ...WEBVIEW_GUEST_ATTRS
      })}
    </Peek>
  )
}
