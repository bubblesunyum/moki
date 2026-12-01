import { describe, expect, it } from 'vitest'
import type { NotionRow } from '../../../../../../../packages/protocol/src/index'
import { ATLAS_LAUNCH_ID, criticalPathIds, layoutAtlas, polylineHitsTiles } from './atlasLayout'
import { buildAtlasTiles } from './atlasModel'
import { ATLAS_FIXTURES } from './atlasFixtures'
import { GREATER_BETA } from './sources'

const FIELDS = GREATER_BETA.fields

function titled(
  name: string,
  order: number,
  extra: Record<string, string | number | boolean | string[] | null> = {}
): NotionRow {
  return {
    id: `id-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    url: `https://example.com/${name}`,
    properties: { [FIELDS.title]: name, [FIELDS.order]: order, ...extra }
  }
}

const tiles = buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA)
const layout = layoutAtlas(tiles)

function rectOf(id: string): {
  x: number
  y: number
  w: number
  h: number
  column: number
  kind: string
} {
  const rect = layout.tiles.find((entry) => entry.id === id)
  if (!rect) throw new Error(`missing rect ${id}`)
  return rect
}

describe('layoutAtlas on the GREATER graph', () => {
  it('places 13 tiles plus one centred Launch tile in the final column', () => {
    expect(layout.tiles.filter((rect) => rect.kind === 'tile')).toHaveLength(13)
    const launch = rectOf(ATLAS_LAUNCH_ID)
    expect(launch.kind).toBe('launch')
    const maxTileColumn = Math.max(
      ...layout.tiles.filter((rect) => rect.kind === 'tile').map((rect) => rect.column)
    )
    expect(launch.column).toBe(maxTileColumn + 1)
    expect(layout.columnCount).toBe(maxTileColumn + 2)
    /* Launch centres on the tile area, not the top. */
    const tops = layout.tiles.filter((rect) => rect.kind === 'tile').map((rect) => rect.y)
    expect(launch.y).toBeGreaterThan(Math.min(...tops))
  })

  it('never overlaps two tile rects', () => {
    const rects = layout.tiles
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i]
        const b = rects[j]
        const overlaps = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
        expect(overlaps, `${a.id} overlaps ${b.id}`).toBe(false)
      }
    }
  })

  it('sorts rows within a column by Order', () => {
    const byColumn = new Map<number, string[]>()
    for (const rect of layout.tiles) {
      if (rect.kind !== 'tile') continue
      const tile = tiles.find((entry) => entry.id === rect.id)
      if (!tile) throw new Error(`missing tile ${rect.id}`)
      const list = byColumn.get(rect.column) ?? []
      list.push(tile.title)
      byColumn.set(rect.column, list)
    }
    const orderOf = (title: string): number =>
      tiles.find((entry) => entry.title === title)?.order ?? -1
    for (const list of byColumn.values()) {
      const orders = list.map(orderOf)
      expect([...orders].sort((a, b) => a - b)).toEqual(orders)
    }
  })

  it('draws only the critical-path edge into Launch', () => {
    /* Other sinks feed Launch implicitly — no long grey buses across
     * the middle. The one drawn edge is Launch ops', on the critical
     * path, arriving at the launch tile's centre. */
    const launchEdges = layout.edges.filter((edge) => edge.to === ATLAS_LAUNCH_ID)
    expect(launchEdges).toHaveLength(1)
    const byTitle = new Map(tiles.map((entry) => [entry.title, entry.id]))
    expect(launchEdges[0].from).toBe(byTitle.get('Launch ops'))
    expect(launchEdges[0].critical).toBe(true)
    const launch = rectOf(ATLAS_LAUNCH_ID)
    const arrival = launchEdges[0].points[launchEdges[0].points.length - 1]
    expect(arrival.x).toBe(launch.x)
    expect(arrival.y).toBe(Math.round(launch.y + launch.h / 2))
  })

  it('flags exactly the critical chain edges, ending at Launch', () => {
    const critical = layout.edges.filter((edge) => edge.critical)
    const keys = critical.map((edge) => `${edge.from}>${edge.to}`)
    const byTitle = new Map(tiles.map((tile) => [tile.title, tile.id]))
    const id = (title: string): string => byTitle.get(title) ?? title
    expect(keys).toContain(`${id('Vouching and check-out')}>${id('Product flows')}`)
    expect(keys).toContain(`${id('Product flows')}>${id('Engineering build')}`)
    expect(keys).toContain(`${id('Engineering build')}>${id('Launch ops')}`)
    expect(keys).toContain(`${id('Launch ops')}>${ATLAS_LAUNCH_ID}`)
    /* The tied Support-stats leg stays thin. */
    expect(keys).not.toContain(`${id('Support stats')}>${id('Product flows')}`)
    expect(keys).toHaveLength(4)
  })

  it('routes every edge through gaps, never through a tile', () => {
    for (const edge of layout.edges) {
      const ignore = new Set([edge.from, edge.to])
      expect(
        polylineHitsTiles(edge.points, layout.tiles, ignore),
        `edge ${edge.from}>${edge.to} crosses a tile`
      ).toBe(false)
    }
  })

  it('gives every edge its own lane: no two verticals share a line', () => {
    interface Vertical {
      x: number
      lo: number
      hi: number
      key: string
    }
    const verticals: Vertical[] = []
    for (const edge of layout.edges) {
      for (let i = 0; i + 1 < edge.points.length; i += 1) {
        const a = edge.points[i]
        const b = edge.points[i + 1]
        if (a.x === b.x && Math.abs(a.y - b.y) > 0.5) {
          verticals.push({
            x: a.x,
            lo: Math.min(a.y, b.y),
            hi: Math.max(a.y, b.y),
            key: `${edge.from}>${edge.to}`
          })
        }
      }
    }
    for (let i = 0; i < verticals.length; i += 1) {
      for (let j = i + 1; j < verticals.length; j += 1) {
        const a = verticals[i]
        const b = verticals[j]
        if (Math.abs(a.x - b.x) > 0.5) continue
        const overlap = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo)
        expect(overlap, `${a.key} shares a vertical with ${b.key}`).toBeLessThanOrEqual(0.5)
      }
    }
  })

  it('draws no launch line without a critical path', () => {
    const done = buildAtlasTiles(
      ATLAS_FIXTURES.map((row) => ({
        ...row,
        properties: { ...row.properties, Status: 'Done' }
      })),
      GREATER_BETA
    )
    const quiet = layoutAtlas(done)
    expect(quiet.critical).toEqual([])
    expect(quiet.edges.filter((edge) => edge.to === ATLAS_LAUNCH_ID)).toHaveLength(0)
  })

  it('lays out deterministically', () => {
    const again = layoutAtlas(buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA))
    expect(JSON.stringify(again)).toBe(JSON.stringify(layout))
  })
})

describe('layoutAtlas edge cases', () => {
  it('ignores a back-edge in a cycle instead of hanging', () => {
    /* A ↔ B with C downstream of A: the shared set drops the A→B arrow,
     * so the longest chain runs B → A → C and every start terminates. */
    const rows = [
      titled('Aye', 1, { [FIELDS.dependsOn]: ['id-bee'] }),
      titled('Bee', 2, { [FIELDS.dependsOn]: ['id-aye'] }),
      titled('Cee', 3, { [FIELDS.dependsOn]: ['id-aye'] })
    ]
    const built = buildAtlasTiles(rows, GREATER_BETA)
    expect(criticalPathIds(built)).toEqual(['id-bee', 'id-aye', 'id-cee'])
  })

  it('skips the ignored back-edge when drawing', () => {
    /* Same cycle: no A→B arrow is drawn, so no edge runs backward
     * across the map — the kept B→A arrow runs forward in depth. */
    const rows = [
      titled('Aye', 1, { [FIELDS.dependsOn]: ['id-bee'] }),
      titled('Bee', 2, { [FIELDS.dependsOn]: ['id-aye'] }),
      titled('Cee', 3, { [FIELDS.dependsOn]: ['id-aye'] })
    ]
    const drawn = layoutAtlas(buildAtlasTiles(rows, GREATER_BETA))
    const keys = drawn.edges.map((edge) => `${edge.from}>${edge.to}`)
    expect(keys).not.toContain('id-aye>id-bee')
    expect(keys).toContain('id-bee>id-aye')
    expect(keys).toContain('id-aye>id-cee')
  })

  it('renders a lone Launch tile for an empty graph', () => {
    const empty = layoutAtlas([])
    expect(empty.tiles).toHaveLength(1)
    expect(empty.tiles[0].id).toBe(ATLAS_LAUNCH_ID)
    expect(empty.edges).toHaveLength(0)
    expect(empty.critical).toEqual([])
  })

  it('draws no arrows without dependencies', () => {
    const lone = layoutAtlas(buildAtlasTiles([ATLAS_FIXTURES[1]], GREATER_BETA))
    expect(lone.edges).toHaveLength(1)
    expect(lone.edges[0].to).toBe(ATLAS_LAUNCH_ID)
  })
})
