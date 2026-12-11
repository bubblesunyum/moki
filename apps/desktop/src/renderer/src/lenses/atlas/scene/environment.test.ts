import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildAtlasTiles } from '../atlasModel'
import { buildAtlasAreas } from '../atlasAreas'
import { GREATER_BETA } from '../sources'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import { buildSceneModel } from './sceneModel'
import { layoutDistricts } from './layout'
import { outlineDistance, outlineHit } from './plinthOutline'
import { readPalette } from './palette'
import type { SceneView } from './contract'
import { buildCity } from './city'
import { buildGround, buildPlinth, districtGlow } from './ground'
import { createLineRegistry } from './line2'
import { buildFabric } from './fabric'
import { buildRoads } from './roads'

function fixtureLayouts() {
  const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
  const model = buildSceneModel(graph, true)
  return { model, layouts: layoutDistricts(model) }
}

function colorDist(a: THREE.Color, b: THREE.Color): number {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)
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

describe('solarpunk landscape', () => {
  it('grows scenery from leaf and water, never mint', () => {
    const { model, layouts } = fixtureLayouts()
    const group = new THREE.Group()
    const palette = readPalette()
    const roads = buildRoads(group, model.roads, layouts, palette, true)
    try {
      const carpet = buildFabric(group, palette, layouts, roads.samples)
      const colors: THREE.Color[] = []
      let water = 0
      let canopy = 0
      let canopyMax = 0
      const dummy = new THREE.Object3D()
      carpet.traverse((node) => {
        if (!(node instanceof THREE.InstancedMesh)) return
        colors.push((node.material as THREE.MeshStandardMaterial).color)
        if (node.geometry.type === 'CircleGeometry') water += node.count
        if (node.geometry.type === 'IcosahedronGeometry') {
          canopy += node.count
          for (let i = 0; i < node.count; i += 1) {
            node.getMatrixAt(i, dummy.matrix)
            dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale)
            canopyMax = Math.max(canopyMax, dummy.scale.x)
          }
        }
      })
      expect(water).toBeGreaterThan(0)
      // Groves of small trees: every crown stays under a cottage.
      expect(canopy).toBeGreaterThan(20)
      expect(canopyMax).toBeLessThanOrEqual(0.95)
      for (const c of colors) expect(colorDist(c, palette.mint)).toBeGreaterThan(0.2)
      expect(Math.min(...colors.map((c) => colorDist(c, palette.water)))).toBeLessThan(0.35)
      expect(Math.min(...colors.map((c) => colorDist(c, palette.leaf)))).toBeLessThan(0.05)
    } finally {
      roads.dispose()
    }
  })

  it('rings every plinth with one broken hedge, not a string of pearls', () => {
    const { layouts } = fixtureLayouts()
    const palette = readPalette()
    const parent = new THREE.Group()
    const lines = createLineRegistry(palette.ground.clone())
    const layout = layouts[0]
    const rim = outlineHit(layout.form, layout.halfW, layout.halfD, 1, 0)
    const landing = { x: rim.dist, z: 0 }
    buildPlinth(parent, layout.form, layout.halfW, layout.halfD, districtGlow(palette, layout.bucket), layout.name, palette, lines, [landing])
    const hedges = parent.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh)
    expect(hedges).toHaveLength(1)
    // Dense enough to read continuous: near one lump per rim sample.
    expect(hedges[0].count).toBeGreaterThan(90)
    const dummy = new THREE.Object3D()
    for (let i = 0; i < hedges[0].count; i += 1) {
      hedges[0].getMatrixAt(i, dummy.matrix)
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale)
      const d = outlineDistance(layout.form, layout.halfW, layout.halfD, dummy.position.x, dummy.position.z)
      expect(d).toBeLessThan(0.2)
      expect(d).toBeGreaterThan(-3.5)
      // The hedge breaks where the lane lands on its ramp.
      expect(Math.hypot(dummy.position.x - landing.x, dummy.position.z - landing.z)).toBeGreaterThan(1.4)
    }
    const mat = hedges[0].material as THREE.MeshStandardMaterial
    expect(colorDist(mat.color, palette.mint)).toBeGreaterThan(0.2)
    expect(colorDist(mat.color, palette.leaf)).toBeLessThan(0.4)
  })

  it('drifts motes, holding still on a frozen clock', () => {
    const { layouts } = fixtureLayouts()
    const palette = readPalette()
    const scene = new THREE.Scene()
    const handle = buildGround(scene, palette, layouts, [])
    const points = handle.group.children.find((c): c is THREE.Points => (c as THREE.Points).isPoints === true)
    expect(points).toBeDefined()
    if (points === undefined) return
    const attr = points.geometry.getAttribute('position') as THREE.BufferAttribute
    expect(attr.count).toBe(130)
    const rest = Array.from(attr.array)
    handle.tickAir(1.5)
    const drifted = Array.from((points.geometry.getAttribute('position') as THREE.BufferAttribute).array)
    expect(drifted).not.toEqual(rest)
    handle.tickAir(1.5)
    const frozen = Array.from((points.geometry.getAttribute('position') as THREE.BufferAttribute).array)
    expect(frozen).toEqual(drifted)
  })
})

describe('dim registry', () => {
  it('dims district-level meshes with the district from the first frame', () => {
    const { model, layouts } = fixtureLayouts()
    const palette = readPalette()
    const scene = new THREE.Scene()
    const focus = layouts[0].name
    const view: SceneView = { district: focus, part: null, chain: null, insetRight: 0 }
    const city = buildCity({ scene, model, layouts, palette, view, reduced: true, allowRise: false, onRiseComplete: () => {} })
    try {
      city.update(1, 10, view, true)
      const levels = new Map<string, number>()
      city.group.traverse((node) => {
        const mesh = node as THREE.Mesh
        const district = (node.userData as { district?: string }).district
        if (mesh.isMesh === true && district !== undefined) {
          levels.set(district, (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity)
        }
      })
      expect(levels.size).toBe(layouts.length)
      for (const [district, level] of levels) expect(level).toBeCloseTo(district === focus ? 1 : 0.25, 2)
    } finally {
      city.dispose()
    }
  })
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
