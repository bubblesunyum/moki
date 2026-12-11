import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { PlacedBuilding } from '../layout'
import type { DistrictForm } from '../../atlasAreas'
import type { AtlasBucket } from '../../atlasModel'
import { planForm } from './forms'
import { clusterStackTiers } from './forms'
import { KIND_FACADE, KIND_ROOF, KIND_TRIM, type PlanVolume } from './massing'
import { addHologram, splitEdges, surveyBrackets, surveyHatch } from './hologram'
import { compoundWall, housesGreen, type WallSegment } from './grounds'
import { addCottages, cottageWindowXs } from './cottages'
import { bridgeGeometry, findBridges } from './bridges'
import { outlineDistance } from '../plinthOutline'
import { scatterInRadius, type PropSpot } from './props'
import { towerPlaza } from './plaza'
import { factoryYard } from './yard'
import { readPalette } from '../palette'
import { lin, makeShellMaterial, makeSolidMaterial } from './facade'
import { buildAtlasTiles } from '../../atlasModel'
import { buildAtlasAreas } from '../../atlasAreas'
import { GREATER_BETA } from '../../sources'
import { ATLAS_FIXTURES } from '../../atlasFixtures'
import { buildSceneModel } from '../sceneModel'
import { layoutDistricts } from '../layout'

const FORMS: DistrictForm[] = ['tower', 'cluster', 'factory', 'houses', 'compound']

function buildingOf(seed: number, bucket: AtlasBucket = 'progress'): PlacedBuilding {
  const wide = seed > 0.5 ? 1.6 : 1
  return {
    id: `part-${seed.toFixed(4)}`,
    bucket,
    blocked: false,
    active: null,
    x: 0,
    z: 0,
    w: (4.5 + seed * 2.5) * wide,
    d: 4.5 + (1 - seed) * 2,
    h: 8 + seed * 22,
    level: 0.5,
    seed
  }
}

function insideBox(geo: THREE.BufferGeometry, b: PlacedBuilding, eps = 1e-3): boolean {
  geo.computeBoundingBox()
  const box = geo.boundingBox
  if (box === null) return false
  return (
    box.min.x >= -b.w / 2 - eps &&
    box.max.x <= b.w / 2 + eps &&
    box.min.y >= -eps &&
    box.max.y <= b.h + eps &&
    box.min.z >= -b.d / 2 - eps &&
    box.max.z <= b.d / 2 + eps
  )
}

function kindsOf(geo: THREE.BufferGeometry): Set<number> {
  const attr = geo.getAttribute('aKind')
  const out = new Set<number>()
  for (let i = 0; i < attr.count; i += 1) out.add(attr.getX(i))
  return out
}

describe('planForm', () => {
  it('stays inside w x h x d for 24 seeds x every form', () => {
    for (const form of FORMS) {
      for (let s = 0; s < 24; s += 1) {
        const seed = (s + 0.5) / 24
        for (let index = 0; index < 3; index += 1) {
          const b = buildingOf(seed)
          const plan = planForm(form, b, index)
          expect(insideBox(plan.geo, b), `${form} seed ${s} index ${index}`).toBe(true)
          plan.geo.dispose()
        }
      }
    }
  })

  it('fills its full height, so the status cut shows the true share built', () => {
    for (const form of FORMS) {
      for (let s = 0; s < 24; s += 1) {
        for (let index = 0; index < 3; index += 1) {
          const b = buildingOf((s + 0.5) / 24)
          const plan = planForm(form, b, index)
          plan.geo.computeBoundingBox()
          expect(plan.geo.boundingBox?.max.y, `${form} seed ${s} index ${index}`).toBeCloseTo(b.h, 2)
          plan.geo.dispose()
        }
      }
    }
  })

  it('is deterministic: the same seed builds the same massing', () => {
    for (const form of FORMS) {
      const a = planForm(form, buildingOf(0.37), 1)
      const b = planForm(form, buildingOf(0.37), 1)
      const pa = a.geo.getAttribute('position')
      const pb = b.geo.getAttribute('position')
      expect(pa.count).toBe(pb.count)
      let same = true
      for (let i = 0; i < pa.count; i += 1) {
        if (pa.getX(i) !== pb.getX(i) || pa.getY(i) !== pb.getY(i) || pa.getZ(i) !== pb.getZ(i)) {
          same = false
          break
        }
      }
      expect(same, form).toBe(true)
      a.geo.dispose()
      b.geo.dispose()
    }
  })

  it('tags facade, roof and trim faces', () => {
    for (const form of FORMS) {
      const plan = planForm(form, buildingOf(0.42), 0)
      const kinds = kindsOf(plan.geo)
      expect(kinds.has(KIND_FACADE), `${form} has facade`).toBe(true)
      expect(kinds.has(KIND_ROOF) || kinds.has(KIND_TRIM), `${form} has roof/trim`).toBe(true)
      plan.geo.dispose()
    }
  })

  it('differs between neighbours from seed alone', () => {
    const a = planForm('tower', buildingOf(0.1), 0)
    const b = planForm('tower', buildingOf(0.9), 0)
    expect(a.geo.getAttribute('position').count).not.toBe(b.geo.getAttribute('position').count)
    a.geo.dispose()
    b.geo.dispose()
  })
})

describe('cut hologram', () => {
  it('never leaves solid geometry above the cut', () => {
    for (const form of FORMS) {
      for (let s = 0; s < 24; s += 1) {
        const b = buildingOf((s + 0.5) / 24)
        const plan = planForm(form, b, 0)
        const cutY = b.h * b.level
        const { above, below } = splitEdges(plan.geo, cutY)
        for (const geo of [above, below]) {
          if (geo === null) continue
          const pos = geo.getAttribute('position')
          for (let i = 0; i < pos.count; i += 1) {
            const y = pos.getY(i)
            if (geo === above) expect(y, `${form} s${s} above`).toBeGreaterThanOrEqual(cutY - 0.05)
            else expect(y, `${form} s${s} below`).toBeLessThanOrEqual(cutY + 0.05)
          }
          geo.dispose()
        }
        plan.geo.dispose()
      }
    }
  })

  it('keeps the to-build read to a faint shell, not a wireframe grid', () => {
    // The hologram is a soft glowing volume plus one faint outer silhouette:
    // no per-volume floor loops stacked above the cut.
    const b = buildingOf(0.4)
    const plan = planForm('tower', b, 0)
    const cutY = b.h * b.level
    const group = new THREE.Group()
    addHologram(group, plan.geo, plan.plans, readPalette(), 'progress', cutY, b.w, b.d)
    const lines = group.children.filter((c) => (c as THREE.LineSegments).isLineSegments === true)
    expect(lines.length).toBeLessThanOrEqual(1)
    for (const line of lines) {
      const pos = (line as THREE.LineSegments).geometry.getAttribute('position')
      for (let i = 0; i < pos.count; i += 1) expect(pos.getY(i)).toBeGreaterThan(cutY)
    }
    const shells = group.children.filter((c) => (c as THREE.Mesh).isMesh === true)
    expect(shells).toHaveLength(1)
    plan.geo.dispose()
    expect(surveyBrackets(6, 6).getAttribute('position').count).toBeGreaterThan(0)
    expect(surveyHatch(6, 6).getAttribute('position').count).toBeGreaterThan(0)
  })

  it('gates the cut rim to walls so done roofs never bloom in status', () => {
    // The rim once added uStatusC*rim on every face: with level 1 the top
    // face sits at cutY with fwidth 0, rim 1, and the whole roof glowed.
    const { material } = makeSolidMaterial(readPalette(), 'done', 0.5, 0.4, 0, 10)
    const fake = { vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <emissivemap_fragment>', uniforms: {} as Record<string, { value: unknown }> }
    ;(material.onBeforeCompile as unknown as (s: typeof fake) => void)(fake)
    expect(fake.fragmentShader).toContain('uCutY - ly)) * wallness')
    expect(fake.fragmentShader).not.toContain('rim * (0.25')
    material.dispose()
  })

  it('discards the hologram shell below the cut, at the building cut', () => {
    // The shell spans the whole massing; without the discard its fill
    // washes the built half in status through the depth test.
    const palette = readPalette()
    const shell = makeShellMaterial(palette.cyan, 7.5)
    const fake = { vertexShader: '#include <common>\n#include <begin_vertex>\n#include <fog_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>', uniforms: {} as Record<string, { value: unknown }> }
    ;(shell.onBeforeCompile as unknown as (s: typeof fake) => void)(fake)
    expect(fake.fragmentShader).toContain('uCutY')
    expect(fake.fragmentShader).toContain('discard')
    expect((fake.uniforms.uCutY.value as number)).toBeCloseTo(7.5, 9)
    shell.dispose()
    // End to end: the shell over a half-built massing carries that cut.
    const b = buildingOf(0.4)
    const plan = planForm('tower', b, 0)
    const cutY = b.h * b.level
    const group = new THREE.Group()
    addHologram(group, plan.geo, plan.plans, palette, 'progress', cutY, b.w, b.d)
    const mesh = group.children.find((c) => (c as THREE.Mesh).isMesh === true) as THREE.Mesh
    const mat = mesh.material as THREE.MeshBasicMaterial
    const fake2 = { vertexShader: fake.vertexShader, fragmentShader: '#include <common>\n#include <color_fragment>', uniforms: {} as Record<string, { value: unknown }> }
    ;(mat.onBeforeCompile as unknown as (s: typeof fake2) => void)(fake2)
    expect((fake2.uniforms.uCutY.value as number)).toBeCloseTo(cutY, 9)
    plan.geo.dispose()
  })

  it('recesses the factory hall so trim stands proud without leaving the box', () => {
    // Doors, piers and the band sat coplanar with the hall wall and
    // z-fought. The hall front steps back 0.25; every front-face trim
    // stands at least 0.12 proud while all fronts stay on w x d.
    const b: PlacedBuilding = { ...buildingOf(0.6), x: 0, z: 0, w: 20, d: 9, h: 10, level: 0.5 }
    for (let index = 0; index < 3; index += 1) {
      const plan = planForm('factory', b, index)
      const rects = plan.plans.filter((p): p is Extract<PlanVolume, { shape: 'rect' }> => p.shape === 'rect')
      const hall = rects[0]
      expect(hall.cz + hall.hz).toBeCloseTo(b.d / 2 - 0.25, 3)
      let trim = 0
      for (const p of rects.slice(1)) {
        if (p.cz <= 0) continue
        trim += 1
        const front = p.cz + p.hz
        expect(front, 'trim front on the box').toBeLessThanOrEqual(b.d / 2 + 1e-3)
        expect(front - (hall.cz + hall.hz), 'trim proud of the hall').toBeGreaterThanOrEqual(0.12 - 1e-3)
      }
      expect(trim).toBeGreaterThan(0)
      plan.geo.dispose()
    }
  })

  it('steps stacked slabs back symmetrically with a ledge at every step', () => {
    // The stacked Product tower read torn where a sliver step half-covered
    // a window row: every step is now a symmetric setback of 0.05 w per
    // side (0.35+ units on real footprints) with a windowless trim ledge
    // ringing it, and tiers tile continuously from the foot on one grid.
    for (const w of [7, 8, 9]) {
      const h = 15
      const d = 8
      const tiers = clusterStackTiers(w, h, d)
      expect(tiers).toHaveLength(7)
      const rects = tiers.map((v) => v.plan).filter((p): p is Extract<PlanVolume, { shape: 'rect' }> => p !== null && p.shape === 'rect')
      expect(rects).toHaveLength(7)
      for (const p of rects) {
        expect(p.cx).toBeCloseTo(0, 9)
        expect(p.cz).toBeCloseTo(0, 9)
      }
      const walls = [rects[0], rects[2], rects[4], rects[6]]
      expect(walls[0].y0).toBeCloseTo(0, 9)
      for (let i = 0; i < walls.length - 1; i += 1) {
        expect(walls[i + 1].y0, 'tiers tile from the foot').toBeCloseTo(walls[i].y1, 9)
        expect(walls[i].hx - walls[i + 1].hx, 'symmetric setback per side').toBeGreaterThanOrEqual(0.35 - 1e-9)
        const ledge = rects[i * 2 + 1]
        expect(ledge.hx - walls[i + 1].hx, 'ledge rings wider than the tier above').toBeGreaterThan(0.05)
        expect(ledge.y0, 'ledge embeds into the tier below').toBeLessThanOrEqual(walls[i].y1 + 1e-9)
        expect(ledge.y1, 'ledge covers the step').toBeGreaterThanOrEqual(walls[i].y1 - 1e-9)
      }
      for (const t of tiers) t.geo.dispose()
    }
  })

  it('gives every volume a plan inside the box, and all forms carry trim', () => {
    for (const form of FORMS) {
      for (let s = 0; s < 8; s += 1) {
        const b = buildingOf((s + 0.5) / 8)
        const plan = planForm(form, b, 0)
        expect(plan.plans.length).toBeGreaterThan(0)
        for (const p of plan.plans) {
          if (p.shape === 'rect') {
            expect(p.cx - p.hx).toBeGreaterThanOrEqual(-b.w / 2 - 1e-3)
            expect(p.cx + p.hx).toBeLessThanOrEqual(b.w / 2 + 1e-3)
            expect(p.y1).toBeLessThanOrEqual(b.h + 1e-3)
          } else {
            expect(p.cx - p.rx).toBeGreaterThanOrEqual(-b.w / 2 - 1e-3)
            expect(p.cx + p.rx).toBeLessThanOrEqual(b.w / 2 + 1e-3)
          }
        }
        expect(kindsOf(plan.geo).has(KIND_TRIM), `${form} seed ${s} has trim`).toBe(true)
        plan.geo.dispose()
      }
    }
  })
})

describe('props placement', () => {
  const palette = readPalette()

  function layoutOf(form: DistrictForm, count: number): {
    center: { x: number; z: number }
    radius: number
    halfW: number
    halfD: number
    slug: string
    buildings: PlacedBuilding[]
  } {
    const buildings = Array.from({ length: count }, (_, i) => ({
      ...buildingOf((i + 0.5) / count),
      x: (i - (count - 1) / 2) * 10,
      z: 0
    }))
    let extent = 0
    for (const b of buildings) extent = Math.max(extent, Math.abs(b.x) + b.w / 2)
    const radius = extent + 4
    return { center: { x: 0, z: 0 }, radius, halfW: radius, halfD: radius, slug: `test-${form}`, buildings }
  }

  /** Every prop mesh sits inside the plinth box and clear of footprints.
   * Uses exact world bounding boxes, so merged spans count honestly. */
  function assertPropsInBox(
    group: THREE.Group,
    hx: number,
    hz: number,
    feet: Array<{ x: number; z: number; hw: number; hd: number }>,
    label: string,
    margin = 0.8
  ): number {
    group.updateMatrixWorld(true)
    const box = new THREE.Box3()
    let count = 0
    group.traverse((node) => {
      const mesh = node as THREE.Mesh
      if (mesh.isMesh !== true && (node as THREE.LineSegments).isLineSegments !== true) return
      const geo = (mesh as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
      if (geo === undefined) return
      if (geo.boundingBox === null) geo.computeBoundingBox()
      if (geo.boundingBox === null) return
      box.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld)
      count += 1
      const type = geo.type
      expect(box.min.x, `${label} ${type} min x`).toBeGreaterThanOrEqual(-hx - 0.05)
      expect(box.max.x, `${label} ${type} max x`).toBeLessThanOrEqual(hx + 0.05)
      expect(box.min.z, `${label} ${type} min z`).toBeGreaterThanOrEqual(-hz - 0.05)
      expect(box.max.z, `${label} ${type} max z`).toBeLessThanOrEqual(hz + 0.05)
      // Grade inlay (paving rings, engraved lanes) may pass under feet.
      const isGrade = type === 'RingGeometry' || (box.max.y - box.min.y < 0.02 && type === 'BufferGeometry')
      if (isGrade) return
      for (const f of feet) {
        const overlaps =
          box.max.x > f.x - f.hw - margin &&
          box.min.x < f.x + f.hw + margin &&
          box.max.z > f.z - f.hd - margin &&
          box.min.z < f.z + f.hd + margin
        expect(overlaps, `${label} ${type} clear of part`).toBe(false)
      }
    })
    return count
  }

  function clearOf(group: THREE.Group, hx: number, hz: number): void {
    group.updateMatrixWorld(true)
    const box = new THREE.Box3()
    group.traverse((node) => {
      const mesh = node as THREE.Mesh
      if (mesh.isMesh !== true && (node as THREE.LineSegments).isLineSegments !== true) return
      const geo = (mesh as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
      if (geo === undefined) return
      if (geo.boundingBox === null) geo.computeBoundingBox()
      if (geo.boundingBox === null) return
      box.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld)
      expect(box.min.x, `${geo.type} min x`).toBeGreaterThanOrEqual(-hx - 0.05)
      expect(box.max.x, `${geo.type} max x`).toBeLessThanOrEqual(hx + 0.05)
      expect(box.min.z, `${geo.type} min z`).toBeGreaterThanOrEqual(-hz - 0.05)
      expect(box.max.z, `${geo.type} max z`).toBeLessThanOrEqual(hz + 0.05)
    })
  }

  it('scatters clear of footprints and inside the radius', () => {
    const feet = [
      { x: 0, z: 0, hw: 3, hd: 3 },
      { x: 8, z: 2, hw: 2, hd: 2 }
    ]
    const pts = scatterInRadius(16, 0.4, 12, feet)
    expect(pts.length).toBeGreaterThan(6)
    for (const p of pts) {
      expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(16)
      for (const f of feet) {
        expect(Math.abs(p.x - f.x) > f.hw + 1.2 || Math.abs(p.z - f.z) > f.hd + 1.2).toBe(true)
      }
    }
  })

  it('tower plaza, factory yard, houses green and compound wall hold the radius', () => {
    const cases: Array<[DistrictForm, (g: THREE.Group, l: ReturnType<typeof layoutOf>) => void, number]> = [
      ['tower', (g, l) => towerPlaza(g, l as never, palette, []), 3],
      ['factory', (g, l) => factoryYard(g, l as never, palette, []), 2],
      ['houses', (g, l) => housesGreen(g, l as never, palette, []), 9],
      ['compound', (g, l) => compoundWall(g, l as never, palette, []), 4]
    ]
    for (const [form, build, count] of cases) {
      const layout = layoutOf(form, count)
      const group = new THREE.Group()
      build(group, layout)
      clearOf(group, layout.halfW, layout.halfD)
    }
  })

  it('keeps a wide-hall yard outside every footprint and inside the box', () => {
    // The new layout sizes: a lone factory hall ~20x9.
    const hall: PlacedBuilding = {
      ...buildingOf(0.6),
      x: 0,
      z: 0,
      w: 20,
      d: 9,
      h: 10,
      level: 0.5
    }
    const layout = {
      center: { x: 0, z: 0 },
      radius: 16,
      halfW: 14,
      halfD: 9,
      slug: 'test-factory-wide',
      buildings: [hall]
    }
    const group = new THREE.Group()
    factoryYard(group, layout as never, palette, [])
    const feet = [{ x: 0, z: 0, hw: 10, hd: 4.5 }]
    const meshes = assertPropsInBox(group, layout.halfW, layout.halfD, feet, 'wide-hall')
    expect(meshes).toBeGreaterThan(5)
  })

  it('spaces cottage windows symmetrically inside the wall', () => {
    // Panes used to land at -bw/4 + k*bw/2.5, so the last pane hung past
    // the wall corner. Every pane plus its half-width must stay inside.
    for (const bw of [2.0, 2.6, 3.4]) {
      for (const count of [1, 2, 3, 4]) {
        const xs = cottageWindowXs(bw, count)
        expect(xs).toHaveLength(count)
        const mean = xs.reduce((a, x) => a + x, 0) / xs.length
        expect(mean, `bw ${bw} count ${count} centred`).toBeCloseTo(0, 9)
        for (const x of xs) {
          expect(Math.abs(x) + 0.16, `bw ${bw} pane inside`).toBeLessThanOrEqual(bw / 2 + 1e-9)
        }
      }
    }
  })

  it('lines lane cottages between the parts and inside the rim', () => {
    const layout = layoutOf('houses', 6)
    const group = new THREE.Group()
    const spots = addCottages(group, layout as never, palette, [])
    // The neighbourhood stays a handful of small cottages: parts win.
    expect(spots.length).toBeGreaterThanOrEqual(6)
    expect(spots.length).toBeLessThanOrEqual(8)
    const feet = layout.buildings.map((b) => ({ x: b.x, z: b.z, hw: b.w / 2, hd: b.d / 2 }))
    for (const s of spots) {
      expect(Math.abs(s.x), 'cottage x in box').toBeLessThanOrEqual(layout.halfW - 1)
      expect(Math.abs(s.z), 'cottage z in box').toBeLessThanOrEqual(layout.halfD - 1)
      for (const f of feet) {
        expect(Math.abs(s.x - f.x) > f.hw + 2 || Math.abs(s.z - f.z) > f.hd + 2).toBe(true)
      }
    }
    for (let i = 0; i < spots.length; i += 1) {
      for (let j = i + 1; j < spots.length; j += 1) {
        expect(Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z)).toBeGreaterThan(3.5)
      }
    }
    // Trees still hold the green in number.
    const treeGroup = new THREE.Group()
    housesGreen(treeGroup, layout as never, palette, [])
    let blobSpots = 0
    treeGroup.traverse((node) => {
      const inst = node as THREE.InstancedMesh
      if (inst.isInstancedMesh !== true || inst.geometry.type !== 'IcosahedronGeometry') return
      const m = new THREE.Matrix4()
      for (let i = 0; i < inst.count; i += 1) {
        inst.getMatrixAt(i, m)
        const x = m.elements[12]
        const z = m.elements[14]
        blobSpots += 1
        expect(Math.abs(x), 'tree x in box').toBeLessThanOrEqual(layout.halfW)
        expect(Math.abs(z), 'tree z in box').toBeLessThanOrEqual(layout.halfD)
        for (const f of feet) {
          expect(Math.abs(x - f.x) > f.hw + 1 || Math.abs(z - f.z) > f.hd + 1).toBe(true)
        }
      }
    })
    expect(blobSpots).toBeGreaterThan(30)
  })

  it('keeps fixture trees clear of parts, cottages, the fountain and each other', () => {
    // Trees used to land where cottages later grew and to poke into the
    // Beta testers hologram. On the real Community layout every tree
    // stands clear of all of them and on the plinth.
    const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
    const model = buildSceneModel(graph, true)
    const layouts = layoutDistricts(model)
    const houses = layouts.find((l) => l.form === 'houses')
    expect(houses).toBeDefined()
    if (houses === undefined) return
    const group = new THREE.Group()
    const { cottages, trees } = housesGreen(group, houses, palette, [])
    expect(cottages.length).toBeGreaterThanOrEqual(7)
    expect(cottages.length).toBeLessThanOrEqual(8)
    expect(trees.length).toBeGreaterThan(0)
    const feet = houses.buildings.map((b) => ({
      x: b.x - houses.center.x,
      z: b.z - houses.center.z,
      hw: b.w / 2,
      hd: b.d / 2
    }))
    const clearRect = (x: number, z: number, hw: number, hd: number, margin: number): boolean =>
      feet.every((f) => Math.abs(x - f.x) > f.hw + hw + margin || Math.abs(z - f.z) > f.hd + hd + margin)
    for (const t of trees) {
      const rim = outlineDistance(houses.form, houses.halfW, houses.halfD, t.x, t.z)
      expect(rim, 'tree on the plinth').toBeLessThanOrEqual(-1)
      expect(clearRect(t.x, t.z, 0, 0, 1.2), 'tree clear of parts').toBe(true)
      expect(Math.abs(t.x) > 3.6 + 1.2 || Math.abs(t.z) > 3.6 + 1.2, 'tree clear of the fountain').toBe(true)
      for (const c of cottages) {
        expect(
          Math.abs(t.x - c.x) > 1.9 + 1.2 || Math.abs(t.z - c.z) > 1.9 + 1.2,
          'tree clear of cottages'
        ).toBe(true)
      }
    }
    for (let i = 0; i < trees.length; i += 1) {
      for (let j = i + 1; j < trees.length; j += 1) {
        expect(Math.hypot(trees[i].x - trees[j].x, trees[i].z - trees[j].z), 'trees keep apart').toBeGreaterThanOrEqual(
          1.5 - 1e-9
        )
      }
    }
  })

  /** Box corners outside the compound octagon (|x|/hx + |z|/hz > 1.307). */
  function octagonOverhang(
    f: { x: number; z: number; hw: number; hd: number },
    hx: number,
    hz: number
  ): boolean {
    for (const [cx, cz] of [
      [f.x - f.hw, f.z - f.hd],
      [f.x + f.hw, f.z - f.hd],
      [f.x - f.hw, f.z + f.hd],
      [f.x + f.hw, f.z + f.hd]
    ] as Array<[number, number]>) {
      if (Math.abs(cx) / hx + Math.abs(cz) / hz > 1.307) return true
    }
    return false
  }

  /** True when a wall segment touches an expanded part footprint. */
  function segCrossesRect(
    seg: WallSegment,
    f: { x: number; z: number; hw: number; hd: number },
    margin: number
  ): boolean {
    const x0 = f.x - f.hw - margin
    const x1 = f.x + f.hw + margin
    const z0 = f.z - f.hd - margin
    const z1 = f.z + f.hd + margin
    const inside = (x: number, z: number): boolean => x > x0 && x < x1 && z > z0 && z < z1
    if (inside(seg.ax, seg.az) || inside(seg.bx, seg.bz)) return true
    // Segment-segment crossing against the four rect edges.
    const cross = (
      ax: number, az: number, bx: number, bz: number,
      cx: number, cz: number, dx: number, dz: number
    ): boolean => {
      const denom = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx)
      if (Math.abs(denom) < 1e-9) return false
      const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / denom
      const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / denom
      return t > 0 && t < 1 && u > 0 && u < 1
    }
    return (
      cross(seg.ax, seg.az, seg.bx, seg.bz, x0, z0, x1, z0) ||
      cross(seg.ax, seg.az, seg.bx, seg.bz, x1, z0, x1, z1) ||
      cross(seg.ax, seg.az, seg.bx, seg.bz, x1, z1, x0, z1) ||
      cross(seg.ax, seg.az, seg.bx, seg.bz, x0, z1, x0, z0)
    )
  }

  it('holds every prop inside halfW/halfD minus 1 for every fixture district', () => {    const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
    const model = buildSceneModel(graph, true)
    const layouts = layoutDistricts(model)
    expect(layouts.map((l) => l.form).sort()).toEqual(['cluster', 'compound', 'factory', 'houses', 'tower'])
    for (const layout of layouts) {
      const group = new THREE.Group()
      let spots: PropSpot[] = []
      let segments: WallSegment[] = []
      if (layout.form === 'tower') spots = towerPlaza(group, layout, palette, [])
      if (layout.form === 'factory') spots = factoryYard(group, layout, palette, [])
      if (layout.form === 'houses') housesGreen(group, layout, palette, [])
      if (layout.form === 'compound') segments = compoundWall(group, layout, palette, [])
      if (layout.form === 'cluster') {
        const local = layout.buildings.map((b) => ({ ...b, x: b.x - layout.center.x, z: b.z - layout.center.z }))
        const cuts = local.map((b) => b.h * b.level)
        for (const spec of findBridges(local, cuts)) {
          const built = bridgeGeometry(local[spec.ai], local[spec.bi], spec)
          const mesh = new THREE.Mesh(built.geo, new THREE.MeshBasicMaterial({ color: lin(palette.ink) }))
          mesh.position.set(built.x, built.y, built.z)
          group.add(mesh)
        }
      }
      const feet = layout.buildings.map((b) => ({
        x: b.x - layout.center.x,
        z: b.z - layout.center.z,
        hw: b.w / 2,
        hd: b.d / 2
      }))
      // Box containment for every mesh (merged spans count honestly).
      const box = new THREE.Box3()
      let count = 0
      group.updateMatrixWorld(true)
      group.traverse((node) => {
        const mesh = node as THREE.Mesh
        if (mesh.isMesh !== true && (node as THREE.LineSegments).isLineSegments !== true) return
        const geo = (mesh as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
        if (geo === undefined) return
        if (geo.boundingBox === null) geo.computeBoundingBox()
        if (geo.boundingBox === null) return
        box.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld)
        count += 1
        expect(box.min.x, `${layout.slug} min x`).toBeGreaterThanOrEqual(-layout.halfW - 0.05)
        expect(box.max.x, `${layout.slug} max x`).toBeLessThanOrEqual(layout.halfW + 0.05)
        expect(box.min.z, `${layout.slug} min z`).toBeGreaterThanOrEqual(-layout.halfD - 0.05)
        expect(box.max.z, `${layout.slug} max z`).toBeLessThanOrEqual(layout.halfD + 0.05)
      })
      expect(count, `${layout.slug} builds props`).toBeGreaterThan(0)
      // Per-prop footprint clearance from spot data.
      for (const s of spots) {
        for (const f of feet) {
          expect(
            Math.abs(s.x - f.x) > f.hw + s.hw || Math.abs(s.z - f.z) > f.hd + s.hd,
            `${layout.slug} prop clear of part`
          ).toBe(true)
        }
      }
      // Wall segments never cross a part footprint (0.5 wall + margin).
      for (const seg of segments) {
        for (const f of feet) {
          expect(segCrossesRect(seg, f, 0.7), `${layout.slug} wall clear of part`).toBe(false)
        }
      }
      if (layout.slug === 'legal-and-operations') {
        const overhanging = feet.filter((f) => octagonOverhang(f, layout.halfW - 1, layout.halfD - 1))
        expect(overhanging, 'every part stands inside the octagon').toEqual([])
      }
    }
  })

  it('finds at most two face-adjacent bridges at solid heights', () => {
    const buildings: PlacedBuilding[] = [
      { ...buildingOf(0.2), x: 0, z: 0, w: 6, d: 6 },
      { ...buildingOf(0.5), x: 8, z: 0.5, w: 6, d: 6 },
      { ...buildingOf(0.8), x: 30, z: 0, w: 6, d: 6 }
    ]
    const cuts = [8, 9, 8]
    const bridges = findBridges(buildings, cuts)
    expect(bridges.length).toBeLessThanOrEqual(2)
    expect(bridges.length).toBeGreaterThan(0)
    for (const bridge of bridges) {
      const a = buildings[bridge.ai]
      const b = buildings[bridge.bi]
      const xGap = Math.abs(b.x - a.x) - (a.w + b.w) / 2
      const zGap = Math.abs(b.z - a.z) - (a.d + b.d) / 2
      const adjacent = (xGap > 0.4 && xGap < 4) || (zGap > 0.4 && zGap < 4)
      expect(adjacent).toBe(true)
      expect(bridge.y + 0.5).toBeLessThanOrEqual(Math.min(cuts[bridge.ai], cuts[bridge.bi]))
    }
  })
})
