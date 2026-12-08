import { useEffect, useMemo, useState } from 'react'
import { buildAtlasAreas } from './atlasAreas'
import type { AtlasTile } from './atlasModel'
import type { AtlasRowsStatus } from './useAtlasRows'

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

interface SelectionInput {
  byId: Map<string, AtlasTile>
  graph: ReturnType<typeof buildAtlasAreas>
  areaOfTile: Map<string, string>
  status: AtlasRowsStatus
}

/* One place owns the selection rule: a selection is {district, part},
 * and the part always belongs to the district. Every navigation clears
 * the hover first, so a lit chain never sticks around after the move. */
export function useAtlasSelection({ byId, graph, areaOfTile, status }: SelectionInput): {
  hoverDistrict: string | null
  selectedId: string | null
  activeArea: string | null
  selected: AtlasTile | null
  chain: ReadonlySet<string> | null
  openSet: ReadonlySet<string> | null
  waitsOn: AtlasTile[]
  unblocks: AtlasTile[]
  setHoverId: (id: string | null) => void
  setHoverDistrict: (name: string | null) => void
  openPart: (id: string) => void
  openArea: (name: string) => void
  closeDetail: () => void
  closeArea: () => void
} {
  const [captureDetail] = useState(() => queryParam('mokiAtlasDetail'))
  const [captureHover] = useState(() => queryParam('mokiAtlasHover'))
  const [captureArea] = useState(() => queryParam('mokiAtlasArea'))
  const [hoverId, setHoverId] = useState<string | null>(captureHover ?? null)
  const [hoverDistrict, setHoverDistrict] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(captureDetail ?? null)
  const [activeArea, setActiveArea] = useState<string | null>(null)

  const clearHover = (): void => {
    setHoverId(null)
    setHoverDistrict(null)
  }

  /* Unknown capture ids warn once and resolve to closed/unlit/shut. The
   * detail's tile also opens its area, so the panel rests over the area. */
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

  /* Hover/part chain: the tile plus everything it transitively depends on.
   * Hovering a district lights the whole district instead. */
  const chain = useMemo(() => {
    if (hoverId !== null && byId.has(hoverId)) {
      const seen = new Set<string>()
      const stack = [hoverId]
      while (stack.length > 0) {
        const id = stack.pop() as string
        if (seen.has(id)) continue
        seen.add(id)
        for (const dep of byId.get(id)?.depIds ?? []) stack.push(dep)
      }
      return seen
    }
    if (hoverDistrict !== null) {
      const area = graph.areas.find((candidate) => candidate.name === hoverDistrict)
      if (area !== undefined) return new Set(area.tiles.map((tile) => tile.id))
    }
    return null
  }, [hoverId, hoverDistrict, byId, graph])

  const selected = selectedId === null ? null : (byId.get(selectedId) ?? null)

  /* With a part open, its direct relations stay lit and the rest dims. */
  const openSet = useMemo(() => {
    if (selected === null) return null
    return new Set([selected.id, ...selected.depIds, ...selected.dependentIds])
  }, [selected])

  /* A refetch that drops the open part closes the panel instead of
   * showing a stale card, and one that drops the open area falls back
   * to the city. An open part that moved area takes the view with it.
   * Skipped while loading: the capture knobs set a
   * selection before the first rows arrive. */
  useEffect(() => {
    if (status === 'loading') return
    if (selectedId !== null && !byId.has(selectedId)) setSelectedId(null)
    if (activeArea !== null && !graph.areas.some((area) => area.name === activeArea)) {
      setActiveArea(null)
      setSelectedId(null)
      return
    }
    const home = selectedId === null ? undefined : areaOfTile.get(selectedId)
    if (home !== undefined && home !== activeArea) setActiveArea(home)
  }, [byId, graph, areaOfTile, selectedId, activeArea, status])

  const closeDetail = (): void => {
    clearHover()
    setSelectedId(null)
  }
  const closeArea = (): void => {
    clearHover()
    setActiveArea(null)
    setSelectedId(null)
  }
  const openArea = (name: string): void => {
    clearHover()
    setActiveArea(name)
    setSelectedId(null)
  }
  const openPart = (id: string): void => {
    clearHover()
    const area = areaOfTile.get(id)
    if (area !== undefined) setActiveArea(area)
    setSelectedId(id)
  }

  /* Escape walks back up: part → district → city. Clicking empty ground
   * does the same. */
  useEffect(() => {
    if (selectedId === null && activeArea === null) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      clearHover()
      if (selectedId !== null) setSelectedId(null)
      else setActiveArea(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedId, activeArea])

  const waitsOn: AtlasTile[] =
    selected === null
      ? []
      : selected.depIds
          .map((id) => byId.get(id))
          .filter((tile): tile is AtlasTile => tile !== undefined)
  const unblocks: AtlasTile[] =
    selected === null
      ? []
      : selected.dependentIds
          .map((id) => byId.get(id))
          .filter((tile): tile is AtlasTile => tile !== undefined)

  return {
    hoverDistrict,
    selectedId,
    activeArea,
    selected,
    chain,
    openSet,
    waitsOn,
    unblocks,
    setHoverId,
    setHoverDistrict,
    openPart,
    openArea,
    closeDetail,
    closeArea
  }
}
