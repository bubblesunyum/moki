import { describe, expect, it } from 'vitest'
import type { DistrictForm } from '../atlasAreas'
import type { AtlasBucket } from '../atlasModel'
import type { SceneBuilding, SceneModel } from './contract'
import { buildAtlasTiles } from '../atlasModel'
import { buildAtlasAreas } from '../atlasAreas'
import { GREATER_BETA } from '../sources'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import { buildSceneModel } from './sceneModel'
import { buildLevel, hashId, layoutDistricts, litRatio, MIN_OUTLINE_GAP, outlineGap, partFoot, partTop, PLINTH_TOP } from './layout'
import type { DistrictLayout } from './layout'

const BUCKETS: AtlasBucket[] = ['early', 'progress', 'nearly', 'parked', 'notStarted', 'done']

function modelOf(form: DistrictForm, count: number): SceneModel {
  return {
    districts: [
      {
        name: 'Test',
        slug: 'test',
        form,
        bucket: 'progress',
        decisionCount: 0,
        buildings: Array.from({ length: count }, (_, i) => ({
          id: `part-${i}`,
          bucket: BUCKETS[i % BUCKETS.length],
          blocked: false,
          active: null
        }))
      }
    ],
    roads: [],
    links: []
  }
}

const FORMS: DistrictForm[] = ['tower', 'cluster', 'factory', 'houses', 'compound']

describe('layoutDistricts', () => {
  it('lays 1–12 parts out with 2+ units between footprints, for every form', () => {
    for (const form of FORMS) {
      for (let count = 1; count <= 12; count += 1) {
        const [layout] = layoutDistricts(modelOf(form, count))
        expect(layout.buildings).toHaveLength(count)
        for (let i = 0; i < layout.buildings.length; i += 1) {
          for (let j = i + 1; j < layout.buildings.length; j += 1) {
            const a = layout.buildings[i]
            const b = layout.buildings[j]
            const clearX = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + 2
            const clearZ = Math.abs(a.z - b.z) >= (a.d + b.d) / 2 + 2
            expect(clearX || clearZ, `${form} x${count}: ${a.id} vs ${b.id}`).toBe(true)
          }
        }
      }
    }
  })

  it('is deterministic: the same parts land in the same places', () => {
    for (const form of FORMS) {
      const first = layoutDistricts(modelOf(form, 7))
      const second = layoutDistricts(modelOf(form, 7))
      expect(second).toEqual(first)
    }
  })

  it('never drifts: a crowded known district lays out the same every time', () => {
    const crowded: SceneModel = {
      ...modelOf('factory', 15),
      districts: [
        { ...modelOf('factory', 15).districts[0], name: 'Engineering', slug: 'engineering' },
        { ...modelOf('tower', 10).districts[0], name: 'Strategy', slug: 'strategy' },
        { ...modelOf('cluster', 10).districts[0], name: 'Product', slug: 'product' }
      ]
    }
    const before = layoutDistricts({ ...modelOf('tower', 1), districts: [{ ...modelOf('tower', 1).districts[0], slug: 'strategy' }] })
    const first = structuredClone(layoutDistricts(crowded))
    expect(layoutDistricts(crowded)).toEqual(first)
    const after = layoutDistricts({ ...modelOf('tower', 1), districts: [{ ...modelOf('tower', 1).districts[0], slug: 'strategy' }] })
    expect(after).toEqual(before)
  })

  it('holds the plinth around every footprint', () => {
    for (const form of FORMS) {
      const [layout] = layoutDistricts(modelOf(form, 12))
      for (const b of layout.buildings) {
        const edge = Math.hypot(b.x - layout.center.x, b.z - layout.center.z) + Math.max(b.w, b.d) / 2
        expect(edge).toBeLessThanOrEqual(layout.radius)
      }
    }
  })

  it('sizes heights by form, never by status', () => {
    for (const form of FORMS) {
      const [layout] = layoutDistricts(modelOf(form, 6))
      for (const b of layout.buildings) {
        if (form === 'tower') expect(b.h).toBeGreaterThanOrEqual(26)
        if (form === 'tower') expect(b.h).toBeLessThanOrEqual(38)
        if (form === 'houses') expect(b.h).toBeLessThanOrEqual(8)
        if (form === 'factory') expect(b.h).toBeLessThanOrEqual(12)
      }
    }
    // Same form, different statuses: heights vary only by seed.
    const [one] = layoutDistricts(modelOf('cluster', 6))
    const heights = one.buildings.map((b) => b.h)
    expect(Math.max(...heights)).toBeGreaterThan(Math.min(...heights))
  })

  it('gives the tower the tallest masses', () => {
    const tower = layoutDistricts(modelOf('tower', 4))[0].maxHeight
    const houses = layoutDistricts(modelOf('houses', 4))[0].maxHeight
    expect(tower).toBeGreaterThan(houses)
  })

  it('stands every part anchor on the plinth top', () => {
    for (const form of FORMS) {
      const [layout] = layoutDistricts(modelOf(form, 4))
      for (const b of layout.buildings) {
        expect(partFoot()).toBe(PLINTH_TOP)
        expect(partTop(b)).toBeGreaterThanOrEqual(PLINTH_TOP + b.h)
        expect(partTop({ ...b, bucket: 'parked' })).toBe(PLINTH_TOP + b.h + 2)
      }
    }
  })

  it('keeps 14+ units between plinth edges on the fixture city', () => {
    const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
    const layouts = layoutDistricts(buildSceneModel(graph, true))
    for (let i = 0; i < layouts.length; i += 1) {
      for (let j = i + 1; j < layouts.length; j += 1) {
        const a = layouts[i]
        const b = layouts[j]
        const gap =
          Math.hypot(a.center.x - b.center.x, a.center.z - b.center.z) - a.radius - b.radius
        expect(gap, `${a.name} vs ${b.name}`).toBeGreaterThanOrEqual(14)
      }
    }
  })

  it('leaves the roomy fixture city exactly where it is', () => {
    const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
    const layouts = layoutDistricts(buildSceneModel(graph, true))
    // Past the separation trigger: proves the push is a no-op here.
    for (let i = 0; i < layouts.length; i += 1) {
      for (let j = i + 1; j < layouts.length; j += 1) {
        expect(
          outlineGap(layouts[i], layouts[j]),
          `${layouts[i].name} vs ${layouts[j].name}`
        ).toBeGreaterThanOrEqual(MIN_OUTLINE_GAP + 0.5)
      }
    }
  })
})

describe('buildLevel', () => {
  it('fixes the solid fraction by status', () => {
    expect(buildLevel('notStarted')).toBe(0)
    expect(buildLevel('early')).toBe(0.25)
    expect(buildLevel('progress')).toBe(0.5)
    expect(buildLevel('parked')).toBe(0.5)
    expect(buildLevel('nearly')).toBe(0.85)
    expect(buildLevel('done')).toBe(1)
  })
})

describe('litRatio', () => {
  it('shares lit windows by recency', () => {
    expect(litRatio(true)).toBe(0.65)
    expect(litRatio(false)).toBe(0.18)
    expect(litRatio(null)).toBe(0.35)
  })
})

describe('hashId', () => {
  it('is stable and spreads across 0–1', () => {
    expect(hashId('part-1')).toBe(hashId('part-1'))
    expect(hashId('part-1')).not.toBe(hashId('part-2'))
    expect(hashId('part-1')).toBeGreaterThanOrEqual(0)
    expect(hashId('part-1')).toBeLessThanOrEqual(1)
  })
})

/* Live data grows past the fixture: towers stack rows, factories file,
 * unknown areas take ring slots — whatever arrives, outlines keep 9+. */

const KNOWN: Array<{ name: string; slug: string; form: DistrictForm }> = [
  { name: 'Strategy', slug: 'strategy', form: 'tower' },
  { name: 'Product', slug: 'product', form: 'cluster' },
  { name: 'Engineering', slug: 'engineering', form: 'factory' },
  { name: 'Community and partners', slug: 'community-and-partners', form: 'houses' },
  { name: 'Legal and operations', slug: 'legal-and-operations', form: 'compound' }
]

const EXTRA_FORMS: DistrictForm[] = ['tower', 'cluster', 'factory', 'houses', 'compound']

function partsFor(slug: string, count: number): SceneBuilding[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${slug}-part-${i}`,
    bucket: BUCKETS[(i + slug.length) % BUCKETS.length],
    blocked: false,
    active: null
  }))
}

function cityModel(counts: number[], extraCount: number): SceneModel {
  return {
    districts: [
      ...KNOWN.map((k, i) => ({
        name: k.name,
        slug: k.slug,
        form: k.form,
        bucket: 'progress' as AtlasBucket,
        decisionCount: 0,
        buildings: partsFor(k.slug, counts[i])
      })),
      ...Array.from({ length: extraCount }, (_, e) => ({
        name: `Extra ${e}`,
        slug: `extra-${e}`,
        form: EXTRA_FORMS[e % EXTRA_FORMS.length],
        bucket: 'progress' as AtlasBucket,
        decisionCount: 0,
        buildings: partsFor(`extra-${e}`, 3)
      }))
    ],
    roads: [],
    links: []
  }
}

function minPair(layouts: DistrictLayout[]): { gap: number; pair: string } {
  let gap = Infinity
  let pair = ''
  for (let i = 0; i < layouts.length; i += 1) {
    for (let j = i + 1; j < layouts.length; j += 1) {
      const g = outlineGap(layouts[i], layouts[j])
      if (g < gap) {
        gap = g
        pair = `${layouts[i].name} vs ${layouts[j].name}`
      }
    }
  }
  return { gap, pair }
}

function graphOf() {
  return buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
}

describe('separation', () => {
  it('keeps 9+ units between outlines as known areas grow', () => {
    const fixture = buildSceneModel(graphOf(), true)
    const fixtureCounts = new Map(fixture.districts.map((d) => [d.slug, d.buildings.length]))
    for (const k of KNOWN) {
      for (const n of [1, 4, 6, 10, 15]) {
        const counts = KNOWN.map((o) => (o.slug === k.slug ? n : (fixtureCounts.get(o.slug) ?? 2)))
        const layouts = layoutDistricts(cityModel(counts, 0))
        const { gap, pair } = minPair(layouts)
        expect(gap, `${k.slug} x${n}: ${pair}`).toBeGreaterThanOrEqual(MIN_OUTLINE_GAP)
      }
    }
  })

  it('keeps 9+ units between outlines with unknown areas on the ring', () => {
    const fixture = buildSceneModel(graphOf(), true)
    const fixtureCounts = new Map(fixture.districts.map((d) => [d.slug, d.buildings.length]))
    const counts = KNOWN.map((k) => fixtureCounts.get(k.slug) ?? 2)
    for (let extra = 1; extra <= 4; extra += 1) {
      const layouts = layoutDistricts(cityModel(counts, extra))
      const { gap, pair } = minPair(layouts)
      expect(gap, `+${extra} unknown: ${pair}`).toBeGreaterThanOrEqual(MIN_OUTLINE_GAP)
    }
  })
})
