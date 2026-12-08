import { describe, expect, it } from 'vitest'
import { buildAtlasTiles } from '../atlasModel'
import { buildAtlasAreas } from '../atlasAreas'
import { GREATER_BETA } from '../sources'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import { buildSceneModel } from './sceneModel'

function graphOf() {
  return buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
}

describe('buildSceneModel', () => {
  const model = buildSceneModel(graphOf(), true)

  it('carries the five districts with their own forms', () => {
    expect(model.districts.map((d) => d.name)).toEqual([
      'Strategy',
      'Product',
      'Engineering',
      'Community and partners',
      'Legal and operations'
    ])
    expect(model.districts.map((d) => d.form)).toEqual(['tower', 'cluster', 'factory', 'houses', 'compound'])
    expect(model.districts.find((d) => d.name === 'Product')?.buildings).toHaveLength(6)
  })

  it('marks per-part light state from the edited ids', () => {
    const product = model.districts.find((d) => d.name === 'Product')
    const byId = new Map(product?.buildings.map((b) => [b.id, b]))
    // Product flows edited an hour ago; Redemption and rewards is stale.
    expect(byId.get('41e27adf-afd7-81d4-ace0-e8b8ff9e9110')?.active).toBe(true)
    expect(byId.get('41e27adf-afd7-8165-978e-f56aa4615237')?.active).toBe(false)
    expect(product?.buildings.some((b) => b.blocked)).toBe(true)
  })

  it('nulls the light state when the source carries no edit times', () => {
    const unknown = buildSceneModel(graphOf(), false)
    for (const district of unknown.districts) {
      for (const building of district.buildings) expect(building.active).toBeNull()
    }
    for (const road of unknown.roads) expect(road.traffic).toBe('trickle')
  })

  it('grades road traffic by endpoint activity', () => {
    const byKey = new Map(model.roads.map((r) => [r.key, r]))
    // Product (4) + Engineering (1) is busy; pairs with one active part run steady.
    expect(byKey.get('Product>Engineering')?.traffic).toBe('busy')
    expect(byKey.get('Strategy>Product')?.traffic).toBe('busy')
    expect(byKey.get('Strategy>Legal and operations')?.traffic).toBe('steady')
    expect(byKey.get('Engineering>Legal and operations')?.critical).toBe(true)
  })

  it('emits sorted part-level links', () => {
    expect(model.links.length).toBeGreaterThan(0)
    const keys = model.links.map((l) => `${l.from}>${l.to}`)
    expect([...keys].sort()).toEqual(keys)
    // Product flows waits on Vouching.
    expect(keys).toContain('41e27adf-afd7-818b-b90e-dffb6fed36c2>41e27adf-afd7-81d4-ace0-e8b8ff9e9110')
  })
})
