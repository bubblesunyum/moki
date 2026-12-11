import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { PLINTH_TOP, hashId, type DistrictLayout } from '../layout'
import type { AtlasPalette } from '../palette'
import { lin, makeSceneryMaterial } from './facade'
import { rng } from './massing'

/* The neighbourhood: small dark unlit scenery cottages with gabled roofs
 * lining curved lanes around a small square, in between the real parts.
 * The parts stay the larger, status-lit houses. Fine ridge highlights, one
 * or two tiny warm windows each at very low strength. */

export interface CottageSpot {
  x: number
  z: number
  ry: number
}

/** Window x-offsets across a cottage front, symmetric about the centre and
 * always inside the wall: spread over the middle half, so no pane hangs
 * past a corner. Exported for the placement tests. */
export function cottageWindowXs(bw: number, count: number): number[] {
  if (count <= 1) return [0]
  return Array.from({ length: count }, (_, k) => -bw / 4 + ((k * bw) / 2 / (count - 1)))
}

/** Lane arcs as engraved 1px lines, fitted to the plinth box. */
export function laneLines(hx: number, hz: number): THREE.BufferGeometry {
  const pts: number[] = []
  for (const [fx, fz] of [[0.52, 0.52], [0.72, 0.72]] as Array<[number, number]>) {
    const steps = 64
    for (let i = 0; i < steps; i += 1) {
      const a0 = (-110 + (i / steps) * 300) * (Math.PI / 180)
      const a1 = (-110 + ((i + 1) / steps) * 300) * (Math.PI / 180)
      pts.push(
        Math.cos(a0) * hx * fx, 0.04, Math.sin(a0) * hz * fz,
        Math.cos(a1) * hx * fx, 0.04, Math.sin(a1) * hz * fz
      )
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
  return geo
}

export function cottageSpots(
  hx: number,
  hz: number,
  seed: number,
  avoid: Array<{ x: number; z: number; hw: number; hd: number }>
): CottageSpot[] {
  const rand = rng(seed)
  const spots: CottageSpot[] = []
  for (const [fx, fz] of [[0.52, 0.52], [0.72, 0.72]] as Array<[number, number]>) {
    const ra = Math.min(hx * fx, hz * fz)
    const circumference = 300 * (Math.PI / 180) * ra
    const count = Math.floor(circumference / 4.6)
    for (let i = 0; i < count && spots.length < 8; i += 1) {
      const a = (-110 + (i / Math.max(1, count)) * 300 + (rand() - 0.5) * 4) * (Math.PI / 180)
      const side = i % 2 === 0 ? 1 : -1
      const x = Math.cos(a) * (hx * fx + side * 2.3)
      const z = Math.sin(a) * (hz * fz + side * 2.3)
      if (Math.abs(x) > hx - 1.2 || Math.abs(z) > hz - 1.2) continue
      const clearParts = avoid.every((f) => Math.abs(x - f.x) > f.hw + 2.2 || Math.abs(z - f.z) > f.hd + 2.2)
      const clearCottages = spots.every((s) => Math.hypot(x - s.x, z - s.z) > 4.0)
      if (!clearParts || !clearCottages) continue
      spots.push({ x, z, ry: -a + Math.PI / 2 + (side > 0 ? Math.PI : 0) })
    }
  }
  return spots
}

/** Conservative plan footprint of one cottage spot: covers the largest
 * body plus roof overhang at any rotation, so trees keep clear. */
export const COTTAGE_HALF = 1.9

export function cottageFootprints(spots: CottageSpot[]): Array<{ x: number; z: number; hw: number; hd: number }> {
  return spots.map((s) => ({ x: s.x, z: s.z, hw: COTTAGE_HALF, hd: COTTAGE_HALF }))
}

export function addCottages(
  district: THREE.Group,
  layout: DistrictLayout,
  palette: AtlasPalette,
  owned: THREE.Material[],
  precomputed?: CottageSpot[]
): CottageSpot[] {
  const base = PLINTH_TOP
  const feet = layout.buildings.map((b) => ({
    x: b.x - layout.center.x,
    z: b.z - layout.center.z,
    hw: b.w / 2,
    hd: b.d / 2
  }))
  const spots = precomputed ?? cottageSpots(layout.halfW - 1, layout.halfD - 1, hashId(layout.slug) * 5.3 + 0.4, feet)
  const rand = rng(hashId(layout.slug) * 11.1 + 0.9)
  // A fifth smaller and a third darker than before: the parts stay the
  // larger, status-lit houses; the neighbourhood stays scenery. Roofs go
  // planted leaf with a sun-lit ridge and eave boards, never status mint.
  const wallMat = makeSceneryMaterial(palette, 0.072)
  owned.push(wallMat)
  const roofMat = new THREE.MeshStandardMaterial({
    color: lin(palette.leaf).multiplyScalar(0.3),
    roughness: 0.95,
    metalness: 0
  })
  owned.push(roofMat)
  const trimMat = new THREE.MeshStandardMaterial({
    color: lin(palette.sun).multiplyScalar(0.4),
    roughness: 0.9,
    metalness: 0,
    emissive: lin(palette.sun).multiplyScalar(0.25),
    emissiveIntensity: 1
  })
  owned.push(trimMat)
  const bodies: THREE.BufferGeometry[] = []
  const roofs: THREE.BufferGeometry[] = []
  const trims: THREE.BufferGeometry[] = []
  const ridgePts: number[] = []
  const wins: THREE.BufferGeometry[] = []
  const m = new THREE.Matrix4()
  const place = (geo: THREE.BufferGeometry, x: number, y: number, z: number, ry: number): void => {
    m.makeRotationY(ry)
    m.setPosition(x, y, z)
    geo.applyMatrix4(m)
  }
  for (const s of spots) {
    const bw = (2.6 + rand() * 0.8) * 0.8
    const bh = (1.6 + rand() * 0.4) * 0.8
    const bd = (2.2 + rand() * 0.6) * 0.8
    const rise = (0.8 + rand() * 0.3) * 0.8
    const body = new THREE.BoxGeometry(bw, bh, bd).toNonIndexed()
    body.translate(0, bh / 2, 0)
    place(body, s.x, base, s.z, s.ry)
    bodies.push(body)
    // Gable ends: close the wall up to the ridge at both ends.
    for (const end of [1, -1]) {
      const gable = new THREE.BufferGeometry()
      const x = (end * bw) / 2
      gable.setAttribute(
        'position',
        new THREE.BufferAttribute(
          new Float32Array([x, bh, (end * bd) / 2, x, bh, (-end * bd) / 2, x, bh + rise, 0]),
          3
        )
      )
      gable.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2))
      gable.computeVertexNormals()
      place(gable, s.x, base, s.z, s.ry)
      bodies.push(gable)
    }
    // Pitched roof: two slabs meeting at the ridge (ridge along x).
    const slopeLen = Math.hypot(bd / 2, rise)
    const ang = Math.atan2(rise, bd / 2)
    for (const side of [1, -1]) {
      const slab = new THREE.BoxGeometry(bw + 0.24, 0.09, slopeLen + 0.12).toNonIndexed()
      slab.rotateX(side * ang)
      slab.translate(0, bh + rise / 2, (side * bd) / 4)
      place(slab, s.x, base, s.z, s.ry)
      roofs.push(slab)
    }
    const r0 = new THREE.Vector3(-bw / 2 - 0.08, bh + rise + 0.05, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.ry)
    const r1 = new THREE.Vector3(bw / 2 + 0.08, bh + rise + 0.05, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.ry)
    ridgePts.push(s.x + r0.x, base + r0.y, s.z + r0.z, s.x + r1.x, base + r1.y, s.z + r1.z)
    // Sun-lit eave boards under both eaves.
    for (const side of [1, -1]) {
      const eave = new THREE.BoxGeometry(bw + 0.26, 0.08, 0.12).toNonIndexed()
      eave.translate(0, bh - 0.02, side * (bd / 2 - 0.02))
      place(eave, s.x, base, s.z, s.ry)
      trims.push(eave)
    }
    // One or two tiny warm windows, far quieter than a part.
    const count = rand() < 0.35 ? 1 : 2
    for (const wx of cottageWindowXs(bw, count)) {
      const pane = new THREE.PlaneGeometry(0.32, 0.42).toNonIndexed()
      pane.translate(wx, 0.95, bd / 2 + 0.02)
      place(pane, s.x, base, s.z, s.ry)
      wins.push(pane)
    }
  }
  const mergeAll = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
    if (geos.length === 0) return null
    const merged = mergeGeometries(geos, false)
    for (const g of geos) g.dispose()
    return merged
  }
  const bodyGeo = mergeAll(bodies)
  if (bodyGeo !== null) {
    const mesh = new THREE.Mesh(bodyGeo, wallMat)
    mesh.castShadow = true
    district.add(mesh)
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(bodyGeo, 30),
      new THREE.LineBasicMaterial({
        color: lin(palette.ink).multiplyScalar(0.5),
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
    owned.push(edge.material as THREE.Material)
    district.add(edge)
  }
  const roofGeo = mergeAll(roofs)
  if (roofGeo !== null) {
    const mesh = new THREE.Mesh(roofGeo, roofMat)
    mesh.castShadow = true
    district.add(mesh)
  }
  const trimGeo = mergeAll(trims)
  if (trimGeo !== null) {
    const mesh = new THREE.Mesh(trimGeo, trimMat)
    district.add(mesh)
  }
  if (ridgePts.length > 0) {
    const ridgeGeo = new THREE.BufferGeometry()
    ridgeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ridgePts), 3))
    const ridgeMat = new THREE.LineBasicMaterial({
      color: lin(palette.sun).multiplyScalar(0.5),
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
    owned.push(ridgeMat)
    district.add(new THREE.LineSegments(ridgeGeo, ridgeMat))
  }
  const winGeo = mergeAll(wins)
  if (winGeo !== null) {
    const winMat = new THREE.MeshBasicMaterial({
      color: lin(palette.amber).multiplyScalar(0.35),
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
    owned.push(winMat)
    district.add(new THREE.Mesh(winGeo, winMat))
  }
  return spots
}
