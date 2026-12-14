import { useEffect, useRef } from 'react'
import { guestTierFor } from '../../../../../../../../packages/protocol/src/index'
import { getBridge } from '../../../rpc/bridge'

/* One reusable guest-visibility capability for every web surface (Day
 * tile, Peek, Docs pool, future sidebar tabs): tells main which guests
 * are visible and which tier they are, so main can freeze hidden
 * standard-tier guests while keeping live-tier ones (mail, chat,
 * calendar) running for notifications. Fire-and-forget — the renderer
 * never blocks on it. */
export interface GuestLifecycleParams {
  /* Lazily read the guest's webContentsId (unknown until attached).
   * A function — not a value — so the id is read at report time and a
   * re-attached guest reports under its new id. */
  getGuestId: () => number | undefined
  /* Whether this guest is the one on screen. Day tile and Peek are
   * visible while mounted; the Docs pool passes active-or-not per guest. */
  visible: boolean
  /* Where the guest actually is — tier derives from its origin. */
  url: string
  /* The guest's dom-ready gate: nothing reports before first paint. */
  ready: boolean
}

export function useGuestLifecycle({ getGuestId, visible, url, ready }: GuestLifecycleParams): void {
  /* Last report sent, as `guestId:visible:tier`. Dedupe is load-bearing:
   * parent re-renders (StrictMode included) must not re-report an
   * unchanged state, while a new guest id always re-reports even when
   * visible and tier match. */
  const lastSentRef = useRef<string | null>(null)
  useEffect(() => {
    if (!ready) return
    let guestId: number | undefined
    try {
      guestId = getGuestId()
    } catch {
      return
    }
    if (typeof guestId !== 'number') return
    const tier = guestTierFor(url)
    const key = `${guestId}:${visible ? 1 : 0}:${tier}`
    if (lastSentRef.current === key) return
    lastSentRef.current = key
    try {
      const bridge = getBridge()
      /* jsdom and older preloads have no guestState — stay silent. */
      if (!bridge || typeof bridge.guestState !== 'function') return
      bridge.guestState({ guestId, visible, tier }).catch(() => undefined)
    } catch {
      /* Reporting never breaks the surface. */
    }
  }, [getGuestId, visible, url, ready])
}
