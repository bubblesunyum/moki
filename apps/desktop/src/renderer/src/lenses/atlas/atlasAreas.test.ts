import { describe, expect, it } from 'vitest'
import type { NotionRow } from '../../../../../../../packages/protocol/src/index'
import { buildAtlasTiles } from './atlasModel'
import {
  aggregateBucket,
  areaNameOf,
  buildAtlasAreas,
  districtForm,
  districtPosition,
  districtPositions,
  fitCamera,
  isActiveRow,
  roadTrafficLevel,
  zoomCamera,
  ACTIVITY_WINDOW_MS,
  ZOOM_SCALE
} from './atlasAreas'
import { ATLAS_FIXTURES } from './atlasFixtures'
import { ATLAS_AREA_FALLBACK, GREATER_BETA } from './sources'

const FIELDS = GREATER_BETA.fields

function titled(
  name: string,
  order: number,
  extra: Record<string, string | number | string[] | null> = {}
): NotionRow {
  return {
    id: `id-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    url: `https://example.com/${name}`,
    properties: { [FIELDS.title]: name, [FIELDS.order]: order, ...extra }
  }
}

function graphOf(rows: NotionRow[] = ATLAS_FIXTURES): ReturnType<typeof buildAtlasAreas> {
  return buildAtlasAreas(rows, buildAtlasTiles(rows, GREATER_BETA), GREATER_BETA)
}

describe('buildAtlasAreas on the GREATER graph', () => {
  const graph = graphOf()
  const byName = new Map(graph.areas.map((area) => [area.name, area]))

  it('groups the 13 rows into 5 districts with no Other', () => {
    expect(graph.areas.map((area) => area.name)).toEqual([
      'Strategy',
      'Product',
      'Engineering',
      'Community and partners',
      'Legal and operations'
    ])
    expect(byName.get('Strategy')?.tiles).toHaveLength(2)
    expect(byName.get('Product')?.tiles).toHaveLength(6)
    expect(byName.get('Engineering')?.tiles).toHaveLength(1)
    expect(byName.get('Community and partners')?.tiles).toHaveLength(2)
    expect(byName.get('Legal and operations')?.tiles).toHaveLength(2)
  })

  it('sorts parts within a district by Order', () => {
    const titles = byName.get('Product')?.tiles.map((tile) => tile.title)
    expect(titles).toEqual([
      'Product flows',
      'Vouching and check-out',
      'Support stats',
      'Redemption and rewards',
      'Visual design',
      'Content'
    ])
  })

  it('aggregates the most urgent status first', () => {
    expect(aggregateBucket(['done', 'nearly', 'early'])).toBe('early')
    expect(aggregateBucket(['done', 'notStarted'])).toBe('notStarted')
    expect(aggregateBucket(['done', 'done'])).toBe('done')
    expect(byName.get('Product')?.bucket).toBe('parked')
    expect(byName.get('Legal and operations')?.bucket).toBe('notStarted')
    expect(byName.get('Community and partners')?.bucket).toBe('early')
  })

  it('counts the decisions waiting on each district', () => {
    expect(byName.get('Product')?.decisionCount).toBe(2)
    expect(byName.get('Strategy')?.decisionCount).toBe(1)
    expect(byName.get('Engineering')?.decisionCount).toBe(1)
    expect(byName.get('Community and partners')?.decisionCount).toBe(0)
    expect(byName.get('Legal and operations')?.decisionCount).toBe(0)
  })

  it('reads the short status off decisions, then shape', () => {
    expect(byName.get('Product')?.statusWord).toBe('2 decisions')
    expect(byName.get('Strategy')?.statusWord).toBe('1 decision')
    expect(byName.get('Engineering')?.statusWord).toBe('1 decision')
    expect(byName.get('Community and partners')?.statusWord).toBe('on track')
    expect(byName.get('Legal and operations')?.statusWord).toBe('not started')
    const done = graphOf(
      ATLAS_FIXTURES.map((row) => ({
        ...row,
        properties: { ...row.properties, Status: 'Done' }
      }))
    )
    for (const area of done.areas) {
      expect(area.decisionCount).toBe(0)
      expect(area.statusWord).toBe('done')
    }
  })

  it('reports the done fraction and open count', () => {
    for (const area of graph.areas) {
      expect(area.doneFraction).toBe(0)
    }
    expect(byName.get('Product')?.openCount).toBe(6)
  })

  it('counts recently edited parts per district', () => {
    expect(byName.get('Product')?.activeCount).toBe(4)
    expect(byName.get('Strategy')?.activeCount).toBe(2)
    expect(byName.get('Engineering')?.activeCount).toBe(1)
    expect(byName.get('Community and partners')?.activeCount).toBe(1)
    expect(byName.get('Legal and operations')?.activeCount).toBe(0)
  })

  it('dedupes cross-district roads with dependency direction', () => {
    const keys = graph.edges.map((edge) => `${edge.from}>${edge.to}`)
    expect(keys).toEqual([
      'Community and partners>Product',
      'Engineering>Legal and operations',
      'Product>Engineering',
      'Strategy>Community and partners',
      'Strategy>Engineering',
      'Strategy>Legal and operations',
      'Strategy>Product'
    ])
  })

  it('holds the critical path in Product and widens its road steps', () => {
    expect(graph.criticalArea).toBe('Product')
    /* Vouching → Product flows stays inside Product; the crossings are
     * Product → Engineering build → Launch ops. */
    expect(graph.criticalEdges).toEqual([
      'Engineering>Legal and operations',
      'Product>Engineering'
    ])
  })
})

describe('isActiveRow', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z')
  const hoursAgo = (hours: number): string =>
    new Date(now - hours * 3600 * 1000).toISOString()

  it('counts edits inside the 7-day window', () => {
    expect(isActiveRow(hoursAgo(1), now)).toBe(true)
    expect(isActiveRow(hoursAgo(20), now)).toBe(true)
    expect(isActiveRow(new Date(now - ACTIVITY_WINDOW_MS).toISOString(), now)).toBe(true)
  })

  it('ignores old, missing, broken and future stamps', () => {
    expect(isActiveRow(hoursAgo(7 * 24 + 1), now)).toBe(false)
    expect(isActiveRow(null, now)).toBe(false)
    expect(isActiveRow(undefined, now)).toBe(false)
    expect(isActiveRow('', now)).toBe(false)
    expect(isActiveRow('not a date', now)).toBe(false)
    expect(isActiveRow(hoursAgo(-2), now)).toBe(false)
  })
})

describe('roadTrafficLevel', () => {
  it('maps active counts to still, steady and busy', () => {
    expect(roadTrafficLevel(0)).toBe('still')
    expect(roadTrafficLevel(1)).toBe('steady')
    expect(roadTrafficLevel(2)).toBe('steady')
    expect(roadTrafficLevel(3)).toBe('busy')
    expect(roadTrafficLevel(9)).toBe('busy')
  })
})

describe('districtForm', () => {
  it('gives each known district its own form, cluster by default', () => {
    expect(districtForm('Strategy')).toBe('tower')
    expect(districtForm('Product')).toBe('cluster')
    expect(districtForm('Engineering')).toBe('factory')
    expect(districtForm('Community and partners')).toBe('houses')
    expect(districtForm('Legal and operations')).toBe('compound')
    expect(districtForm('Other')).toBe('cluster')
    expect(districtForm('Something new')).toBe('cluster')
  })
})

describe('districtPosition', () => {
  it('pins the five known districts to the city plan', () => {
    expect(districtPosition('Strategy')).toEqual({ x: 50, y: 46 })
    expect(districtPosition('Product')).toEqual({ x: 26, y: 28 })
    expect(districtPosition('Engineering')).toEqual({ x: 28, y: 66 })
    expect(districtPosition('Community and partners')).toEqual({ x: 80, y: 50 })
    expect(districtPosition('Legal and operations')).toEqual({ x: 62, y: 84 })
  })

  it('rings extra districts around the centre, deterministically', () => {
    expect(districtPosition('Zzz', 0, 1)).toEqual({ x: 50, y: 25 })
    const ring = [0, 1, 2, 3].map((index) => districtPosition('Zzz', index, 4))
    expect(new Set(ring.map((point) => `${point.x},${point.y}`)).size).toBe(4)
    expect(districtPosition('Zzz', 0, 4)).toEqual(districtPosition('Zzz', 0, 4))
  })
})

describe('fitCamera', () => {
  it('fits the whole city with margin and centres its bounds', () => {
    const positions = districtPositions([
      'Strategy',
      'Product',
      'Engineering',
      'Community and partners',
      'Legal and operations'
    ])
    const camera = fitCamera(positions)
    /* x spans 26–80: scale fits 80% of the width. */
    expect(camera.s).toBeCloseTo(80 / 54, 5)
    expect(camera.tx).toBeCloseTo(-camera.s * (53 - 50), 5)
    expect(camera.ty).toBeCloseTo(-camera.s * (56 - 50), 5)
  })

  it('stays identity on an empty city', () => {
    expect(fitCamera(new Map())).toEqual({ tx: 0, ty: 0, s: 1 })
  })
})

describe('zoomCamera', () => {
  it('flies one district to the centre, large', () => {
    expect(ZOOM_SCALE).toBeGreaterThanOrEqual(2.5)
    expect(ZOOM_SCALE).toBeLessThanOrEqual(4)
    const camera = zoomCamera({ x: 26, y: 28 })
    expect(camera.s).toBe(ZOOM_SCALE)
    expect(camera.tx).toBeCloseTo(-ZOOM_SCALE * (26 - 50), 5)
    expect(camera.ty).toBeCloseTo(-ZOOM_SCALE * (28 - 50), 5)
  })
})

describe('areaNameOf', () => {
  it('prefers the Area field over the component fallback', () => {
    const row = titled('Product flows', 1, { [FIELDS.area]: 'Strategy' })
    expect(areaNameOf(row, GREATER_BETA)).toBe('Strategy')
  })

  it('falls back to the component map', () => {
    for (const [component, area] of Object.entries(ATLAS_AREA_FALLBACK)) {
      expect(areaNameOf(titled(component, 1), GREATER_BETA)).toBe(area)
    }
  })

  it('sends unmapped rows to Other', () => {
    expect(areaNameOf(titled('Mystery thing', 1), GREATER_BETA)).toBe('Other')
    const graph = graphOf([titled('Mystery thing', 1)])
    expect(graph.areas.map((area) => area.name)).toEqual(['Other'])
  })
})
