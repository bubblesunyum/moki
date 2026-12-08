import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildAtlasTiles } from '../atlasModel'
import { buildAtlasAreas } from '../atlasAreas'
import { GREATER_BETA } from '../sources'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import { buildSceneModel } from './sceneModel'
import { layoutDistricts } from './layout'
import { outlineDistance } from './plinthOutline'
import { readPalette } from './palette'
import { buildFabric } from './fabric'
import { buildRoads } from './roads'

function fixtureLayouts() {
  const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
  const model = buildSceneModel(graph, true)
  return { model, layouts: layoutDistricts(model) }
}

describe('roads', () => {
  const { model, layouts } = fixtureLayouts()
  const group = new THREE.Group()
  const palette = readPalette()
  const network = buildRoads(group, model.roads, layouts, palette, true)
  try {
    it('starts and ends every road on its plinth outline', () => {
      expect(network.samples).toHaveLength(model.roads.length)
      for (const sample of network.samples) {
        // 48 sampled points per curve, endpoints on the plinth rims.
        expect(sample.points.length).toBeGreaterThanOrEqual(40)
        const road = model.roads.find((r) => r.key === sample.key)
        const a = layouts.find((l) => l.name === road?.from)
        const b = layouts.find((l) => l.name === road?.to)
        expect(a).toBeDefined()
        expect(b).toBeDefined()
        if (a === undefined || b === undefined) continue
        const first = sample.points[0]
        const last = sample.points[sample.points.length - 1]
        expect(
          Math.abs(outlineDistance(a.form, a.halfW, a.halfD, first.x - a.center.x, first.z - a.center.z)),
          `${sample.key} start off ${a.name}`
        ).toBeLessThanOrEqual(0.3)
        expect(
          Math.abs(outlineDistance(b.form, b.halfW, b.halfD, last.x - b.center.x, last.z - b.center.z)),
          `${sample.key} end off ${b.name}`
        ).toBeLessThanOrEqual(0.3)
      }
    })

    it('keeps curvature gentle: minimum radius ~10 units, no end kinks', () => {
      for (const sample of network.samples) {
        const pts = sample.points
        for (let i = 1; i + 1 < pts.length; i += 1) {
          const ax = pts[i].x - pts[i - 1].x
          const az = pts[i].z - pts[i - 1].z
          const bx = pts[i + 1].x - pts[i].x
          const bz = pts[i + 1].z - pts[i].z
          const la = Math.hypot(ax, az) || 1
          const lb = Math.hypot(bx, bz) || 1
          const turn = Math.acos(Math.min(1, Math.max(-1, (ax * bx + az * bz) / (la * lb))))
          const curvature = turn / ((la + lb) / 2)
          expect(curvature, `${sample.key} segment ${i}`).toBeLessThan(0.12)
        }
      }
    })

    it('never runs a road under a third district', () => {
      for (const sample of network.samples) {
        const road = model.roads.find((r) => r.key === sample.key)
        for (const p of sample.points) {
          for (const l of layouts) {
            if (l.name === road?.from || l.name === road?.to) continue
            // Clear of the real rim with room to spare — never underneath.
            expect(
              outlineDistance(l.form, l.halfW, l.halfD, p.x - l.center.x, p.z - l.center.z),
              `${sample.key} under ${l.name}`
            ).toBeGreaterThan(1)
          }
        }
      }
    })
  } finally {
    network.dispose()
  }
})

describe('fabric', () => {
  it('lays a dense, clear carpet on the fixture city', () => {
    const { model, layouts } = fixtureLayouts()
    const group = new THREE.Group()
    const palette = readPalette()
    const roads = buildRoads(group, model.roads, layouts, palette, true)
    try {
      const carpet = buildFabric(group, palette, layouts, roads.samples)
      let count = 0
      carpet.traverse((node) => {
        if (node instanceof THREE.InstancedMesh) count += node.count
      })
      expect(count).toBeGreaterThanOrEqual(1500)
      expect(count).toBeLessThanOrEqual(3500)
      // Every block clears districts and road verges.
      const dummy = new THREE.Object3D()
      carpet.traverse((node) => {
        if (!(node instanceof THREE.InstancedMesh)) return
        for (let i = 0; i < node.count; i += 1) {
          node.getMatrixAt(i, dummy.matrix)
          dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale)
          const { x, z } = dummy.position
          const halfDiag = Math.hypot(dummy.scale.x, dummy.scale.z) / 2
          for (const l of layouts) {
            expect(
              Math.hypot(x - l.center.x, z - l.center.z) - halfDiag,
              `block inside ${l.name}`
            ).toBeGreaterThan(l.radius + 1)
          }
          let verge = 1e9
          for (const road of roads.samples) {
            for (const p of road.points) {
              const d = Math.hypot(x - p.x, z - p.z) - road.halfWidth
              if (d < verge) verge = d
            }
          }
          expect(verge, `block on a road at ${x.toFixed(1)},${z.toFixed(1)}`).toBeGreaterThan(
            halfDiag + 2.5 - 0.01
          )
        }
      })
    } finally {
      roads.dispose()
    }
  })
})
