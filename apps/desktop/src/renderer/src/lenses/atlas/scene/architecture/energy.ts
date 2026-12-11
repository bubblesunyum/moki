import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { AtlasPalette } from '../palette'
import { lin, makeSceneryMaterial } from './facade'
import { mergeBoxes } from './props'
import type { PlanVolume } from './massing'

/* Clean energy as architecture: warm sun-glass skins on solid roofs, timber
 * fins and light shelves on sun faces, slim turbines that turn slowly.
 * Motion follows facade.ts tickSolid: frozen under reduced motion. Every
 * skin sits below the status cut; fins and shelves are small boxes merged
 * per building, turbines one static mesh plus one rotor each. */

const REDUCED_MOTION =
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Warm photovoltaic glass: sun at low strength, never status. */
export function solarGlassMaterial(palette: AtlasPalette): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: lin(palette.sun).multiplyScalar(0.12),
    roughness: 0.3,
    metalness: 0.25,
    emissive: lin(palette.sun).multiplyScalar(0.3),
    emissiveIntensity: 1,
    envMapIntensity: 0.8
  })
}

/** Dark cyan-tinted PV glass with a warm sun edge: solar canopies and cell
 * skins read as photovoltaic, never as status windows. */
export function pvCellMaterial(palette: AtlasPalette): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: lin(palette.cyan).multiplyScalar(0.1),
    roughness: 0.25,
    metalness: 0.4,
    emissive: lin(palette.cyan).multiplyScalar(0.28),
    emissiveIntensity: 1,
    envMapIntensity: 1
  })
}

/** Timber shade: warm and matte, lighter than scaffolding brown. */
export function timberMaterial(palette: AtlasPalette): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: lin(palette.sun).multiplyScalar(0.45),
    roughness: 0.9,
    metalness: 0,
    emissive: lin(palette.sun).multiplyScalar(0.1),
    emissiveIntensity: 1
  })
}

interface Slab {
  w: number
  h: number
  d: number
  x: number
  y: number
  z: number
  ry?: number
  rz?: number
}

/** Merge sun-glass slabs into one mesh (one draw call). */
export function addSolarSlabs(
  group: THREE.Group,
  slabs: Slab[],
  palette: AtlasPalette,
  owned: THREE.Material[]
): void {
  if (slabs.length === 0) return
  const geos = slabs.map((s) => {
    const g = new THREE.BoxGeometry(Math.max(0.02, s.w), Math.max(0.02, s.h), Math.max(0.02, s.d))
    if (s.ry !== undefined) g.rotateY(s.ry)
    if (s.rz !== undefined) g.rotateZ(s.rz)
    g.translate(s.x, s.y, s.z)
    return g.toNonIndexed()
  })
  const merged = mergeGeometries(geos, false)
  for (const g of geos) g.dispose()
  if (merged === null) return
  const mat = solarGlassMaterial(palette)
  owned.push(mat)
  const mesh = new THREE.Mesh(merged, mat)
  mesh.castShadow = true
  group.add(mesh)
}

/** Timber brise-soleil fins down the +z sun face of every wide rect volume
 * below the cut, with a light shelf over the ground floor. All inside the
 * building box, all below the cut. `skip` lists face x positions the fins
 * must clear (planted bridge mouths). */
export function sunShading(
  group: THREE.Group,
  plans: PlanVolume[],
  cutY: number,
  halfD: number,
  palette: AtlasPalette,
  owned: THREE.Material[],
  skip: number[] = []
): void {
  const fins: Slab[] = []
  const shelves: Slab[] = []
  for (const p of plans) {
    if (p.shape !== 'rect' || p.hx < 1.4 || p.hz < 1) continue
    const top = Math.min(p.y1, cutY - 0.15)
    if (top < 2.2 || p.y0 > cutY - 0.4) continue
    const face = p.cz + p.hz
    // Fins stand proud of the wall but inside the box: the wall face sits
    // strictly inside halfD on real massings, leaving room for the fin.
    const proud = Math.min(0.22, Math.max(0.1, halfD - face - 0.06))
    if (proud < 0.08) continue
    const n = Math.max(2, Math.floor((p.hx * 2 - 0.6) / 1.2))
    for (let k = 0; k < n; k += 1) {
      const x = p.cx - p.hx + 0.4 + (k / Math.max(1, n - 1)) * (p.hx * 2 - 0.8)
      if (skip.some((sx) => Math.abs(x - sx) < 0.75)) continue
      fins.push({ w: 0.07, h: Math.max(0.5, top - p.y0 - 0.5), d: proud, x, y: (p.y0 + 0.3 + top) / 2, z: face + proud / 2 - 0.02 })
    }
    // Light shelf: a sun-glass brow over the ground floor, sized to the
    // recess so it never leaves the box.
    if (p.y0 < 1 && top > 2.6) {
      const depth = Math.min(0.9, p.hz * 0.4, halfD - face - 0.08)
      if (depth > 0.25) {
        shelves.push({ w: p.hx * 2 - 0.4, h: 0.07, d: depth, x: p.cx, y: 2.4, z: face + depth / 2 - 0.03 })
      }
    }
  }
  if (fins.length > 0) {
    const mat = timberMaterial(palette)
    owned.push(mat)
    const mesh = new THREE.Mesh(mergeBoxes(fins), mat)
    mesh.castShadow = true
    group.add(mesh)
  }
  addSolarSlabs(group, shelves, palette, owned)
}

export interface Turbine {
  group: THREE.Group
  rotor: THREE.Mesh
}

/** Vertical-axis crown rotor: a slim sleeve with three upright blades that
 * spins around its mast. No sweeping disc, so it fits the crown wherever
 * the mast itself stands solid. Frozen under reduced motion, like tickSolid. */
export function addCrownSleeve(
  parent: THREE.Group,
  x: number,
  yCenter: number,
  z: number,
  orbitR: number,
  h: number,
  palette: AtlasPalette,
  owned: THREE.Material[],
  phase = 0
): void {
  const parts: THREE.BufferGeometry[] = []
  for (let k = 0; k < 3; k += 1) {
    const a = (k / 3) * Math.PI * 2
    const blade = new THREE.BoxGeometry(0.035, h, 0.15).toNonIndexed()
    blade.rotateY(-a)
    blade.translate(Math.cos(a) * orbitR, yCenter, Math.sin(a) * orbitR)
    parts.push(blade)
  }
  const geo = mergeGeometries(parts, false)
  for (const g of parts) g.dispose()
  if (geo === null) return
  const mat = makeSceneryMaterial(palette, 0.2)
  owned.push(mat)
  const rotor = new THREE.Mesh(geo, mat)
  // Spin about the mast axis: the geometry already stands in place, so
  // rotate a wrapper to keep the offset centre fixed.
  const wrap = new THREE.Group()
  wrap.position.set(x, 0, z)
  rotor.castShadow = true
  wrap.add(rotor)
  parent.add(wrap)
  if (!REDUCED_MOTION) {
    rotor.onBeforeRender = () => {
      wrap.rotation.y = phase + (performance.now() / 1000) * 0.5
    }
  }
}

/** Slim turbine: pole + nacelle merged into the statics, one spinning rotor
 * in front of the mast. Frozen under reduced motion, like tickSolid.
 * `mastH` and `bladeR` fit the turbine to its headroom; `yaw` aims the
 * rotor axis so the blades never sweep the riser behind. */
export function addTurbine(
  parent: THREE.Group,
  x: number,
  yBase: number,
  z: number,
  scale: number,
  palette: AtlasPalette,
  owned: THREE.Material[],
  phase = 0,
  opts: { yaw?: number; mastH?: number; bladeR?: number } = {}
): Turbine {
  const group = new THREE.Group()
  group.position.set(x, yBase, z)
  group.rotation.y = opts.yaw ?? 0
  const mastH = opts.mastH ?? 2.1 * scale
  const bladeR = opts.bladeR ?? 1.05 * scale
  const pole = new THREE.CylinderGeometry(0.05 * scale, 0.08 * scale, mastH, 8).toNonIndexed()
  pole.translate(0, mastH / 2, 0)
  const nacelle = new THREE.BoxGeometry(0.16 * scale, 0.16 * scale, 0.34 * scale).toNonIndexed()
  nacelle.translate(0, mastH, 0)
  const statics = mergeGeometries([pole, nacelle], false)
  pole.dispose()
  nacelle.dispose()
  const scenery = makeSceneryMaterial(palette, 0.18)
  owned.push(scenery)
  if (statics !== null) {
    const mesh = new THREE.Mesh(statics, scenery)
    mesh.castShadow = true
    group.add(mesh)
  }
  // Three readable blades in the yz plane, spinning about x.
  const parts: THREE.BufferGeometry[] = []
  for (let k = 0; k < 3; k += 1) {
    const blade = new THREE.BoxGeometry(0.04 * scale, bladeR, 0.17 * scale).toNonIndexed()
    blade.translate(0, bladeR / 2 + 0.1 * scale, 0)
    blade.rotateX((k / 3) * Math.PI * 2)
    parts.push(blade)
  }
  const hub = new THREE.SphereGeometry(0.1 * scale, 8, 6).toNonIndexed()
  parts.push(hub)
  const rotorGeo = mergeGeometries(parts, false)
  for (const g of parts) g.dispose()
  const bladeMat = makeSceneryMaterial(palette, 0.3)
  owned.push(bladeMat)
  const rotor = new THREE.Mesh(rotorGeo ?? new THREE.BufferGeometry(), bladeMat)
  rotor.position.set(0, mastH, 0.2 * scale)
  rotor.castShadow = true
  group.add(rotor)
  if (!REDUCED_MOTION) {
    const speed = 0.45
    rotor.onBeforeRender = () => {
      rotor.rotation.x = phase + (performance.now() / 1000) * speed
    }
  }
  parent.add(group)
  return { group, rotor }
}
