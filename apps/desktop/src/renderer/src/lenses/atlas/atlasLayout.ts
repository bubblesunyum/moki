import { dependencyBackEdges, type AtlasTile } from './atlasModel'

/* Tiles → geometry: columns by dependency depth, orthogonal edges routed
 * in the gap channel left of their target column (never through tiles),
 * and the critical path. Pure — the lens only scales the design space. */

export const ATLAS_LAUNCH_ID = '__launch'

export interface AtlasTileRect {
  id: string
  kind: 'tile' | 'launch'
  column: number
  x: number
  y: number
  w: number
  h: number
}

export interface AtlasPoint {
  x: number
  y: number
}

export interface AtlasEdgePath {
  from: string
  to: string
  /** Full orthogonal polyline, endpoints included. */
  points: AtlasPoint[]
  d: string
  critical: boolean
}

export interface AtlasLayout {
  width: number
  height: number
  tiles: AtlasTileRect[]
  edges: AtlasEdgePath[]
  /** Tile ids root → sink of the longest not-done chain into Launch. */
  critical: string[]
  columnCount: number
}

export const ATLAS_TILE_W = 208
export const ATLAS_TILE_H = 124
const ATLAS_COL_GAP = 28
const ATLAS_ROW_GAP = 14
const ATLAS_TOP = 8
const ATLAS_PAD_X = 20
const ATLAS_PAD_BOTTOM = 20
/* Horizontal runs keep this clearance from tile bodies when threading gaps. */
const ATLAS_CLEAR = 4

function compareTiles(a: AtlasTile, b: AtlasTile): number {
  return a.order - b.order || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1)
}

function chainLess(a: AtlasTile[], b: AtlasTile[]): number {
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i += 1) {
    const order = compareTiles(a[i], b[i])
    if (order !== 0) return order
  }
  return a.length - b.length
}

/* Longest chain of not-done tiles ending at a sink (a tile nothing depends
 * on), so the chain runs into Launch. Ties break deterministically by
 * (order, title, id) — on the GREATER graph, Vouching (order 2) wins over
 * Support stats (order 3). The shared back-edge set leaves a DAG, so plain
 * memoization terminates; when no not-done chain reaches a sink the path
 * is empty. */
export function criticalPathIds(tiles: AtlasTile[]): string[] {
  const byId = new Map(tiles.map((tile) => [tile.id, tile]))
  const live = new Set(tiles.filter((tile) => tile.bucket !== 'done').map((tile) => tile.id))
  const ignored = dependencyBackEdges(
    tiles.map((tile) => tile.id),
    (id) => byId.get(id)?.depIds ?? []
  )
  const memo = new Map<string, AtlasTile[] | null>()

  function best(id: string): AtlasTile[] | null {
    const known = memo.get(id)
    if (known !== undefined) return known
    const tile = byId.get(id)
    if (tile === undefined || !live.has(id)) {
      memo.set(id, null)
      return null
    }
    let out: AtlasTile[] | null = tile.sink ? [tile] : null
    for (const depId of tile.dependentIds) {
      if (!live.has(depId) || ignored.has(`${id}>${depId}`)) continue
      const tail = best(depId)
      if (tail === null) continue
      const candidate = [tile, ...tail]
      const longer = out === null || candidate.length > out.length
      const tied = out !== null && candidate.length === out.length && chainLess(candidate, out) < 0
      if (longer || tied) out = candidate
    }
    memo.set(id, out)
    return out
  }

  let winner: AtlasTile[] | null = null
  for (const tile of [...tiles].sort(compareTiles)) {
    const candidate = best(tile.id)
    if (candidate === null) continue
    const longer = winner === null || candidate.length > winner.length
    const tied =
      winner !== null && candidate.length === winner.length && chainLess(candidate, winner) < 0
    if (longer || tied) winner = candidate
  }
  return winner === null ? [] : winner.map((tile) => tile.id)
}

/* Free horizontal bands of a column: the design-space y ranges no tile
 * body touches (with clearance). A transit run must sit inside the
 * intersection of every intermediate column's bands. */
function freeBands(rects: AtlasTileRect[], top: number, bottom: number): Array<[number, number]> {
  const taken = rects
    .map((rect) => [rect.y - ATLAS_CLEAR, rect.y + rect.h + ATLAS_CLEAR] as [number, number])
    .sort((a, b) => a[0] - b[0])
  const bands: Array<[number, number]> = []
  let cursor = top
  for (const [start, end] of taken) {
    if (start > cursor) bands.push([cursor, start])
    cursor = Math.max(cursor, end)
  }
  if (cursor < bottom) bands.push([cursor, bottom])
  return bands
}

function intersectBands(
  a: Array<[number, number]>,
  b: Array<[number, number]>
): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0])
    const end = Math.min(a[i][1], b[j][1])
    if (start < end) out.push([start, end])
    if (a[i][1] < b[j][1]) i += 1
    else j += 1
  }
  return out
}

function pickTransitY(
  y1: number,
  y2: number,
  between: AtlasTileRect[][],
  top: number,
  bottom: number
): number {
  let bands: Array<[number, number]> = [[top, bottom]]
  for (const column of between) {
    bands = intersectBands(bands, freeBands(column, top, bottom))
  }
  if (bands.length === 0) return Math.round(y1)
  /* The row gutter's centre — never a tile border. */
  const target = (y1 + y2) / 2
  let pick = (bands[0][0] + bands[0][1]) / 2
  let distance = Math.abs(pick - target)
  for (const [start, end] of bands) {
    const candidate = (start + end) / 2
    const next = Math.abs(candidate - target)
    if (next < distance) {
      distance = next
      pick = candidate
    }
  }
  return Math.round(pick)
}

function pathD(points: AtlasPoint[]): string {
  const [head, ...tail] = points
  let d = `M${head.x} ${head.y}`
  let cursor = head
  for (const point of tail) {
    if (point.x === cursor.x && point.y === cursor.y) continue
    if (point.x === cursor.x) d += `V${point.y}`
    else if (point.y === cursor.y) d += `H${point.x}`
    else d += `L${point.x} ${point.y}`
    cursor = point
  }
  return d
}

/* True when an axis-aligned polyline crosses a tile body it does not
 * terminate on. Boundary touches (endpoints on tile edges, runs along gap
 * lanes) do not count — only proper interior crossings. */
export function polylineHitsTiles(
  points: AtlasPoint[],
  rects: AtlasTileRect[],
  ignore: Set<string>
): boolean {
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i]
    const b = points[i + 1]
    const horizontal = a.y === b.y
    const vertical = a.x === b.x
    if (!horizontal && !vertical) continue
    const loX = Math.min(a.x, b.x)
    const hiX = Math.max(a.x, b.x)
    const loY = Math.min(a.y, b.y)
    const hiY = Math.max(a.y, b.y)
    for (const rect of rects) {
      if (ignore.has(rect.id)) continue
      if (horizontal) {
        const crosses =
          a.y > rect.y + 1 &&
          a.y < rect.y + rect.h - 1 &&
          loX < rect.x + rect.w - 1 &&
          hiX > rect.x + 1
        if (crosses) return true
      } else {
        const crosses =
          a.x > rect.x + 1 &&
          a.x < rect.x + rect.w - 1 &&
          loY < rect.y + rect.h - 1 &&
          hiY > rect.y + 1
        if (crosses) return true
      }
    }
  }
  return false
}

function sortRects(rects: AtlasTileRect[]): AtlasTileRect[][] {
  const columns: AtlasTileRect[][] = []
  for (const rect of rects) {
    while (columns.length <= rect.column) columns.push([])
    columns[rect.column].push(rect)
  }
  for (const column of columns) column.sort((a, b) => a.y - b.y)
  return columns
}

export function layoutAtlas(tiles: AtlasTile[]): AtlasLayout {
  const ordered = [...tiles].sort(compareTiles)
  const columns: AtlasTile[][] = []
  for (const tile of ordered) {
    while (columns.length <= tile.depth) columns.push([])
    columns[tile.depth].push(tile)
  }
  /* Rows within a column sort by Order — the depth pass above already
   * preserves it, but re-sort per column to be explicit. */
  for (const column of columns) column.sort(compareTiles)

  const rows = Math.max(1, ...columns.map((column) => column.length))
  const columnCount = columns.length + 1
  const width = ATLAS_PAD_X * 2 + columnCount * ATLAS_TILE_W + (columnCount - 1) * ATLAS_COL_GAP
  const height = ATLAS_TOP + rows * ATLAS_TILE_H + (rows - 1) * ATLAS_ROW_GAP + ATLAS_PAD_BOTTOM

  const colX = (column: number): number => ATLAS_PAD_X + column * (ATLAS_TILE_W + ATLAS_COL_GAP)
  const laneX = (column: number): number => colX(column) + ATLAS_TILE_W + ATLAS_COL_GAP / 2

  const rects: AtlasTileRect[] = []
  const byId = new Map<string, AtlasTileRect>()
  columns.forEach((column, depth) => {
    column.forEach((tile, index) => {
      const rect: AtlasTileRect = {
        id: tile.id,
        kind: 'tile',
        column: depth,
        x: colX(depth),
        y: ATLAS_TOP + index * (ATLAS_TILE_H + ATLAS_ROW_GAP),
        w: ATLAS_TILE_W,
        h: ATLAS_TILE_H
      }
      rects.push(rect)
      byId.set(tile.id, rect)
    })
  })

  /* The Launch tile stands alone in the final column, centred on the tile
   * area so sinks converge on it from above and below. */
  const launchColumn = columns.length
  const launch: AtlasTileRect = {
    id: ATLAS_LAUNCH_ID,
    kind: 'launch',
    column: launchColumn,
    x: colX(launchColumn),
    y: Math.round(
      ATLAS_TOP + (rows * ATLAS_TILE_H + (rows - 1) * ATLAS_ROW_GAP - ATLAS_TILE_H) / 2
    ),
    w: ATLAS_TILE_W,
    h: ATLAS_TILE_H
  }
  rects.push(launch)
  byId.set(ATLAS_LAUNCH_ID, launch)
  const byColumn = sortRects(rects)

  const tileById = new Map(tiles.map((tile) => [tile.id, tile]))
  const ignored = dependencyBackEdges(
    tiles.map((tile) => tile.id),
    (id) => tileById.get(id)?.depIds ?? []
  )

  const criticalList = criticalPathIds(tiles)
  const criticalEdges = new Set<string>()
  for (let i = 0; i + 1 < criticalList.length; i += 1) {
    criticalEdges.add(`${criticalList[i]}>${criticalList[i + 1]}`)
  }
  if (criticalList.length > 0) {
    const last = byId.get(criticalList[criticalList.length - 1])
    if (last !== undefined) {
      const tile = tiles.find((entry) => entry.id === last.id)
      if (tile !== undefined && tile.sink) criticalEdges.add(`${last.id}>${ATLAS_LAUNCH_ID}`)
    }
  }

  /* Every kept arrow, grouped by the gap channel left of its target so
   * each edge gets its own lane offset — no two edges share a line. */
  interface DrawEdge {
    from: string
    to: string
  }
  const draws: DrawEdge[] = []
  for (const tile of ordered) {
    for (const dep of [...tile.depIds].sort()) draws.push({ from: dep, to: tile.id })
  }
  for (const sink of ordered.filter((tile) => tile.sink)) {
    /* Only the critical path earns a drawn line into Launch — every
     * other sink feeds it implicitly, keeping the middle empty. */
    if (criticalEdges.has(`${sink.id}>${ATLAS_LAUNCH_ID}`)) {
      draws.push({ from: sink.id, to: ATLAS_LAUNCH_ID })
    }
  }
  const kept = draws.filter((edge) => !ignored.has(`${edge.from}>${edge.to}`))

  /* Every vertical run lives in a gap channel. Greedy-color each gap's
   * verticals onto lane offsets so no two overlapping runs share a line:
   * first-fit over centred candidates, which keeps parallel edges in a
   * tight bus without ever touching a tile border. */
  interface VerticalRun {
    key: string
    gap: number
    lo: number
    hi: number
  }
  interface EdgeGeometry {
    key: string
    from: AtlasTileRect
    to: AtlasTileRect
    y1: number
    y2: number
    transitY: number | null
  }
  const geometries = new Map<string, EdgeGeometry>()
  const runs: VerticalRun[] = []
  for (const edge of kept) {
    const key = `${edge.from}>${edge.to}`
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (from === undefined || to === undefined) continue
    const y1 = Math.round(from.y + from.h / 2)
    const y2 = Math.round(to.y + to.h / 2)
    let transitY: number | null = null
    if (to.column > from.column + 1) {
      const between = byColumn.slice(from.column + 1, to.column)
      transitY = pickTransitY(y1, y2, between, ATLAS_TOP, height - ATLAS_PAD_BOTTOM)
    }
    geometries.set(key, { key, from, to, y1, y2, transitY })
    if (to.column === from.column + 1) {
      if (y2 !== y1) {
        runs.push({ key, gap: to.column - 1, lo: Math.min(y1, y2), hi: Math.max(y1, y2) })
      }
    } else if (to.column > from.column + 1 && transitY !== null) {
      if (transitY !== y1) {
        runs.push({ key, gap: from.column, lo: Math.min(y1, transitY), hi: Math.max(y1, transitY) })
      }
      if (y2 !== transitY) {
        runs.push({
          key,
          gap: to.column - 1,
          lo: Math.min(transitY, y2),
          hi: Math.max(transitY, y2)
        })
      }
    }
  }
  /* Lanes sit on 6px centres around the gap middle — short elbows,
   * never a bundled stripe along a tile border. */
  const LANE_CANDIDATES = [0, -6, 6, -12, 12]
  /* Offset per vertical run, keyed `${edgeKey}@${gap}` — one edge may
   * hold different lanes in its two gap channels. */
  const laneOffset = new Map<string, number>()
  const runsByGap = new Map<number, VerticalRun[]>()
  for (const run of runs) {
    const list = runsByGap.get(run.gap) ?? []
    list.push(run)
    runsByGap.set(run.gap, list)
  }
  for (const list of runsByGap.values()) {
    list.sort((a, b) => a.lo - b.lo || (a.key < b.key ? -1 : 1))
    const placed: Array<{ offset: number; lo: number; hi: number }> = []
    for (const run of list) {
      let offset = LANE_CANDIDATES[LANE_CANDIDATES.length - 1]
      for (const candidate of LANE_CANDIDATES) {
        const overlaps = (entry: { lo: number; hi: number }): boolean =>
          Math.min(entry.hi, run.hi) - Math.max(entry.lo, run.lo) > 0
        const clash = placed.some((entry) => entry.offset === candidate && overlaps(entry))
        if (!clash) {
          offset = candidate
          break
        }
      }
      placed.push({ offset, lo: run.lo, hi: run.hi })
      laneOffset.set(`${run.key}@${run.gap}`, offset)
    }
  }

  const edges: AtlasEdgePath[] = []
  function route(fromId: string, toId: string): void {
    const key = `${fromId}>${toId}`
    const geometry = geometries.get(key)
    if (geometry === undefined) return
    const { from, to, y1, y2, transitY } = geometry
    const x1 = from.x + from.w
    const x2 = to.x
    const offsetIn = (gap: number): number => laneOffset.get(`${key}@${gap}`) ?? 0
    const points: AtlasPoint[] = [{ x: x1, y: y1 }]
    if (to.column === from.column + 1) {
      /* Adjacent: jog into this edge's lane of the target gap channel,
       * run to the target height, stub in. */
      const lane = laneX(from.column) + offsetIn(to.column - 1)
      if (lane !== x1) points.push({ x: lane, y: y1 })
      if (y2 !== y1) points.push({ x: lane, y: y2 })
    } else if (to.column > from.column + 1 && transitY !== null) {
      /* Spanning: jog into the source gap, transit at a height that is
       * free across every intermediate column, then run the target gap
       * lane into the target. */
      const laneA = laneX(from.column) + offsetIn(from.column)
      const laneB = laneX(to.column - 1) + offsetIn(to.column - 1)
      if (laneA !== x1 || transitY !== y1) points.push({ x: laneA, y: y1 })
      if (transitY !== y1) points.push({ x: laneA, y: transitY })
      if (laneB !== laneA) points.push({ x: laneB, y: transitY })
      if (y2 !== transitY) points.push({ x: laneB, y: y2 })
    } else {
      /* Defensive: kept arrows always run forward in depth, so this
       * only fires on inconsistent input — draw a plain elbow. */
      if (x2 !== x1) points.push({ x: x2, y: y1 })
    }
    const last = points[points.length - 1]
    if (x2 !== last.x || y2 !== last.y) points.push({ x: x2, y: y2 })
    edges.push({
      from: fromId,
      to: toId,
      points,
      d: pathD(points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }))),
      critical: criticalEdges.has(key)
    })
  }

  for (const edge of kept) route(edge.from, edge.to)

  /* Deterministic edge order for stable renders and snapshots. */
  edges.sort((a, b) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0
  )

  return { width, height, tiles: rects, edges, critical: criticalList, columnCount }
}
