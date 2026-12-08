import { useMemo } from 'react'
import { buildAtlasAreas, isWaitingOnDecisions } from './atlasAreas'
import { ATLAS_PANEL_WIDTH } from './overlay/AtlasPanel'
import type { AtlasCalloutItem, ReservedRect } from './overlay/calloutTypes'
import { settledAnchors } from './scene/cameraRig'
import { districtKey, partKey, type AnchorMap, type SceneModel, type StageSize } from './scene/contract'

/* Everything the overlay needs for one view: the callout geometry (with
 * a part open, only the open part and its direct relations keep full
 * callouts and the rest shrink to pips), presentation that hover alone
 * may change, the regions callouts stay out of, and the settled anchors
 * the layout reads once. Placements depend on geometry only. */

interface OverlayInput {
  graph: ReturnType<typeof buildAtlasAreas>
  activeArea: string | null
  chain: ReadonlySet<string> | null
  hoverDistrict: string | null
  openSet: ReadonlySet<string> | null
  model: SceneModel
  selectedId: string | null
  size: StageSize
}

export interface AtlasPresence {
  dimmed: boolean
  chained: boolean
}

export function useAtlasOverlay({
  graph,
  activeArea,
  chain,
  hoverDistrict,
  openSet,
  model,
  selectedId,
  size
}: OverlayInput): {
  items: AtlasCalloutItem[]
  presence: ReadonlyMap<string, AtlasPresence>
  reserved: ReservedRect[]
  settled: AnchorMap
} {
  /* Geometry by level: districts on top, the district's parts inside,
   * the open part plus its direct relations with the rest as pips. No
   * dimmed or chained flags: those ride the presence map, so hovering
   * never changes an item's identity. */
  const items: AtlasCalloutItem[] = useMemo(() => {
    if (activeArea === null) {
      return graph.areas.map((area) => ({
        kind: 'district' as const,
        key: districtKey(area.name),
        name: area.name,
        parts: area.tiles.map((tile) => ({ id: tile.id, bucket: tile.bucket })),
        decisionCount: area.tiles.filter(isWaitingOnDecisions).length
      }))
    }
    const area = graph.areas.find((candidate) => candidate.name === activeArea)
    if (area === undefined) return []
    return area.tiles.map((tile) => {
      /* With a part open, unrelated parts shrink to their anchor pip. */
      if (openSet !== null && !openSet.has(tile.id)) {
        return {
          kind: 'pip' as const,
          key: partKey(tile.id),
          id: tile.id,
          title: tile.title,
          bucket: tile.bucket
        }
      }
      return {
        kind: 'part' as const,
        key: partKey(tile.id),
        id: tile.id,
        title: tile.title,
        glance: tile.glance,
        bucket: tile.bucket,
        waiting: isWaitingOnDecisions(tile)
      }
    })
  }, [graph, activeArea, openSet])

  /* Presentation: who dims and who lights. Hover changes this only, so
   * the layout never recomputes under the cursor. */
  const presence = useMemo(() => {
    const map = new Map<string, AtlasPresence>()
    if (activeArea === null) {
      for (const area of graph.areas) {
        const key = districtKey(area.name)
        map.set(key, {
          dimmed: chain !== null && !area.tiles.some((tile) => chain.has(tile.id)),
          chained: hoverDistrict === area.name
        })
      }
      return map
    }
    const area = graph.areas.find((candidate) => candidate.name === activeArea)
    if (area === undefined) return map
    for (const tile of area.tiles) {
      const key = partKey(tile.id)
      if (openSet !== null && !openSet.has(tile.id)) {
        map.set(key, { dimmed: true, chained: false })
        continue
      }
      const lit = openSet !== null ? openSet.has(tile.id) : (chain?.has(tile.id) ?? false)
      map.set(key, {
        dimmed: openSet !== null ? !openSet.has(tile.id) : chain !== null && !chain.has(tile.id),
        chained: lit
      })
    }
    return map
  }, [graph, activeArea, chain, hoverDistrict, openSet])

  /* Callouts stay out of the HUD, the key and the open panel. */
  const reserved: ReservedRect[] = useMemo(() => {
    const rects: ReservedRect[] = [
      { x: 0, y: 0, w: Math.min(460, size.w), h: 70 },
      { x: 0, y: size.h - 46, w: Math.min(430, size.w), h: 46 }
    ]
    if (selectedId !== null) {
      rects.push({ x: size.w - ATLAS_PANEL_WIDTH, y: 0, w: ATLAS_PANEL_WIDTH, h: size.h })
    }
    return rects
  }, [size, selectedId])

  const settled = useMemo(() => {
    /* Anchors rest where the camera lands: district, part and panel inset
     * only. The lit chain never moves them, so hovering never re-lays. */
    const rest = {
      district: activeArea,
      part: selectedId,
      chain: null,
      insetRight: selectedId === null ? 0 : ATLAS_PANEL_WIDTH
    }
    return settledAnchors(model, rest, size)
  }, [model, activeArea, selectedId, size])

  return { items, presence, reserved, settled }
}
