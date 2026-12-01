import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon, QuietButton, QuietState, Text } from '../../ui'
import { ATLAS_LAUNCH_ID, layoutAtlas } from './atlasLayout'
import { buildAtlasTiles } from './atlasModel'
import { GREATER_BETA } from './sources'
import { useAtlasRows } from './useAtlasRows'
import { AtlasDetail } from './AtlasDetail'
import { AtlasEdges } from './AtlasEdges'
import { AtlasLaunchTile, AtlasTile } from './AtlasTile'
import './AtlasLens.css'

/* Atlas lens: a mission-control map over a Notion database. One tile per
 * row in dependency-depth columns, arrows only for Depends on, a Launch
 * tile every sink points into. Hover lights a tile's dependency chain,
 * click zooms into the detail. Read-only. */

export const ATLAS_MAX_SCALE = 1.5

export interface AtlasViewportBox {
  w: number
  h: number
}

/* Fit the design space into the viewport: shrink as needed, grow to a
 * sane max so a wide window is not mostly empty. */
export function fitScale(box: AtlasViewportBox, width: number, height: number): number {
  if (box.w <= 0 || box.h <= 0 || width <= 0 || height <= 0) return 1
  return Math.min(ATLAS_MAX_SCALE, box.w / width, box.h / height)
}

export interface AtlasOriginBox {
  x: number
  y: number
  w: number
  h: number
}

/* Design-space rect → viewport coordinates, for the detail's
 * grow-from-tile. */
export function toViewportBox(
  rect: { x: number; y: number; w: number; h: number },
  scale: number,
  offsetX: number,
  offsetY: number
): AtlasOriginBox {
  return {
    x: offsetX + rect.x * scale,
    y: offsetY + rect.y * scale,
    w: rect.w * scale,
    h: rect.h * scale
  }
}

/* Capture overrides (dev only, carried on the startup URL by main's
 * capture selection): mokiAtlasDetail opens one tile's detail at rest,
 * mokiAtlasHover lights one chain at rest — the same mechanism as the
 * feed lens's mokiFeedPeek. Unknown ids warn once and resolve to
 * closed/unlit. */
function queryParam(name: string): string | undefined {
  try {
    const raw = new URLSearchParams(window.location.search).get(name)?.trim()
    return raw === null || raw === undefined || raw === '' ? undefined : raw
  } catch {
    return undefined
  }
}

export function AtlasLens(): React.JSX.Element {
  const { rows, status, refetch } = useAtlasRows(GREATER_BETA)
  const tiles = useMemo(() => buildAtlasTiles(rows, GREATER_BETA), [rows])
  const layout = useMemo(() => layoutAtlas(tiles), [tiles])
  const byId = useMemo(() => new Map(tiles.map((tile) => [tile.id, tile])), [tiles])
  const rectById = useMemo(() => new Map(layout.tiles.map((rect) => [rect.id, rect])), [layout])

  const [captureDetail] = useState(() => queryParam('mokiAtlasDetail'))
  const [captureHover] = useState(() => queryParam('mokiAtlasHover'))
  const [hoverId, setHoverId] = useState<string | null>(captureHover ?? null)
  const [selectedId, setSelectedId] = useState<string | null>(captureDetail ?? null)
  const tileButtons = useRef(new Map<string, HTMLButtonElement>())
  const observerRef = useRef<ResizeObserver | null>(null)
  const [box, setBox] = useState<AtlasViewportBox>({ w: 0, h: 0 })

  /* The viewport only mounts once rows settle (loading renders no map),
   * so measure with a callback ref — an on-mount effect would run while
   * there is nothing to measure and pin the scale at 1. */
  const viewportRef = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (el === null || typeof ResizeObserver === 'undefined') return
    const measure = (): void => {
      const rect = el.getBoundingClientRect()
      setBox({ w: rect.width, h: rect.height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observerRef.current = observer
  }, [])
  useEffect(() => () => observerRef.current?.disconnect(), [])

  const scale = fitScale(box, layout.width, layout.height)
  const innerW = layout.width * scale
  const innerH = layout.height * scale
  const offsetX = Math.max(0, (box.w - innerW) / 2)
  const offsetY = Math.max(0, (box.h - innerH) / 2)

  /* Unknown capture ids warn once and resolve to closed/unlit. */
  const captureWarned = useRef(false)
  useEffect(() => {
    if (status === 'loading' || captureWarned.current) return
    captureWarned.current = true
    if (captureDetail !== undefined && !byId.has(captureDetail)) {
      console.warn(`[capture] unknown mokiAtlasDetail="${captureDetail}", skipped`)
      setSelectedId((current) => (current === captureDetail ? null : current))
    }
    if (captureHover !== undefined && !byId.has(captureHover)) {
      console.warn(`[capture] unknown mokiAtlasHover="${captureHover}", skipped`)
      setHoverId((current) => (current === captureHover ? null : current))
    }
  }, [status, byId, captureDetail, captureHover])

  /* Hover chain: the tile plus everything it transitively depends on. */
  const chain = useMemo(() => {
    if (hoverId === null || !byId.has(hoverId)) return null
    const seen = new Set<string>()
    const stack = [hoverId]
    while (stack.length > 0) {
      const id = stack.pop() as string
      if (seen.has(id)) continue
      seen.add(id)
      for (const dep of byId.get(id)?.depIds ?? []) stack.push(dep)
    }
    return seen
  }, [hoverId, byId])

  const hotEdges = useMemo(() => {
    const hot = new Set<string>()
    if (chain === null) return hot
    for (const edge of layout.edges) {
      if (chain.has(edge.from) && chain.has(edge.to)) hot.add(`${edge.from}>${edge.to}`)
    }
    return hot
  }, [chain, layout])

  const selected = selectedId === null ? null : (byId.get(selectedId) ?? null)

  /* A refetch that drops the open tile closes the detail instead of
   * showing a stale card. Skipped while loading: the capture knob sets a
   * selection before the first rows arrive. */
  useEffect(() => {
    if (status === 'loading') return
    if (selectedId !== null && !byId.has(selectedId)) setSelectedId(null)
  }, [byId, selectedId, status])

  const closeDetail = useCallback(() => {
    const id = selectedId
    setSelectedId(null)
    if (id !== null) tileButtons.current.get(id)?.focus()
  }, [selectedId])

  useEffect(() => {
    if (selectedId === null) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeDetail()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedId, closeDetail])

  const registerTileButton = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el === null) tileButtons.current.delete(id)
    else tileButtons.current.set(id, el)
  }, [])

  const selectedRect = selected === null ? null : (rectById.get(selected.id) ?? null)
  const selectedOrigin =
    selectedRect === null ? null : toViewportBox(selectedRect, scale, offsetX, offsetY)

  if (status === 'loading') {
    return (
      <div className="moki-atlas-lens" data-testid="atlas-lens">
        <div className="moki-atlas-state">
          <QuietState icon="map" text="Loading Atlas" label="Loading Atlas" />
        </div>
      </div>
    )
  }
  if (status === 'signed_out' || status === 'auth_expired') {
    const copy =
      status === 'signed_out'
        ? { text: 'Connect Notion to show Atlas', label: 'Atlas needs Notion sign-in' }
        : { text: 'Notion sign-in expired for Atlas', label: 'Atlas Notion sign-in expired' }
    return (
      <div className="moki-atlas-lens" data-testid="atlas-lens">
        <div className="moki-atlas-state">
          <QuietState icon="map" text={copy.text} label={copy.label} />
        </div>
      </div>
    )
  }
  if (status === 'unreachable' && tiles.length === 0) {
    return (
      <div className="moki-atlas-lens" data-testid="atlas-lens">
        <div className="moki-atlas-state">
          <QuietState
            icon="map"
            text="Atlas is unreachable"
            label="Atlas is unreachable"
            alert
            action={
              <QuietButton type="button" onClick={refetch}>
                Retry
              </QuietButton>
            }
          />
        </div>
      </div>
    )
  }

  return (
    <div className="moki-atlas-lens" data-testid="atlas-lens">
      <div className="moki-atlas-head">
        <Icon name="map" size={16} aria-hidden="true" />
        <Text variant="title" as="span" className="moki-atlas-title">
          {GREATER_BETA.title}
        </Text>
      </div>
      {status === 'unreachable' && (
        <div className="moki-atlas-notice" role="status">
          <Text variant="small">Atlas is unreachable — showing last good rows</Text>
          <QuietButton type="button" onClick={refetch}>
            Retry
          </QuietButton>
        </div>
      )}
      <div
        ref={viewportRef}
        className={chain === null ? 'moki-atlas-view' : 'moki-atlas-view has-hover'}
        data-testid="atlas-view"
      >
        <div
          className="moki-atlas-inner"
          style={{
            width: layout.width,
            height: layout.height,
            left: offsetX,
            top: offsetY,
            transform: `scale(${scale})`
          }}
        >
          <AtlasEdges
            width={layout.width}
            height={layout.height}
            edges={layout.edges}
            hotEdges={hotEdges}
          />
          {layout.tiles.map((rect) => {
            if (rect.id === ATLAS_LAUNCH_ID) {
              return (
                <AtlasLaunchTile
                  key={rect.id}
                  rect={rect}
                  launchLabel={GREATER_BETA.launchLabel}
                />
              )
            }
            const tile = byId.get(rect.id)
            if (!tile) return null
            return (
              <AtlasTile
                key={rect.id}
                tile={tile}
                rect={rect}
                chained={chain?.has(rect.id) ?? false}
                onSelect={setSelectedId}
                onHover={setHoverId}
                registerTileButton={registerTileButton}
              />
            )
          })}
        </div>
        {selected !== null && (
          <AtlasDetail tile={selected} originRect={selectedOrigin} onClose={closeDetail} />
        )}
      </div>
    </div>
  )
}
