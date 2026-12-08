import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { PLINTH_TOP, hashId, type DistrictLayout } from '../layout'
import type { AtlasPalette } from '../palette'
import { outlineDistance } from '../plinthOutline'
import { lin, makeSceneryMaterial } from './facade'
import { rng } from './massing'

/* Scenery props: unlit near-black mass with fine highlights, never status
 * colour, plus a few tiny warm lamps. One merged/instanced mesh per prop
 * kind per district. All positions are tested: inside halfW/halfD minus 1
 * and outside every part footprint. Feet stand on PLINTH_TOP. */

export interface Footprint {
  x: number
  z: number
  hw: number
  hd: number
}

export function footprintsOf(layout: DistrictLayout): Footprint[] {
  return layout.buildings.map((b) => ({
    x: b.x - layout.center.x,
    z: b.z - layout.center.z,
    hw: b.w / 2,
    hd: b.d / 2
  }))
}

/** Rejection-sampled points on the plinth, a unit in from its real outline
 * (a round plinth has no box corners) and clear of footprints. `separate`
 * keeps sampled points apart from each other. */
export function scatterOnPlinth(
  layout: Pick<DistrictLayout, 'form' | 'halfW' | 'halfD'>,
  seed: number,
  count: number,
  avoid: Footprint[],
  margin = 1.2,
  separate = 0
): Array<{ x: number; z: number }> {
  const rand = rng(seed)
  const out: Array<{ x: number; z: number }> = []
  for (let tries = 0; tries < count * 60 && out.length < count; tries += 1) {
    const x = (rand() * 2 - 1) * Math.max(0.5, layout.halfW - 1)
    const z = (rand() * 2 - 1) * Math.max(0.5, layout.halfD - 1)
    if (outlineDistance(layout.form, layout.halfW, layout.halfD, x, z) > -1) continue
    const clear = avoid.every(
      (f) => Math.abs(x - f.x) > f.hw + margin || Math.abs(z - f.z) > f.hd + margin
    )
    if (!clear) continue
    if (separate > 0 && out.some((p) => Math.hypot(x - p.x, z - p.z) < separate)) continue
    out.push({ x, z })
  }
  return out
}

/** Rejection-sampled points inside radius, clear of footprints. */
export function scatterInRadius(
  radius: number,
  seed: number,
  count: number,
  avoid: Footprint[],
  margin = 1.2,
  rMin = 2
): Array<{ x: number; z: number }> {
  const rand = rng(seed)
  const out: Array<{ x: number; z: number }> = []
  for (let tries = 0; tries < count * 40 && out.length < count; tries += 1) {
    const a = rand() * Math.PI * 2
    const r = rMin + Math.sqrt(rand()) * Math.max(0.5, radius - 1.5 - rMin)
    const x = Math.cos(a) * r
    const z = Math.sin(a) * r
    const clear = avoid.every(
      (f) => Math.abs(x - f.x) > f.hw + margin || Math.abs(z - f.z) > f.hd + margin
    )
    if (clear) out.push({ x, z })
  }
  return out
}

/** Merge plain boxes into one scenery mesh (caller supplies material). */
export function mergeBoxes(parts: Array<{ w: number; h: number; d: number; x: number; y: number; z: number; ry?: number }>): THREE.BufferGeometry {
  const geos = parts.map((p) => {
    const g = new THREE.BoxGeometry(Math.max(0.02, p.w), Math.max(0.02, p.h), Math.max(0.02, p.d))
    if (p.ry !== undefined) g.rotateY(p.ry)
    g.translate(p.x, p.y, p.z)
    return g.toNonIndexed()
  })
  const merged = mergeGeometries(geos, false)
  for (const g of geos) g.dispose()
  return merged ?? new THREE.BufferGeometry()
}

/** Thin additive paving lines: rings, paths. */
export function pavingMaterial(palette: AtlasPalette, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: lin(palette.ink).multiplyScalar(0.28),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  })
}

/** Tiny warm lamp points. */
export function lampMaterial(palette: AtlasPalette, scale = 1.6): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: lin(palette.amber).multiplyScalar(scale),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
}

export interface PropSpot {
  x: number
  z: number
  hw: number
  hd: number
}

/* Tower plaza: fine engraved rings, benches and planter strips at tiny
 * scale, lamps. Rings are pavement — they pass under feet like inlay. */
export function towerPlaza(
  district: THREE.Group,
  layout: DistrictLayout,
  palette: AtlasPalette,
  owned: THREE.Material[]
): PropSpot[] {
  const base = PLINTH_TOP + 0.02
  const ringMat = pavingMaterial(palette, 0.5)
  owned.push(ringMat)
  const maxR = Math.min(9.2, Math.min(layout.halfW, layout.halfD) * 0.55)
  for (const r of [maxR * 0.35, maxR * 0.67, maxR]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.09, r, 96), ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = base
    district.add(ring)
  }
  const scenery = makeSceneryMaterial(palette)
  owned.push(scenery)
  const avoid = footprintsOf(layout)
  const spots = scatterOnPlinth(layout, hashId(layout.slug) * 7.3 + 0.2, 11, avoid, 2.0)
  const benches = spots.slice(0, 8).map((s, i) => ({
    w: 1.4,
    h: 0.28,
    d: 0.4,
    x: s.x,
    y: base + 0.3,
    z: s.z,
    ry: i * 1.1
  }))
  const planters = spots.slice(8, 11).map((s) => ({ w: 1.8, h: 0.5, d: 0.5, x: s.x, y: base + 0.25, z: s.z }))
  const benchGeo = mergeBoxes([...benches, ...planters])
  district.add(new THREE.Mesh(benchGeo, scenery))
  const benchEdge = outlined(benchGeo, palette, 0.14)
  district.add(benchEdge)
  owned.push(benchEdge.material as THREE.Material)
  if (spots.length > 0) {
    const lampMat = lampMaterial(palette, 1.4)
    owned.push(lampMat)
    const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 8, 6), lampMat, spots.length)
    const m = new THREE.Matrix4()
    spots.forEach((s, i) => {
      m.makeTranslation(s.x, base + 1.1, s.z)
      lamps.setMatrixAt(i, m)
    })
    district.add(lamps)
  }
  return [
    ...benches.map((b) => ({ x: b.x, z: b.z, hw: 1.0, hd: 0.7 })),
    ...planters.map((p) => ({ x: p.x, z: p.z, hw: 1.0, hd: 0.4 }))
  ]
}

/** Faint edge highlight so dark scenery reads at close range. */
export function outlined(geo: THREE.BufferGeometry, palette: AtlasPalette, opacity = 0.16): THREE.LineSegments {
  const mat = new THREE.LineBasicMaterial({
    color: lin(palette.ink).multiplyScalar(0.5),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
  return new THREE.LineSegments(new THREE.EdgesGeometry(geo, 32), mat)
}

/* Factory yard on the far side from the default camera (camera sits +z/-x,
 * so the yard works at -z and +x): lattice gantry crane from thin members,
 * low tanks beside the hall (never inside a footprint, never past the rim),
 * ground-level pipe racks clear of the hall. */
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
  return tankSpots.map((t) => ({ x: t.x, z: t.z, hw: 1.4, hd: 1.4 }))
}
