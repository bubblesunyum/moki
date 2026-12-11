import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { PLINTH_TOP, hashId, type DistrictLayout } from '../layout'
import type { AtlasPalette } from '../palette'
import { makeSceneryMaterial } from './facade'
import { Dresser } from './gardens'
import { addTurbine, pvCellMaterial, timberMaterial } from './energy'
import { footprintsOf, mergeBoxes, outlined, scatterOnPlinth, type Footprint, type PropSpot } from './props'

/* Factory yard on the far side from the default camera (camera sits +z/-x,
 * so the yard works at -z and +x): lattice gantry crane from thin members,
 * low tanks beside the hall (never inside a footprint, never past the rim),
 * ground-level pipe racks clear of the hall, plus the clean-energy corner. */

export function factoryYard(
  district: THREE.Group,
  layout: DistrictLayout,
  palette: AtlasPalette,
  owned: THREE.Material[]
): PropSpot[] {
  const base = PLINTH_TOP
  const feet = footprintsOf(layout)
  const hallSouth = Math.min(...feet.map((f) => f.z - f.hd))
  const hallNorth = Math.max(...feet.map((f) => f.z + f.hd))
  const hallMidZ = (hallSouth + hallNorth) / 2
  const east = Math.max(...feet.map((f) => f.x + f.hw))
  const west = Math.min(...feet.map((f) => f.x - f.hw))
  // Hard plinth bounds for prop centres (half extents minus 1).
  const bx = Math.max(1.5, layout.halfW - 1)
  const bz = Math.max(1.5, layout.halfD - 1)
  const clampX = (x: number, r: number): number => Math.min(bx - r, Math.max(-(bx - r), x))
  const clampZ = (z: number, r: number): number => Math.min(bz - r, Math.max(-(bz - r), z))
  const scenery = makeSceneryMaterial(palette)
  owned.push(scenery)
  // Tanks beside the hall, lower than it: east end, west if tight, else a
  // rank behind — always inside the bounds, outside every footprint.
  let tankX = east + 2.8
  if (tankX + 1.4 > bx) tankX = west - 2.8
  const tankSpots: Array<{ x: number; z: number }> = []
  for (let i = 0; i < 3; i += 1) {
    let tx = tankX
    let tz = hallMidZ - 2.8 + i * 2.8
    if (Math.abs(tx) + 1.4 > bx) {
      tx = (east + west) / 2 - 4 + i * 4
      tz = hallSouth - 8.6
    }
    tankSpots.push({ x: clampX(tx, 1.4), z: clampZ(tz, 1.4) })
  }
  // Gantry crane: thin lattice legs, lattice beam, hook line + hook.
  const crane: Array<{ w: number; h: number; d: number; x: number; y: number; z: number; ry?: number }> = []
  const span = Math.min(11, Math.max(3, (bx - 1) * 1.2))
  const legH = 4.2
  const cz = clampZ(hallSouth - 3.4, 1)
  for (const lx of [-span / 2, span / 2]) {
    for (const off of [-0.45, 0.45]) {
      crane.push({ w: 0.14, h: legH, d: 0.14, x: lx + off, y: base + legH / 2, z: cz })
    }
    crane.push({ w: 1.2, h: 0.14, d: 0.14, x: lx, y: base + legH, z: cz })
    // X brace between the paired posts.
    crane.push({ w: 0.09, h: legH * 0.62, d: 0.09, x: lx, y: base + legH / 2, z: cz, ry: 0.5 })
    crane.push({ w: 0.09, h: legH * 0.62, d: 0.09, x: lx, y: base + legH / 2, z: cz, ry: -0.5 })
  }
  crane.push({ w: span + 1.4, h: 0.14, d: 0.14, x: 0, y: base + legH + 0.35, z: cz })
  crane.push({ w: span + 1.4, h: 0.14, d: 0.14, x: 0, y: base + legH - 0.35, z: cz })
  for (let t = 0; t <= 10; t += 1) {
    crane.push({ w: 0.08, h: 0.84, d: 0.08, x: -span / 2 + (t / 10) * span, y: base + legH, z: cz })
  }
  for (let t = 0; t < 10; t += 1) {
    crane.push({ w: 0.07, h: 1.15, d: 0.07, x: -span / 2 + ((t + 0.5) / 10) * span, y: base + legH, z: cz, ry: t % 2 === 0 ? 0.85 : -0.85 })
  }
  crane.push({ w: 0.07, h: 2.4, d: 0.07, x: 2.0, y: base + legH - 1.2, z: cz })
  crane.push({ w: 0.5, h: 0.4, d: 0.5, x: 2.0, y: base + legH - 2.6, z: cz })
  const craneGeo = mergeBoxes(crane)
  const craneMesh = new THREE.Mesh(craneGeo, scenery)
  craneMesh.castShadow = true
  district.add(craneMesh)
  const craneEdge = outlined(craneGeo, palette, 0.14)
  district.add(craneEdge)
  owned.push(craneEdge.material as THREE.Material)
  // Tanks beside the hall, lower than it: raised walls, edges that read.
  const tankMat = makeSceneryMaterial(palette, 0.14)
  owned.push(tankMat)
  const tankGeos: THREE.BufferGeometry[] = []
  for (const spot of tankSpots) {
    const tank = new THREE.CylinderGeometry(1.1, 1.1, 2.2, 18).toNonIndexed()
    tank.translate(spot.x, base + 1.1, spot.z)
    tankGeos.push(tank)
    const cap = new THREE.SphereGeometry(1.1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed()
    cap.translate(spot.x, base + 2.2, spot.z)
    tankGeos.push(cap)
    const ladder = new THREE.BoxGeometry(0.24, 2.4, 0.1).toNonIndexed()
    ladder.translate(spot.x - 1.15, base + 1.2, spot.z)
    tankGeos.push(ladder)
    const ring = new THREE.TorusGeometry(1.12, 0.06, 6, 28).toNonIndexed()
    ring.rotateX(Math.PI / 2)
    ring.translate(spot.x, base + 1.5, spot.z)
    tankGeos.push(ring)
  }
  const tankGeo = mergeGeometries(tankGeos, false)
  for (const g of tankGeos) g.dispose()
  if (tankGeo !== null) {
    const tanks = new THREE.Mesh(tankGeo, tankMat)
    tanks.castShadow = true
    district.add(tanks)
    const tankEdge = outlined(tankGeo, palette, 0.16)
    district.add(tankEdge)
    owned.push(tankEdge.material as THREE.Material)
  }
  // Pipe racks at ground level, behind the hall, inside the bounds.
  const rack: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = []
  const rackLen = Math.min(10.5, Math.max(3, (bx - 1) * 1.4))
  const rackZ = clampZ(hallSouth - 6.2, 1)
  for (let p = 0; p < 5; p += 1) {
    rack.push({ w: 0.25, h: 1.2, d: 0.25, x: -rackLen / 2 + 1 + p * ((rackLen - 2) / 4), y: base + 0.6, z: rackZ })
  }
  for (let p = 0; p < 3; p += 1) {
    rack.push({ w: rackLen, h: 0.18, d: 0.18, x: 0, y: base + 1.0 + p * 0.28, z: rackZ - 0.2 + p * 0.2 })
  }
  const rackGeo = mergeBoxes(rack)
  district.add(new THREE.Mesh(rackGeo, scenery))
  const rackEdge = outlined(rackGeo, palette, 0.12)
  district.add(rackEdge)
  owned.push(rackEdge.material as THREE.Material)
  // Clean-energy corner beside the crane: turbines and a solar canopy.
  const energySpots = addYardEnergy(district, layout, feet, tankSpots, { cz, span, rackZ, rackLen, bx, bz }, palette, owned)
  // Yard groves: a few big clustered planter masses where the working
  // yard leaves room — beds with overflowing canopy and one small tree.
  {
    const grown: Footprint[] = [
      ...feet,
      ...tankSpots.map((t) => ({ x: t.x, z: t.z, hw: 1.4, hd: 1.4 })),
      ...energySpots.map((s) => ({ x: s.x, z: s.z, hw: 1.6, hd: 1.6 })),
      { x: 0, z: cz, hw: span / 2 + 1, hd: 1 },
      { x: 0, z: rackZ, hw: rackLen / 2 + 0.5, hd: 0.8 }
    ]
    const groves = scatterOnPlinth(layout, hashId(layout.slug) * 4.7 + 2.1, 4, grown, 2.2, 3.0)
    // One dresser per grove: each grove merges into its own meshes, so no
    // single mesh ever spans across a part footprint.
    for (const [gi, g] of groves.entries()) {
      const dresser = new Dresser(district, palette, owned, hashId(layout.slug) * 6.1 + gi * 0.37 + 0.4)
      dresser.bed(g.x, base + 0.15, g.z, 1.5, 0.5, 0.3)
      dresser.blob(g.x - 0.45, base + 0.7, g.z, 0.7, 0.6)
      dresser.blob(g.x + 0.35, base + 0.85, g.z + 0.1, 0.8, 0.65)
      dresser.tree(g.x + 0.1, base + 0.2, g.z - 0.1, 0.9)
      dresser.finish()
    }
  }
  return [...tankSpots.map((t) => ({ x: t.x, z: t.z, hw: 1.4, hd: 1.4 })), ...energySpots]
}

/** District clean-energy corner: slim turbines and a solar canopy beside
 * the crane, clear of the hall, tanks, crane and racks. Candidates are
 * clamped to hold the rotor sweep and the whole canopy on the plinth, then
 * re-checked — a clamped spot that no longer clears is skipped. */
export interface YardGeom {
  cz: number
  span: number
  rackZ: number
  rackLen: number
  bx: number
  bz: number
}

export function addYardEnergy(
  district: THREE.Group,
  layout: DistrictLayout,
  feet: Footprint[],
  tankSpots: Array<{ x: number; z: number }>,
  geom: YardGeom,
  palette: AtlasPalette,
  owned: THREE.Material[]
): PropSpot[] {
  const base = PLINTH_TOP
  const { cz, span, rackZ, rackLen, bx, bz } = geom
  const seed = hashId(layout.slug) * 9.7 + 0.5
  const used: Footprint[] = [
    ...feet,
    ...tankSpots.map((t) => ({ x: t.x, z: t.z, hw: 1.4, hd: 1.4 })),
    { x: 0, z: cz, hw: span / 2 + 1, hd: 1 },
    { x: 0, z: rackZ, hw: rackLen / 2 + 0.5, hd: 0.8 }
  ]
  const clampE = (v: number, lim: number, r: number): number => {
    const edge = Math.max(0.5, lim - r)
    return Math.min(edge, Math.max(-edge, v))
  }
  const clearOf = (x: number, z: number, m: number): boolean =>
    used.every((f) => Math.abs(x - f.x) > f.hw + m || Math.abs(z - f.z) > f.hd + m)
  const energySpots: PropSpot[] = []
  // Turbines stand clearly above the hall roof: the rotor flies a blade
  // above the teeth, slim enough to stay a yard object, not a tower.
  const hallH = layout.buildings.reduce((max, b) => Math.max(max, b.h), 6)
  const yardMast = Math.min(12, 0.82 * hallH + 1.5)
  const yardBlade = Math.min(1.8, Math.max(1.2, hallH * 0.14))
  if (bx > 2.5 && bz > 2.5) {
    for (const spot of scatterOnPlinth(layout, seed, 4, used, 1.6, 2.5)) {
      if (energySpots.length >= 2) break
      const x = clampE(spot.x, bx, 2.4)
      const z = clampE(spot.z, bz, 2.4)
      if (energySpots.some((t) => Math.hypot(x - t.x, z - t.z) < 2.5)) continue
      if (!clearOf(x, z, 1.6)) continue
      addTurbine(district, x, base, z, 1.4, palette, owned, seed + x, { mastH: yardMast, bladeR: yardBlade })
      energySpots.push({ x, z, hw: 0.6, hd: 0.6 })
    }
  }
  const turbineAvoid = energySpots.map((s) => ({ x: s.x, z: s.z, hw: 1.6, hd: 1.6 }))
  for (const spot of scatterOnPlinth(layout, seed + 4.2, 4, [...used, ...turbineAvoid], 2.8, 0)) {
    const cx = clampE(spot.x, bx, 1.5)
    const czz = clampE(spot.z, bz, 1.2)
    if (![...used, ...turbineAvoid].every((f) => Math.abs(cx - f.x) > f.hw + 2.8 || Math.abs(czz - f.z) > f.hd + 2.8)) continue
    // A solar canopy, scaled down: slim timber posts, a dark cyan PV skin
    // with cell divisions, never a table.
    const timber = timberMaterial(palette)
    owned.push(timber)
    const posts = [
      { w: 0.1, h: 2.0, d: 0.1, x: cx - 1.0, y: base + 1.0, z: czz - 0.7 },
      { w: 0.1, h: 2.0, d: 0.1, x: cx + 1.0, y: base + 1.0, z: czz - 0.7 },
      { w: 0.1, h: 2.0, d: 0.1, x: cx - 1.0, y: base + 1.0, z: czz + 0.7 },
      { w: 0.1, h: 2.0, d: 0.1, x: cx + 1.0, y: base + 1.0, z: czz + 0.7 }
    ]
    const postMesh = new THREE.Mesh(mergeBoxes(posts), timber)
    postMesh.castShadow = true
    district.add(postMesh)
    const pv = pvCellMaterial(palette)
    owned.push(pv)
    const skin = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.07, 1.8), pv)
    skin.position.set(cx, base + 2.04, czz)
    skin.castShadow = true
    district.add(skin)
    const cellMat = makeSceneryMaterial(palette, 0.16)
    owned.push(cellMat)
    const cells = [
      { w: 2.42, h: 0.03, d: 0.05, x: cx, y: base + 2.08, z: czz - 0.3 },
      { w: 2.42, h: 0.03, d: 0.05, x: cx, y: base + 2.08, z: czz + 0.3 },
      { w: 0.05, h: 0.03, d: 1.82, x: cx, y: base + 2.08, z: czz }
    ]
    district.add(new THREE.Mesh(mergeBoxes(cells), cellMat))
    energySpots.push({ x: cx, z: czz, hw: 1.3, hd: 1.0 })
    break
  }
  return energySpots
}
