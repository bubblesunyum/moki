import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { QuietButton, QuietState, Text } from '../../ui'
import { buildAtlasTiles } from './atlasModel'
import { buildAtlasAreas, districtPositions, fitCamera, zoomCamera } from './atlasAreas'
import { GREATER_BETA } from './sources'
import { useAtlasRows } from './useAtlasRows'
import { AtlasDetail } from './AtlasDetail'
import { AtlasCity } from './AtlasCity'
import { AtlasLabels, districtLabelItems, type AtlasCamera } from './AtlasLabels'
import './AtlasLens.css'

/* Atlas lens: a holographic city over a Notion database. Three levels on
 * one surface: TOP shows five 3D districts joined by roads whose traffic
 * tracks recent edits; AREA flies the camera into one district and floats
 * a head-on label over every building; PART opens the detail card.
 * Read-only. */

const FALLBACK_SIZE = { w: 1200, h: 750 }

/* Capture overrides (dev only, carried on the startup URL by main's
 * capture selection): mokiAtlasDetail opens one part's detail at rest,
 * mokiAtlasHover lights one chain at rest, mokiAtlasArea opens that area
 * at rest — the same mechanism as the feed lens's mokiFeedPeek. Unknown
 * ids warn once and resolve to closed/unlit/shut. */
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
  const graph = useMemo(() => buildAtlasAreas(rows, tiles, GREATER_BETA), [rows, tiles])
  const byId = useMemo(() => new Map(tiles.map((tile) => [tile.id, tile])), [tiles])
  const areaOfTile = useMemo(() => {
    const map = new Map<string, string>()
    for (const area of graph.areas) {
      for (const tile of area.tiles) map.set(tile.id, area.name)
    }
    return map
  }, [graph])
  const positions = useMemo(
    () => districtPositions(graph.areas.map((area) => area.name)),
    [graph]
  )

  /* The label overlay needs the table's pixel size to project board
   * anchors — measure it with a callback ref (the table only mounts once
   * rows settle, so a mount effect would measure nothing), with a
   * fallback so labels still render first. */
  const [tableSize, setTableSize] = useState(FALLBACK_SIZE)
  const observerRef = useRef<ResizeObserver | null>(null)
  const tableRef = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (el === null) return
    const measure = (): void => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) setTableSize({ w: rect.width, h: rect.height })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observerRef.current = observer
  }, [])
  useEffect(() => () => observerRef.current?.disconnect(), [])

  const [captureDetail] = useState(() => queryParam('mokiAtlasDetail'))
  const [captureHover] = useState(() => queryParam('mokiAtlasHover'))
  const [captureArea] = useState(() => queryParam('mokiAtlasArea'))
  const [hoverId, setHoverId] = useState<string | null>(captureHover ?? null)
  const [selectedId, setSelectedId] = useState<string | null>(captureDetail ?? null)
  const [activeArea, setActiveArea] = useState<string | null>(null)

  /* Unknown capture ids warn once and resolve to closed/unlit/shut. The
   * detail's tile also opens its area, so the card rests over the area. */
  useEffect(() => {
    if (status === 'loading') return
    if (captureDetail !== undefined && !byId.has(captureDetail)) {
      console.warn(`[capture] unknown mokiAtlasDetail="${captureDetail}", skipped`)
      setSelectedId((current) => (current === captureDetail ? null : current))
    } else if (captureDetail !== undefined) {
      const area = areaOfTile.get(captureDetail)
      if (area !== undefined) setActiveArea(area)
    }
    if (captureHover !== undefined && !byId.has(captureHover)) {
      console.warn(`[capture] unknown mokiAtlasHover="${captureHover}", skipped`)
      setHoverId((current) => (current === captureHover ? null : current))
    }
    if (captureArea !== undefined) {
      const match = graph.areas.find(
        (area) => area.name.toLowerCase() === captureArea.trim().toLowerCase()
      )
      if (match === undefined) {
        console.warn(`[capture] unknown mokiAtlasArea="${captureArea}", skipped`)
      } else {
        setActiveArea(match.name)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  /* Hover/part chain: the tile plus everything it transitively depends on. */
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

  /* Areas holding a chained tile light up with it on the table. */
  const chainAreas = useMemo(() => {
    if (chain === null) return null
    const areas = new Set<string>()
    for (const id of chain) {
      const area = areaOfTile.get(id)
      if (area !== undefined) areas.add(area)
    }
    return areas
  }, [chain, areaOfTile])

  const selected = selectedId === null ? null : (byId.get(selectedId) ?? null)

  /* A refetch that drops the open part closes the detail instead of
   * showing a stale card. Skipped while loading: the capture knobs set a
   * selection before the first rows arrive. */
  useEffect(() => {
    if (status === 'loading') return
    if (selectedId !== null && !byId.has(selectedId)) setSelectedId(null)
  }, [byId, selectedId, status])

  const closeDetail = (): void => setSelectedId(null)
  const closeArea = (): void => setActiveArea(null)

  useEffect(() => {
    if (selectedId === null && activeArea === null) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (selectedId !== null) setSelectedId(null)
      else setActiveArea(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedId, activeArea])

  const active = graph.areas.find((area) => area.name === activeArea) ?? null
  const activePos = active === null ? null : (positions.get(active.name) ?? null)
  /* Top: fit the whole city; zoomed: fly the district to the centre,
   * large. The plane renders the same numbers, so board and labels
   * always agree. */
  const camera: AtlasCamera =
    activePos === null ? fitCamera(positions) : zoomCamera(activePos)

  /* No recent edits anywhere: roads run a slow default trickle with a
   * note, so the city never looks dead. */
  const activityKnown = rows.some(
    (row) => row.lastEditedTime !== null && row.lastEditedTime !== undefined && row.lastEditedTime !== ''
  )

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
        {active === null ? (
          <Text variant="title" as="span" className="moki-atlas-title">
            {GREATER_BETA.title}
          </Text>
        ) : (
          <div className="moki-atlas-crumb" data-testid="atlas-crumb">
            <QuietButton type="button" onClick={closeArea}>
              {GREATER_BETA.title}
            </QuietButton>
            <Text variant="small" tone="faint" as="span" aria-hidden="true">
              ›
            </Text>
            <Text variant="title" as="span">
              {active.name}
            </Text>
          </div>
        )}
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
        className={chain === null ? 'moki-atlas-view' : 'moki-atlas-view has-hover'}
        data-testid="atlas-view"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeArea()
        }}
      >
        <div className="moki-atlas-table" ref={tableRef}>
          <div
            className="moki-atlas-plane"
            style={
              activePos === null
                ? undefined
                : {
                    transform: `rotateX(54deg) translate(${camera.tx}%, ${camera.ty}%) scale(${camera.s})`
                  }
            }
          >
            <div className="moki-atlas-grid" aria-hidden="true" />
            <div className="moki-atlas-scan" aria-hidden="true" />
            <AtlasCity
              graph={graph}
              positions={positions}
              activeName={active?.name ?? null}
              chain={chain}
              chainAreas={chainAreas}
              activityKnown={activityKnown}
              onOpenDistrict={setActiveArea}
              onSelectTile={setSelectedId}
              onHoverTile={setHoverId}
            />
          </div>
          <AtlasLabels
            items={districtLabelItems(
              graph,
              positions,
              active,
              chain,
              chainAreas,
              { s: camera.s, tableH: tableSize.h },
              setActiveArea,
              setSelectedId
            )}
            size={tableSize}
            camera={camera}
          />
          {!activityKnown && (
            <div className="moki-atlas-activity-note" role="status">
              <Text variant="small" tone="faint" as="span">
                activity unknown
              </Text>
            </div>
          )}
        </div>
        {selected !== null && <AtlasDetail tile={selected} onClose={closeDetail} />}
      </div>
    </div>
  )
}
