import type {
  NotionPropertyValue,
  NotionRow
} from '../../../../../../../packages/protocol/src/index'
import type { AtlasSourceConfig } from './sources'

/* Rows → tiles: status buckets, dependency resolution, depth columns,
 * blocked flags and deterministic order. Pure — no React, no DOM. */

/** Status bucket. `early`/`progress`/`nearly` are the three progress
 * shades (brightening toward ready); `parked` holds waiting + parked;
 * `notStarted` is the hollow dashed gap; `done` is finished. */
export type AtlasBucket = 'early' | 'progress' | 'nearly' | 'parked' | 'notStarted' | 'done'

export function statusBucket(status: string): AtlasBucket {
  switch (status.trim().toLowerCase()) {
    case 'early':
      return 'early'
    case 'in progress':
      return 'progress'
    case 'nearly ready':
      return 'nearly'
    case 'parked':
      return 'parked'
    case 'not started':
      return 'notStarted'
    case 'done':
      return 'done'
    default:
      /* Waiting on decisions — and anything unrecognised — parks in
       * `notStarted`/`parked`: unknown degrades to a visible gap, never
       * a crash. A bare "waiting…" prefix also parks. */
      if (status.trim().toLowerCase().startsWith('waiting')) return 'parked'
      return 'notStarted'
  }
}

export interface AtlasDetailField {
  label: string
  value: string
}

export interface AtlasTile {
  id: string
  url: string
  title: string
  /** Raw status label for the detail view. */
  statusLabel: string
  bucket: AtlasBucket
  glance: string
  next: string
  owner: string
  ownerInitial: string
  order: number
  depth: number
  /** True when any (transitive) dependency is not Done — the tile dims. */
  blocked: boolean
  /** Resolved dependency tile ids, in listed order. */
  depIds: string[]
  /** Tiles depending on this one, sorted by (order, title, id). */
  dependentIds: string[]
  /** Nothing depends on this tile — it points into Launch. */
  sink: boolean
  detail: AtlasDetailField[]
}

/* Flat text out of a Notion property value: text/title/select/status →
 * itself, number/checkbox → String, relation arrays → joined, empty → ''. */
export function textOf(value: NotionPropertyValue | undefined): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map((entry) => String(entry)).join(', ')
  return String(value)
}

function orderOf(value: NotionPropertyValue | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value.trim())
    if (value.trim() !== '' && Number.isFinite(parsed)) return parsed
  }
  /* Missing order sorts last, deterministically by title below. */
  return Number.MAX_SAFE_INTEGER
}

/* Raw relation entries → candidate strings. The contract shape is an array
 * of page ids, but a pointed field may hold a JSON-array string of page
 * URLs, a comma list, or order numbers — all resolve quietly. */
function rawEntries(value: NotionPropertyValue | undefined): string[] {
  if (value === null || value === undefined) return []
  if (Array.isArray(value)) return value.map((entry) => String(entry))
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)]
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '-') return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed)) return parsed.map((entry) => String(entry))
    } catch {
      /* Not JSON — fall through to comma splitting. */
    }
  }
  if (trimmed.includes(',')) {
    return trimmed
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '' && part !== '-')
  }
  return [trimmed]
}

/* Page id or page URL → dashless lowercase key for lookup. Titled
 * Notion URLs (…/My-Page-<32hex>) resolve via their trailing id; bare
 * ids, dashed ids and untitled page urls fall through to the slug. */
function idKey(raw: string): string {
  let fragment = raw.trim()
  const slash = fragment.lastIndexOf('/')
  if (slash >= 0) fragment = fragment.slice(slash + 1)
  fragment = fragment.split(/[?#]/)[0]
  const bare = fragment.match(/([0-9a-fA-F]{32})/)
  if (bare) return bare[1].toLowerCase()
  const dashed = fragment.match(
    /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
  )
  if (dashed) return dashed[1].toLowerCase().replace(/-/g, '')
  return fragment.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function ownerInitialOf(owner: string): string {
  const match = owner.match(/[A-Za-z0-9]/)
  return match ? match[0].toUpperCase() : ''
}

/* Dependency arrows to skip when the graph has a cycle: one DFS over
 * the dependency edges (tile → its deps), each gray hit marking the
 * arrow dep → tile as ignored. One set shared by depth columns, edge
 * drawing and the critical path, so a kept arrow always runs strictly
 * forward in depth and cycles terminate everywhere. Starts and dep
 * order follow the input order, which is deterministic for one dataset. */
export function dependencyBackEdges(ids: string[], depsOf: (id: string) => string[]): Set<string> {
  const known = new Set(ids)
  const color = new Map<string, 'gray' | 'black'>()
  const ignored = new Set<string>()
  function visit(id: string): void {
    color.set(id, 'gray')
    for (const dep of depsOf(id)) {
      if (!known.has(dep)) continue
      if (color.get(dep) === 'gray') {
        ignored.add(`${dep}>${id}`)
        continue
      }
      if (!color.has(dep)) visit(dep)
    }
    color.set(id, 'black')
  }
  for (const id of ids) {
    if (!color.has(id)) visit(id)
  }
  return ignored
}

export function buildAtlasTiles(rows: NotionRow[], config: AtlasSourceConfig): AtlasTile[] {
  const fields = config.fields
  const byKey = new Map<string, NotionRow>()
  const byOrder = new Map<number, NotionRow>()
  for (const row of rows) {
    const key = idKey(row.id)
    if (key !== '' && !byKey.has(key)) byKey.set(key, row)
    const order = orderOf(row.properties[fields.order])
    if (order !== Number.MAX_SAFE_INTEGER && !byOrder.has(order)) byOrder.set(order, row)
  }

  /* Resolve each row's dependency entries to row ids. Unknown, empty and
   * self references are ignored — a missing Depends on means no arrows. */
  const depIdsById = new Map<string, string[]>()
  for (const row of rows) {
    const resolved: string[] = []
    for (const entry of rawEntries(row.properties[fields.dependsOn])) {
      const trimmed = entry.trim()
      if (trimmed === '' || trimmed === '-') continue
      let target: NotionRow | undefined
      if (/^\d+$/.test(trimmed)) {
        target = byOrder.get(Number(trimmed))
      } else {
        target = byKey.get(idKey(trimmed))
      }
      if (target === undefined || target.id === row.id) continue
      if (!resolved.includes(target.id)) resolved.push(target.id)
    }
    depIdsById.set(row.id, resolved)
  }

  const depsOf = (id: string): string[] => depIdsById.get(id) ?? []
  const ignored = dependencyBackEdges(
    rows.map((row) => row.id),
    depsOf
  )

  /* Depth = longest dependency chain above the tile; rows with no deps sit
   * in column 0. Back-edges are ignored so cycles terminate. */
  const depthMemo = new Map<string, number>()
  function depthOf(id: string, stack: Set<string>): number {
    const known = depthMemo.get(id)
    if (known !== undefined) return known
    if (stack.has(id)) return 0
    stack.add(id)
    let depth = 0
    for (const dep of depsOf(id)) {
      if (ignored.has(`${dep}>${id}`) || stack.has(dep)) continue
      depth = Math.max(depth, depthOf(dep, stack) + 1)
    }
    stack.delete(id)
    depthMemo.set(id, depth)
    return depth
  }

  const bucketOf = new Map<string, AtlasBucket>()
  for (const row of rows) {
    bucketOf.set(row.id, statusBucket(textOf(row.properties[fields.status])))
  }

  /* Blocked = any transitive dependency not Done. Roots (no deps) are the
   * tiles that can move today, so they stay bright. */
  const blockedMemo = new Map<string, boolean>()
  function blockedBy(id: string, stack: Set<string>): boolean {
    const known = blockedMemo.get(id)
    if (known !== undefined) return known
    if (stack.has(id)) return false
    stack.add(id)
    let blocked = false
    for (const dep of depsOf(id)) {
      if (stack.has(dep)) continue
      if (bucketOf.get(dep) !== 'done' || blockedBy(dep, stack)) {
        blocked = true
        break
      }
    }
    stack.delete(id)
    blockedMemo.set(id, blocked)
    return blocked
  }

  const tiles: AtlasTile[] = rows.map((row) => {
    const props = row.properties
    const title = textOf(props[fields.title]).trim() || 'Untitled'
    const statusLabel = textOf(props[fields.status]).trim()
    const owner = textOf(props[fields.owner]).trim()
    const detail: AtlasDetailField[] = []
    for (const label of config.detailFields) {
      const value = textOf(props[label]).trim()
      if (value !== '') detail.push({ label, value })
    }
    return {
      id: row.id,
      url: row.url,
      title,
      statusLabel,
      bucket: bucketOf.get(row.id) ?? 'notStarted',
      glance: textOf(props[fields.glance]).trim(),
      next: textOf(props[fields.next]).trim(),
      owner,
      ownerInitial: ownerInitialOf(owner),
      order: orderOf(props[fields.order]),
      depth: depthOf(row.id, new Set()),
      blocked: blockedBy(row.id, new Set()),
      depIds: depsOf(row.id),
      dependentIds: [],
      sink: true,
      detail
    }
  })

  /* Reverse edges, sorted for deterministic critical-path ties. */
  const byId = new Map(tiles.map((tile) => [tile.id, tile]))
  for (const tile of tiles) {
    for (const dep of tile.depIds) {
      byId.get(dep)?.dependentIds.push(tile.id)
    }
  }
  const byOrderTitle: (a: AtlasTile, b: AtlasTile) => number = (a, b) =>
    a.order - b.order || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1)
  for (const tile of tiles) {
    tile.dependentIds.sort((a, b) => {
      const left = byId.get(a)
      const right = byId.get(b)
      if (left === undefined || right === undefined) return a < b ? -1 : 1
      return byOrderTitle(left, right)
    })
    tile.sink = tile.dependentIds.length === 0
  }
  return tiles
}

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
 * on), so the chain runs toward launch. Ties break deterministically by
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
