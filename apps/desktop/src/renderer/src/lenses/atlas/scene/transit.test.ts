import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildAtlasTiles } from '../atlasModel'
import { buildAtlasAreas } from '../atlasAreas'
import { GREATER_BETA } from '../sources'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import { buildSceneModel } from './sceneModel'
import { layoutDistricts } from './layout'
import { readPalette } from './palette'
import { buildRoads } from './roads'
import { rampGeometry, roadCurve } from './roadShapes'

/* Transit encoding: traffic count and speed follow real activity on
 * every road, the clock alone freezes under reduced motion, critical
 * stays widest, and every ramp lands on its terrace top. */

function fixtureLayouts() {
  const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
  const model = buildSceneModel(graph, true)
  return { model, layouts: layoutDistricts(model) }
}

describe('transit encoding', () => {
  const speedFor = (t: string): number =>
    t === 'still' ? 0 : t === 'trickle' ? 3 : t === 'steady' ? 7 : 13
  const countFor = (t: string, reduced: boolean): number => (t === 'still' ? 0 : reduced ? 2 : t === 'trickle' ? 2 : t === 'steady' ? 5 : 10)

  it('keeps traffic count and speed per road, frozen only in time when still', () => {
    const { model, layouts } = fixtureLayouts()
    const palette = readPalette()
    for (const reduced of [true, false]) {
      const group = new THREE.Group()
      const network = buildRoads(group, model.roads, layouts, palette, reduced)
      try {
        const lanes: THREE.ShaderMaterial[] = []
        group.traverse((node) => {
          const mesh = node as THREE.Mesh
          const mat = mesh.material as unknown as THREE.ShaderMaterial
          if (mesh.isMesh === true && mat?.uniforms?.uSpeed !== undefined) lanes.push(mat)
        })
        const speeds = lanes.map((m) => m.uniforms.uSpeed.value as number).sort()
        const counts = lanes
          .map((m) => Math.round((m.uniforms.uLen.value as number) / (m.uniforms.uSpacing.value as number)))
          .sort()
        const active = model.roads.filter((r) => r.traffic !== 'still')
        expect(speeds).toEqual(active.map((r) => speedFor(r.traffic)).sort())
        expect(counts).toEqual(active.map((r) => countFor(r.traffic, reduced)).sort())
        // The clock freezes under reduced motion — the encoding never does.
        network.update(0.016, 99)
        for (const lane of lanes) expect(lane.uniforms.uTime.value).toBe(reduced ? 0 : 99)
      } finally {
        network.dispose()
      }
    }
  })

  it('keeps the critical path the widest lane on the table', () => {
    const { model, layouts } = fixtureLayouts()
    const group = new THREE.Group()
    const palette = readPalette()
    const network = buildRoads(group, model.roads, layouts, palette, true)
    try {
      for (const sample of network.samples) {
        const road = model.roads.find((r) => r.key === sample.key)
        expect(sample.halfWidth).toBeCloseTo(road?.critical === true ? 0.95 : 0.55, 5)
      }
    } finally {
      network.dispose()
    }
  })

  it('lands every ramp on its terrace top', () => {
    const { layouts } = fixtureLayouts()
    const curve = roadCurve(layouts[0], layouts[1], { x: 1, z: 0 }, { x: -1, z: 0 }, 1)
    const pos = rampGeometry(curve, 1.5).getAttribute('position') as THREE.BufferAttribute
    let minY = Infinity
    let maxY = -Infinity
    for (let i = 0; i < pos.count; i += 1) {
      minY = Math.min(minY, pos.getY(i))
      maxY = Math.max(maxY, pos.getY(i))
    }
    expect(minY).toBeCloseTo(0.08, 3)
    expect(maxY).toBeCloseTo(0.8, 3)
  })
})
