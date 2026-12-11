import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { PlacedBuilding } from '../layout'
import type { DistrictForm } from '../../atlasAreas'
import { planForm } from './forms'
import { Dresser } from './gardens'
import { dressSetbacks, terracesBelow } from './terraces'
import { addSolarSlabs, addTurbine, sunShading } from './energy'
import { buildCore, type BuildingCtx } from '../buildings'
import { buildFactory } from '../districts/factory'
import { PLINTH_TOP, layoutDistricts } from '../layout'
import { readPalette } from '../palette'
import { buildAtlasTiles } from '../../atlasModel'
import { buildAtlasAreas } from '../../atlasAreas'
import { GREATER_BETA } from '../../sources'
import { ATLAS_FIXTURES } from '../../atlasFixtures'
import { buildSceneModel } from '../sceneModel'

/* Solarpunk dressing contracts: every garden and sun-skin stays inside its
 * part's w x d footprint and below the status cut (a hologram floor has no
 * garden yet), and the canopy never reads as the done mint. */

const FORMS: DistrictForm[] = ['tower', 'cluster', 'factory', 'houses', 'compound']

function buildingOf(seed: number, level = 0.5): PlacedBuilding {
  return {
    id: `dress-${seed.toFixed(3)}`,
    bucket: 'progress',
    blocked: false,
    active: null,
    x: 0,
    z: 0,
    w: 6 + seed * 2,
    d: 6 + (1 - seed) * 2,
    h: 10 + seed * 20,
    level,
    seed
  }
}

function boxOf(node: THREE.Object3D): THREE.Box3 {
  node.updateMatrixWorld(true)
  const box = new THREE.Box3()
  node.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (mesh.isMesh !== true && (child as THREE.LineSegments).isLineSegments !== true) return
    const geo = (mesh as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
    if (geo === undefined) return
    if (geo.boundingBox === null) geo.computeBoundingBox()
    if (geo.boundingBox === null) return
    // Instanced canopy spreads past its base geometry; measure instances.
    if ((mesh as THREE.InstancedMesh).isInstancedMesh === true) {
      const inst = mesh as THREE.InstancedMesh
      const m = new THREE.Matrix4()
      for (let i = 0; i < inst.count; i += 1) {
        inst.getMatrixAt(i, m)
        const c = new THREE.Vector3().setFromMatrixPosition(m)
        mesh.localToWorld(c)
        box.expandByPoint(c)
      }
      return
    }
    const b = geo.boundingBox.clone().applyMatrix4(mesh.matrixWorld)
    box.union(b)
  })
  return box
}

describe('solarpunk dressing', () => {
  it('plants every terrace inside the box and below the cut', () => {
    const palette = readPalette()
    for (const form of FORMS) {
      for (let s = 0; s < 8; s += 1) {
        const seed = (s + 0.5) / 8
        const b = buildingOf(seed, 0.5)
        const plan = planForm(form, b, 0)
        const cutY = b.h * b.level
        const group = new THREE.Group()
        const owned: THREE.Material[] = []
        const dresser = new Dresser(group, palette, owned, seed)
        dressSetbacks(dresser, b, plan.plans, cutY, seed)
        const { blobs } = dresser.finish()
        if (blobs === 0) {
          plan.geo.dispose()
          continue
        }
        const box = boxOf(group)
        expect(box.min.x, `${form} s${s} min x`).toBeGreaterThanOrEqual(-b.w / 2 - 0.35)
        expect(box.max.x, `${form} s${s} max x`).toBeLessThanOrEqual(b.w / 2 + 0.35)
        expect(box.min.z, `${form} s${s} min z`).toBeGreaterThanOrEqual(-b.d / 2 - 0.35)
        expect(box.max.z, `${form} s${s} max z`).toBeLessThanOrEqual(b.d / 2 + 0.35)
        // Canopy sits on its terrace: bounded slack above the cut, roots below.
        expect(box.min.y, `${form} s${s} roots below cut`).toBeLessThan(cutY)
        expect(box.max.y, `${form} s${s} canopy near cut`).toBeLessThanOrEqual(cutY + 1.2)
        for (const t of terracesBelow(plan.plans, cutY, b.h)) {
          expect(t.y, `${form} s${s} terrace below cut`).toBeLessThan(cutY)
        }
        plan.geo.dispose()
      }
    }
  })

  it('grows nothing solid-side for an unstarted part', () => {
    const palette = readPalette()
    for (const form of FORMS) {
      const b = buildingOf(0.4, 0)
      const plan = planForm(form, b, 0)
      expect(terracesBelow(plan.plans, 0, b.h)).toEqual([])
      const group = new THREE.Group()
      const dresser = new Dresser(group, palette, [], 0.4)
      dressSetbacks(dresser, b, plan.plans, 0, 0.4)
      expect(dresser.finish().blobs).toBe(0)
      expect(group.children).toHaveLength(0)
      plan.geo.dispose()
    }
  })

  it('keeps the canopy dark leaf, far from the done mint', () => {
    const palette = readPalette()
    const b = buildingOf(0.7, 1)
    const plan = planForm('tower', b, 0)
    const group = new THREE.Group()
    const dresser = new Dresser(group, palette, [], 0.7)
    dressSetbacks(dresser, b, plan.plans, b.h, 0.7)
    dresser.finish()
    let checked = 0
    const c = new THREE.Color()
    group.traverse((child) => {
      const inst = child as THREE.InstancedMesh
      if (inst.isInstancedMesh !== true || inst.instanceColor === null) return
      for (let i = 0; i < inst.count; i += 1) {
        inst.getColorAt(i, c)
        // Dusty leaf shade with a warm crown: reads on dark, dim in every
        // channel, green never the loud mint that means done.
        expect(c.r, 'canopy r dim').toBeLessThan(0.35)
        expect(c.g, 'canopy g dim').toBeLessThan(0.45)
        expect(c.b, 'canopy b dim').toBeLessThan(0.35)
        checked += 1
      }
    })
    expect(checked).toBeGreaterThan(0)
    plan.geo.dispose()
  })

  it('lays sun glass and timber inside the box and below the cut', () => {
    const palette = readPalette()
    const b = buildingOf(0.5, 1)
    const plan = planForm('cluster', b, 1)
    const cutY = b.h
    const group = new THREE.Group()
    const owned: THREE.Material[] = []
    sunShading(group, plan.plans, cutY, b.d / 2, palette, owned)
    addSolarSlabs(
      group,
      [{ w: b.w * 0.5, h: 0.07, d: 0.5, x: 0, y: 2.4, z: b.d / 2 - 0.4 }],
      palette,
      owned
    )
    const box = boxOf(group)
    expect(box.min.x).toBeGreaterThanOrEqual(-b.w / 2 - 0.05)
    expect(box.max.x).toBeLessThanOrEqual(b.w / 2 + 0.05)
    expect(box.min.z).toBeGreaterThanOrEqual(-b.d / 2 - 0.05)
    expect(box.max.z).toBeLessThanOrEqual(b.d / 2 + 0.05)
    expect(box.max.y).toBeLessThanOrEqual(cutY)
    for (const mat of owned) {
      expect(mat instanceof THREE.Material).toBe(true)
    }
    plan.geo.dispose()
  })

  it('roots turbine masts at their base with the rotor on top', () => {
    const palette = readPalette()
    const group = new THREE.Group()
    const owned: THREE.Material[] = []
    const { group: tg, rotor } = addTurbine(group, 1, 0, -2, 1, palette, owned, 0)
    const box = new THREE.Box3().setFromObject(tg)
    expect(box.min.y).toBeGreaterThanOrEqual(-0.01)
    expect(rotor.position.y).toBeGreaterThan(box.min.y + 1)
    expect(box.max.y - box.min.y).toBeGreaterThan(2)
    // Slim: the whole turbine fits in a 3-unit column.
    expect(box.max.x - box.min.x).toBeLessThan(3)
    expect(box.max.z - box.min.z).toBeLessThan(3)
    expect(owned.length).toBeGreaterThan(0)
  })

  it('flies yard rotors above the sawtooth teeth', () => {
    // The real Engineering yard: turbines must read above the hall roof.
    const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
    const model = buildSceneModel(graph, true)
    const layouts = layoutDistricts(model)
    const factory = layouts.find((l) => l.form === 'factory')
    expect(factory).toBeDefined()
    if (factory === undefined) return
    const hallH = Math.max(...factory.buildings.map((b) => b.h))
    const ctx: BuildingCtx = { palette: readPalette(), dimOf: () => 1, dark: new THREE.MeshStandardMaterial() }
    const parent = new THREE.Group()
    buildFactory(parent, factory, ctx, [])
    const rotors: THREE.Vector3[] = []
    parent.traverse((node) => {
      const mesh = node as THREE.Mesh
      if (mesh.isMesh !== true || typeof mesh.onBeforeRender !== 'function') return
      // Spinning rotors turn about x; frozen reduced-motion builds leave
      // the rotor standing at mast-head height instead.
      const spins = mesh.onBeforeRender.toString().includes('rotation.x')
      const wp = new THREE.Vector3()
      mesh.getWorldPosition(wp)
      if (spins && wp.y > PLINTH_TOP + 0.82 * hallH - 0.5) rotors.push(wp)
    })
    expect(rotors.length).toBeGreaterThan(0)
  })

  it('draws unstarted lots as dim cyan outlines with no hatch', () => {
    const ctx: BuildingCtx = { palette: readPalette(), dimOf: () => 1, dark: new THREE.MeshStandardMaterial() }
    const parent = new THREE.Group()
    const built = buildCore(
      parent,
      { id: 'l0', bucket: 'notStarted', blocked: false, active: null, x: 0, z: 0, w: 6, d: 6, h: 10, level: 0, seed: 0.5 },
      ctx,
      'compound',
      1
    )
    expect(built.solid).toBeNull()
    const cyan = readPalette().cyan
    let lines = 0
    built.group.traverse((node) => {
      const seg = node as THREE.LineSegments
      if (seg.isLineSegments !== true) return
      const c = (seg.material as THREE.LineBasicMaterial).color
      lines += 1
      // Every line sits in the cyan family, never neutral white.
      const dCyan = Math.hypot(c.r - cyan.r * 0.5, c.g - cyan.g * 0.5, c.b - cyan.b * 0.5)
      const dWhite = Math.hypot(c.r - 0.5, c.g - 0.5, c.b - 0.5)
      expect(dCyan).toBeLessThan(dWhite)
    })
    // Massing edges + lot brackets only: the hatch cloud is gone.
    expect(lines).toBe(2)
  })
})
