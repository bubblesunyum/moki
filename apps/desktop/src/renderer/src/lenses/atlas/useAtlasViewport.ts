import { useCallback, useEffect, useRef, useState } from 'react'
import { ATLAS_FALLBACK_SIZE, type StageSize } from './scene/contract'

/* The stage fills the lens: the camera frames this size and the overlay
 * lays out in it. A callback ref re-measures whenever the host mounts —
 * the host only appears once rows arrive, so a mount-only effect would
 * sit on the fallback forever and hide callouts outside its box. */

export function useAtlasViewport(): { hostRef: (host: HTMLDivElement | null) => void; size: StageSize } {
  const [measured, setMeasured] = useState<StageSize>({ w: 0, h: 0 })
  const observerRef = useRef<ResizeObserver | null>(null)

  useEffect(
    () => () => {
      observerRef.current?.disconnect()
      observerRef.current = null
    },
    []
  )

  const hostRef = useCallback((host: HTMLDivElement | null) => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (host === null) return
    const measure = (): void => {
      const rect = host.getBoundingClientRect()
      const next = { w: Math.round(rect.width), h: Math.round(rect.height) }
      setMeasured((current) => (current.w === next.w && current.h === next.h ? current : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    observerRef.current = observer
  }, [])

  const size = measured.w > 0 && measured.h > 0 ? measured : ATLAS_FALLBACK_SIZE
  return { hostRef, size }
}
