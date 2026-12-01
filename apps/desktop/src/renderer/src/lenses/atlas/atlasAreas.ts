import type { NotionRow } from '../../../../../../../packages/protocol/src/index'
import {
  criticalPathIds,
  textOf,
  type AtlasBucket,
  type AtlasTile
} from './atlasModel'
import {
  ATLAS_AREA_FALLBACK,
  ATLAS_AREA_ORDER,
  ATLAS_AREA_OTHER,
  type AtlasSourceConfig
} from './sources'

/* Rows → city: grouping, decision badges, aggregate status, done fraction,
 * cross-district roads, the critical path's district, district placement
 * and form, and edit activity. Pure — no React, no DOM. The grouping reads
 * the Area select first and falls back to the component map in sources.ts,
 * so rows group correctly before Notion carries the field. */

/** Most urgent first: parked waits on a call, then the not-started gap,
 * then the three progress shades brightening toward ready, then done. */
const URGENCY: AtlasBucket[] = ['parked', 'notStarted', 'early', 'progress', 'nearly', 'done']

export function aggregateBucket(buckets: AtlasBucket[]): AtlasBucket {
  let best: AtlasBucket = 'done'
  for (const bucket of buckets) {
    if (URGENCY.indexOf(bucket) < URGENCY.indexOf(best)) best = bucket
  }
  return best
}

/** A part waits on a call when its status is exactly Waiting on decisions. */
export function isWaitingOnDecisions(tile: AtlasTile): boolean {
  return tile.statusLabel.trim().toLowerCase() === 'waiting on decisions'
}

export function areaNameOf(row: NotionRow, config: AtlasSourceConfig): string {
  const direct = textOf(row.properties[config.fields.area]).trim()
  if (direct !== '') return direct
  const component = textOf(row.properties[config.fields.title]).trim()
  return ATLAS_AREA_FALLBACK[component] ?? ATLAS_AREA_OTHER
}

export function areaSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return slug === '' ? 'other' : slug
}

/* Districts: each known area has a fixed place in the city and its own
 * form. Strategy sits at the centre (the HQ); Product and Engineering
 * adjoin on one side, product feeding engineering; Community faces the
 * outside edge; Legal holds the gate between the city and the outside. */
export type DistrictForm = 'tower' | 'cluster' | 'factory' | 'houses' | 'compound'

export interface AtlasPoint {
  x: number
  y: number
}

export const DISTRICT_POSITIONS: Record<string, AtlasPoint> = {
  Strategy: { x: 50, y: 46 },
  Product: { x: 26, y: 28 },
  Engineering: { x: 28, y: 66 },
  'Community and partners': { x: 80, y: 50 },
  'Legal and operations': { x: 62, y: 84 }
}

const DISTRICT_FORMS: Record<string, DistrictForm> = {
  Strategy: 'tower',
  Product: 'cluster',
  Engineering: 'factory',
  'Community and partners': 'houses',
  'Legal and operations': 'compound'
}

export function districtForm(name: string): DistrictForm {
  return DISTRICT_FORMS[name] ?? 'cluster'
}

/* Fixed place for the five known districts; anything extra (including
 * Other) takes a ring slot around the centre. */
export function districtPosition(name: string, extraIndex = 0, extraTotal = 1): AtlasPoint {
  const fixed = DISTRICT_POSITIONS[name]
  if (fixed !== undefined) return fixed
  const total = Math.max(1, extraTotal)
  const angle = ((-90 + (360 * extraIndex) / total) * Math.PI) / 180
  return { x: 50 + 36 * Math.cos(angle), y: 55 + 30 * Math.sin(angle) }
}

/* One position per district name: fixed for the five known districts,
 * ring slots for anything extra, in the given order. */
export function districtPositions(names: string[]): Map<string, AtlasPoint> {
  const extras = names.filter((name) => DISTRICT_POSITIONS[name] === undefined)
  const positions = new Map<string, AtlasPoint>()
  for (const name of names) {
    positions.set(name, districtPosition(name, extras.indexOf(name), extras.length))
  }
  return positions
}

/* Cameras: the plane renders `rotateX(54deg) translate(tx%, ty%) scale(s)`
 * (scale first, then translate, both about the centre), so centring a
 * focus point needs the translate scaled too. */
export interface AtlasCameraSpec {
  tx: number
  ty: number
  s: number
}

/** Fit every district on the board with margin — the top-level camera. */
export function fitCamera(positions: Map<string, AtlasPoint>): AtlasCameraSpec {
  const points = [...positions.values()]
  if (points.length === 0) return { tx: 0, ty: 0, s: 1 }
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const bw = Math.max(12, Math.max(...xs) - Math.min(...xs))
  const bh = Math.max(12, Math.max(...ys) - Math.min(...ys))
  const s = Math.min(80 / bw, 140 / bh, 2)
  return { tx: -s * (cx - 50), ty: -s * (cy - 50), s }
}

export const ZOOM_SCALE = 3

/** Fly one district to the centre, large. */
export function zoomCamera(pos: AtlasPoint): AtlasCameraSpec {
  return { tx: -ZOOM_SCALE * (pos.x - 50), ty: -ZOOM_SCALE * (pos.y - 50), s: ZOOM_SCALE }
}

/* Edit activity: a row counts as active when edited in the last 7 days.
 * Rows without a lastEditedTime count as no activity. */
export const ACTIVITY_WINDOW_MS = 7 * 24 * 3600 * 1000

export function isActiveRow(lastEditedTime: string | null | undefined, nowMs: number): boolean {
  if (lastEditedTime === null || lastEditedTime === undefined || lastEditedTime === '') {
    return false
  }
  const edited = Date.parse(lastEditedTime)
  if (!Number.isFinite(edited)) return false
  return nowMs - edited >= 0 && nowMs - edited <= ACTIVITY_WINDOW_MS
}

export type RoadTraffic = 'still' | 'steady' | 'busy'

/** 0 active parts → a dim, still road; 1–2 → a few slow particles; 3+ → busy. */
export function roadTrafficLevel(activeCount: number): RoadTraffic {
  if (activeCount >= 3) return 'busy'
  if (activeCount >= 1) return 'steady'
  return 'still'
}

export interface AtlasArea {
  name: string
  slug: string
  tiles: AtlasTile[]
  /** Most urgent bucket among the area's parts. */
  bucket: AtlasBucket
  /** Parts waiting on a decision — the district's glanceable badge. */
  decisionCount: number
  /** Fraction of parts Done, 0–1. */
  doneFraction: number
  /** Parts not Done. */
  openCount: number
  /** Parts edited in the last 7 days. */
  activeCount: number
  /** One short status for the label, e.g. "2 decisions". */
  statusWord: string
}

export interface AtlasAreaEdge {
  from: string
  to: string
}

export interface AtlasAreaGraph {
  areas: AtlasArea[]
  /** Deduped district pairs: some part in `to` depends on a part in `from`. */
  edges: AtlasAreaEdge[]
  /** Area pairs the critical path crosses — their roads run wider. */
  criticalEdges: string[]
  /** The area holding the critical path's first not-done step, if any. */
  criticalArea: string | null
}

function statusWordFor(decisionCount: number, openCount: number, bucket: AtlasBucket): string {
  if (decisionCount === 1) return '1 decision'
  if (decisionCount > 1) return `${decisionCount} decisions`
  if (openCount === 0) return 'done'
  if (bucket === 'notStarted') return 'not started'
  return 'on track'
}

export function buildAtlasAreas(
  rows: NotionRow[],
  tiles: AtlasTile[],
  config: AtlasSourceConfig,
  nowMs: number = Date.now()
): AtlasAreaGraph {
  const tileById = new Map(tiles.map((tile) => [tile.id, tile]))
  const rowById = new Map(rows.map((row) => [row.id, row]))
  const areaOfRow = new Map(rows.map((row) => [row.id, areaNameOf(row, config)]))
  const areaOfTile = (id: string): string | undefined => areaOfRow.get(id)

  const memberIds = new Map<string, string[]>()
  for (const row of rows) {
    const tile = tileById.get(row.id)
    if (tile === undefined) continue
    const name = areaOfRow.get(row.id) ?? ATLAS_AREA_OTHER
    const list = memberIds.get(name) ?? []
    list.push(row.id)
    memberIds.set(name, list)
  }

  const known = new Set<string>(ATLAS_AREA_ORDER)
  const orderIndex = (name: string): number =>
    (ATLAS_AREA_ORDER as readonly string[]).indexOf(name)
  const ordered = [...memberIds.keys()].sort((a, b) => {
    const aKnown = known.has(a)
    const bKnown = known.has(b)
    if (aKnown && bKnown) return orderIndex(a) - orderIndex(b)
    if (aKnown) return -1
    if (bKnown) return 1
    if (a === ATLAS_AREA_OTHER) return 1
    if (b === ATLAS_AREA_OTHER) return -1
    return a.localeCompare(b)
  })

  const areas: AtlasArea[] = ordered.map((name) => {
    const ids = memberIds.get(name) ?? []
    const members = ids
      .map((id) => tileById.get(id))
      .filter((tile): tile is AtlasTile => tile !== undefined)
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1))
    const done = members.filter((tile) => tile.bucket === 'done').length
    const openCount = members.length - done
    const decisionCount = members.filter(isWaitingOnDecisions).length
    const bucket = aggregateBucket(members.map((tile) => tile.bucket))
    const activeCount = ids.filter((id) =>
      isActiveRow(rowById.get(id)?.lastEditedTime, nowMs)
    ).length
    return {
      name,
      slug: areaSlug(name),
      tiles: members,
      bucket,
      decisionCount,
      doneFraction: members.length === 0 ? 0 : done / members.length,
      openCount,
      activeCount,
      statusWord: statusWordFor(decisionCount, openCount, bucket)
    }
  })

  const seen = new Set<string>()
  const edges: AtlasAreaEdge[] = []
  for (const tile of tiles) {
    const to = areaOfTile(tile.id)
    if (to === undefined) continue
    for (const dep of tile.depIds) {
      const from = areaOfTile(dep)
      if (from === undefined || from === to) continue
      const key = `${from}>${to}`
      if (seen.has(key)) continue
      seen.add(key)
      edges.push({ from, to })
    }
  }
  edges.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))

  const critical = criticalPathIds(tiles)
  const criticalArea = critical.length === 0 ? null : (areaOfTile(critical[0]) ?? null)

  /* Consecutive critical steps in different areas: their roads run wider,
   * so the blocking chain reads across the city. */
  const criticalSeen = new Set<string>()
  const criticalEdges: string[] = []
  for (let i = 0; i + 1 < critical.length; i += 1) {
    const from = areaOfTile(critical[i])
    const to = areaOfTile(critical[i + 1])
    if (from === undefined || to === undefined || from === to) continue
    const key = `${from}>${to}`
    if (criticalSeen.has(key)) continue
    criticalSeen.add(key)
    criticalEdges.push(key)
  }
  criticalEdges.sort()

  return { areas, edges, criticalEdges, criticalArea }
}
