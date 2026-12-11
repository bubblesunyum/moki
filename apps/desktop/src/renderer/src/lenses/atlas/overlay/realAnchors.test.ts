import { describe, expect, it } from 'vitest'
import { buildAtlasTiles } from '../atlasModel'
import { buildAtlasAreas, isWaitingOnDecisions } from '../atlasAreas'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import { GREATER_BETA } from '../sources'
import { buildSceneModel } from '../scene/sceneModel'
import { settledAnchors } from '../scene/cameraRig'
import { ATLAS_PANEL_WIDTH } from './AtlasPanel'
import { districtKey, partKey, type AnchorMap, type SceneView, type StageSize } from '../scene/contract'
import { ATLAS_CALLOUT_MARGIN, RELAXED_RUN, layoutCallouts } from './calloutLayout'
import type { AtlasCalloutItem } from './calloutTypes'

/* The layout against the real camera: fixture model → settled anchors →
 * callouts. Top plus all five districts plus one open part, at three
 * stage sizes. At rest every callout's building is on stage; boxes never overlap and no leader crosses another
 * box. Never fixed numbers: anchors move under us, only `settledAnchors`
 * counts. */

const TILES = buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA)
const GRAPH = buildAtlasAreas(ATLAS_FIXTURES, TILES, GREATER_BETA)
const MODEL = buildSceneModel(GRAPH, true)
const BY_ID = new Map(TILES.map((tile) => [tile.id, tile]))

const SIZES: StageSize[] = [
  { w: 1000, h: 700 },
  { w: 1342, h: 956 },
  { w: 1800, h: 1000 }
]

const VOUCHING_ID = '41e27adf-afd7-818b-b90e-dffb6fed36c2'

function districtItems(): AtlasCalloutItem[] {
  return GRAPH.areas.map((area) => ({
    kind: 'district' as const,
    key: districtKey(area.name),
    name: area.name,
    parts: area.tiles.map((tile) => ({ id: tile.id, bucket: tile.bucket })),
    decisionCount: area.tiles.filter(isWaitingOnDecisions).length
  }))
}

function partItems(district: string, openId: string | null = null): AtlasCalloutItem[] {
  const area = GRAPH.areas.find((candidate) => candidate.name === district)
  if (area === undefined) return []
  const open = openId === null ? null : BY_ID.get(openId) ?? null
  const openSet =
    open === null ? null : new Set([open.id, ...open.depIds, ...open.dependentIds])
  return area.tiles.map((tile) => {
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
}

interface ViewSpec {
  name: string
  view: SceneView
  items: AtlasCalloutItem[]
}

const PRODUCT_OPEN: ViewSpec = {
  name: 'Product open',
  view: { district: 'Product', part: VOUCHING_ID, chain: null, insetRight: ATLAS_PANEL_WIDTH },
  items: partItems('Product', VOUCHING_ID)
}

const VIEWS: ViewSpec[] = [
  {
    name: 'top',
    view: { district: null, part: null, chain: null, insetRight: 0 },
    items: districtItems()
  },
  ...GRAPH.areas.map((area) => ({
    name: area.name,
    view: { district: area.name, part: null, chain: null, insetRight: 0 } as SceneView,
    items: partItems(area.name)
  })),
  PRODUCT_OPEN
]

function chromeReserved(size: StageSize, panel: boolean): Array<{ x: number; y: number; w: number; h: number }> {
  const rects = [
    { x: 0, y: 0, w: Math.min(460, size.w), h: 70 },
    { x: 0, y: size.h - 46, w: Math.min(430, size.w), h: 46 }
  ]
  if (panel) rects.push({ x: size.w - ATLAS_PANEL_WIDTH, y: 0, w: ATLAS_PANEL_WIDTH, h: size.h })
  return rects
}

interface Rect {
  left: number
  right: number
  top: number
  bottom: number
}

describe('real anchors', () => {
  for (const size of SIZES) {
    for (const spec of VIEWS) {
      it(`lays out ${spec.name} at ${size.w}x${size.h} without overlap or crossings`, () => {
        const settled = settledAnchors(MODEL, spec.view, size)
        for (const item of spec.items) {
          const anchor = settled.get(item.key)
          expect(anchor, `${spec.name}: anchor for ${item.key}`).toBeDefined()
          if (spec.view.part === null) expect(anchor?.visible, `${spec.name}: ${item.key} on stage`).toBe(true)
        }
        const reserved = chromeReserved(size, spec.view.part !== null)
        const layout = layoutCallouts(spec.items, settled, size, reserved)
        const offsets = layout.offsets
        expect(offsets.size).toBe(spec.items.length)
        const rects = new Map<string, Rect>()
        for (const item of spec.items) {
          const a = settled.get(item.key) as NonNullable<ReturnType<AnchorMap['get']>>
          const o = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
          const box = { x: a.x + o.dx, y: a.y + o.dy, w: o.w, h: o.h }
          rects.set(item.key, {
            left: box.x,
            right: box.x + box.w,
            top: box.y,
            bottom: box.y + box.h
          })
          /* Always on stage, even when the anchor sits off it. */
          expect(box.x, `${spec.name}: ${item.key} left margin`).toBeGreaterThanOrEqual(
            ATLAS_CALLOUT_MARGIN - 0.5
          )
          expect(box.y, `${spec.name}: ${item.key} top margin`).toBeGreaterThanOrEqual(
            ATLAS_CALLOUT_MARGIN - 0.5
          )
          expect(box.x + box.w, `${spec.name}: ${item.key} right margin`).toBeLessThanOrEqual(
            size.w - ATLAS_CALLOUT_MARGIN + 0.5
          )
          expect(box.y + box.h, `${spec.name}: ${item.key} bottom margin`).toBeLessThanOrEqual(
            size.h - ATLAS_CALLOUT_MARGIN + 0.5
          )
          /* Above its anchor wherever room allows — never below when the
           * box fits upstairs. Pips sit on their anchor by design. */
          if (
            item.kind !== 'pip' &&
            !layout.pipKeys.has(item.key) &&
            a.visible &&
            a.y - o.h - ATLAS_CALLOUT_MARGIN >= ATLAS_CALLOUT_MARGIN
          ) {
            expect(
              box.y + o.h,
              `${spec.name}: ${item.key} sits above its anchor`
            ).toBeLessThanOrEqual(a.y + 1)
          }
          /* The shelf caps at 120px — relaxed to RELAXED_RUN for a card
           * the layout moved off a building when nothing closer clears. */
          const ex = Math.min(Math.max(a.x, box.x), box.x + box.w)
          expect(
            Math.abs(a.x - ex),
            `${spec.name}: ${item.key} leader run`
          ).toBeLessThanOrEqual(RELAXED_RUN + 0.5)
        }
        for (let i = 0; i < spec.items.length; i += 1) {
          for (let j = i + 1; j < spec.items.length; j += 1) {
            const a = rects.get(spec.items[i].key) as Rect
            const b = rects.get(spec.items[j].key) as Rect
            const hit = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
            expect(hit, `${spec.name}: ${spec.items[i].key} overlaps ${spec.items[j].key}`).toBe(false)
          }
        }
        for (const item of spec.items) {
          const a = settled.get(item.key) as NonNullable<ReturnType<AnchorMap['get']>>
          if (!a.visible) continue
          const o = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
          const shelfY = a.y + o.dy + o.h
          const top = Math.min(shelfY, a.y)
          const bottom = Math.max(shelfY, a.y)
          if (bottom - top < 4) continue
          for (const other of spec.items) {
            if (other.key === item.key) continue
            const r = rects.get(other.key) as Rect
            const crosses =
              a.x > r.left + 2 && a.x < r.right - 2 && top < r.bottom - 2 && bottom > r.top + 2
            expect(crosses, `${spec.name}: leader of ${item.key} crosses ${other.key}`).toBe(false)
          }
        }
      })
    }
  }
})
