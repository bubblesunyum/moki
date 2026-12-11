import * as THREE from 'three'
import type { AtlasPalette } from './palette'
import type { DistrictLayout } from './layout'
import type { RoadSample } from './roads'

/* Solarpunk landscape: allotment rows lain along the nearest lane, low
 * and flat with painted soil furrows, density fading with distance from
 * districts and roads. Canopy gathers in groves along lanes and water;
 * ponds and canal chains carry a pale shoreline and a sky sheen. Every
 * placement clears plinths and road verges with the margins the tests
 * assert; one InstancedMesh per kind keeps the draws few. */

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return s - Math.floor(s)
}

function distToSamples(x: number, z: number, samples: RoadSample[]): number {
  let best = 1e9
  for (const road of samples) {
    for (const p of road.points) {
      const d = Math.hypot(x - p.x, z - p.z) - road.halfWidth
      if (d < best) best = d
    }
  }
  return best
}

/** Nearest lane segment: its tangent for row alignment, its distance
 * for the density fade. */
function nearestLane(x: number, z: number, samples: RoadSample[]): { angle: number; dist: number } {
  let best = 1e9
  let angle = 0
  for (const road of samples) {
    const pts = road.points
    for (let i = 0; i + 1 < pts.length; i += 1) {
      const ax = pts[i].x
      const az = pts[i].z
      const dx = pts[i + 1].x - ax
      const dz = pts[i + 1].z - az
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t))
      if (d < best) {
        best = d
        angle = Math.atan2(dz, dx)
      }
    }
  }
  return { angle, dist: best }
}

/** Furrow stripes painted once, shared by every bed: white furrowed by
 * grey, tinted by the leaf material — the hue stays 100% palette. */
function furrowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 48
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    ctx.fillStyle = 'rgba(255,255,255,1)'
    ctx.fillRect(0, 0, 128, 48)
    ctx.fillStyle = 'rgba(70,70,70,0.55)'
    for (let i = 0; i < 5; i += 1) ctx.fillRect(0, 4 + i * 9, 128, 3)
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.anisotropy = 4
  return tex
}

export function buildFabric(
  parent: THREE.Group,
  palette: AtlasPalette,
  layouts: DistrictLayout[],
  roads: RoadSample[]
): THREE.Group {
  const group = new THREE.Group()
  parent.add(group)
  // Every light placement mirrors the test margins: outside radius + 1
  // and outside the road verge, measured with its own half-diagonal.
  const clearAt = (x: number, z: number, halfDiag: number): boolean => {
    if (Math.hypot(x, z) > 102) return false
    for (const l of layouts) {
      if (Math.hypot(x - l.center.x, z - l.center.z) < l.radius + 1 + halfDiag) return false
    }
    if (distToSamples(x, z, roads) < halfDiag + 2.5) return false
    return true
  }
  const districtEdge = (x: number, z: number): number => {
    let best = 1e9
    for (const l of layouts) best = Math.min(best, Math.hypot(x - l.center.x, z - l.center.z) - l.radius)
    return best
  }
  // The key band lives bottom-left of the stage: keep that table corner
  // dark so the key text stays readable from any camera.
  const quietAt = (x: number, z: number): number => {
    const qx = Math.min(1, Math.max(0, (-35 - x) / 8))
    const qz = Math.min(1, Math.max(0, (z - 30) / 8))
    return Math.min(qx, qz)
  }
  // Full beds within 10 units of life, thinning to half far away.
  const fadeAt = (x: number, z: number): number => {
    const prox = Math.min(districtEdge(x, z), distToSamples(x, z, roads))
    return Math.min(1, Math.max(0.5, 1.2 - Math.max(0, prox - 10) / 12))
  }

  const bedGeo = new THREE.PlaneGeometry(2.4, 0.7)
  bedGeo.rotateX(-Math.PI / 2)
  const bedMat = new THREE.MeshStandardMaterial({ color: palette.leaf.clone(), roughness: 1, metalness: 0, map: furrowTexture() })
  const tuftGeo = new THREE.ConeGeometry(0.6, 0.5, 7)
  const tuftMat = new THREE.MeshStandardMaterial({ color: palette.ground.clone().lerp(palette.leaf, 0.3), roughness: 1, metalness: 0, flatShading: true })
  const canopyGeo = new THREE.IcosahedronGeometry(1, 1)
  const canopyMat = new THREE.MeshStandardMaterial({ color: palette.leaf.clone().lerp(palette.ground, 0.15), roughness: 0.9, metalness: 0, emissive: palette.leaf.clone().multiplyScalar(0.1), flatShading: true })
  const trunkGeo = new THREE.CylinderGeometry(0.07, 0.1, 1, 6)
  const trunkMat = new THREE.MeshStandardMaterial({ color: palette.ground.clone().multiplyScalar(1.6), roughness: 1, metalness: 0 })
  // Irregular water: one jittered disc, a pale shore beneath, sheen above.
  const pondGeo = new THREE.CircleGeometry(1, 18)
  {
    const pos = pondGeo.getAttribute('position') as THREE.BufferAttribute
    for (let i = 1; i < pos.count; i += 1) {
      const w = 0.78 + hash2(i * 3.1, i * 7.7) * 0.45
      pos.setX(i, pos.getX(i) * w)
      pos.setY(i, pos.getY(i) * w)
    }
    pondGeo.rotateX(-Math.PI / 2)
  }
  const waterMat = new THREE.MeshStandardMaterial({ color: palette.water.clone().lerp(palette.ground, 0.65), roughness: 0.28, metalness: 0.55, emissive: palette.water.clone().multiplyScalar(0.22) })
  const shoreMat = new THREE.MeshStandardMaterial({ color: palette.water.clone().lerp(palette.ink, 0.45), roughness: 0.6, metalness: 0 })
  const sheenMat = new THREE.MeshStandardMaterial({ color: palette.ink.clone().multiplyScalar(0.6), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false })
  const sheenGeo = new THREE.PlaneGeometry(1, 0.55)
  sheenGeo.rotateX(-Math.PI / 2)

  interface Spot { x: number; z: number; rot: number; s: number }
  const beds: Spot[] = []
  const tufts: Spot[] = []
  const canopy: Spot[] = []
  const trunks: Spot[] = []
  const waters: Spot[] = []
  const shores: Spot[] = []
  const sheens: Spot[] = []
  const waterSpots: Array<{ x: number; z: number; r: number }> = []
  const occupied = new Set<string>()
  const claim = (x: number, z: number): boolean => {
    const key = `${Math.round(x * 2)},${Math.round(z * 2)}`
    if (occupied.has(key)) return false
    occupied.add(key)
    return true
  }
  const waterClear = (x: number, z: number, margin: number): boolean => {
    for (const w of waterSpots) {
      if (Math.hypot(x - w.x, z - w.z) < w.r + margin) return false
    }
    return true
  }
  const waterAt = (x: number, z: number, r: number): void => {
    if (quietAt(x, z) > 0.4 || !clearAt(x, z, r) || !claim(x, z)) return
    waterSpots.push({ x, z, r })
    const rot = hash2(x, z) * Math.PI
    waters.push({ x, z, rot, s: r })
    shores.push({ x, z, rot, s: r * 1.18 })
    sheens.push({ x: x + r * 0.2, z, rot: hash2(z, x) * Math.PI, s: r })
  }

  // Allotment rows on a coarse pitch, lain along the nearest lane.
  const BLOCK = 11
  const fillBlock = (bx: number, bz: number): void => {
    if (hash2(bx * 0.7, bz * 0.7) < 0.12) return
    if (!claim(bx, bz)) return
    const lane = nearestLane(bx, bz, roads)
    const dir = { x: Math.cos(lane.angle), z: Math.sin(lane.angle) }
    const fade = fadeAt(bx, bz)
    // Four rows of three beds lain along the lane; outer rows thin out.
    const rows: Array<[number, number, number]> = [[-2.9, -4.2, 0.45], [0, -4.2, 0.5], [2.9, -4.2, 0.45], [-2.9, -1.4, 0.55], [0, -1.4, 0.65], [2.9, -1.4, 0.55], [-2.9, 1.4, 0.55], [0, 1.4, 0.65], [2.9, 1.4, 0.55], [-2.9, 4.2, 0.45], [0, 4.2, 0.5], [2.9, 4.2, 0.45]]
    for (const [step, across, need] of rows) {
      const px = bx + dir.x * step - dir.z * across
      const pz = bz + dir.z * step + dir.x * across
      const s = hash2(px * 1.9, pz * 1.9)
      if (s > fade * need + (1 - need) * 0.3 || quietAt(px, pz) > 0.4 || !clearAt(px, pz, 1.3) || !waterClear(px, pz, 1.3) || !claim(px, pz)) continue
      beds.push({ x: px, z: pz, rot: -lane.angle + (s - 0.5) * 0.2, s: 1 })
    }
    for (let k = 0; k < 4; k += 1) {
      const px = bx + (hash2(bx * 3.3 + k, bz * 7.1) - 0.5) * 8
      const pz = bz + (hash2(bx * 9.7, bz * 2.9 + k) - 0.5) * 8
      const ts = 0.8 + hash2(pz, px) * 0.4
      // Clearance is measured on the instance scale diagonal: bound it.
      if (hash2(px * 5.1, pz * 5.1) > fade + 0.25 || !clearAt(px, pz, 0.72 * ts) || !waterClear(px, pz, 1.0) || !claim(px, pz)) continue
      tufts.push({ x: px, z: pz, rot: hash2(px, pz) * Math.PI, s: ts })
    }
  }

  // Water first, so beds and tufts keep clear of every shore.
  // Canals meander between the blocks; a few still ponds settle apart.
  for (let c = 0; c < 14; c += 1) {
    const road = roads[Math.floor(hash2(c * 3.7, c * 9.1) * roads.length)]
    if (road === undefined) continue
    const start = road.points[Math.floor(hash2(c * 7.3, c * 1.9) * road.points.length)]
    let hx = start.x + (hash2(c, 1) - 0.5) * 9
    let hz = start.z + (hash2(c, 2) - 0.5) * 9
    let heading = hash2(c, 3) * Math.PI * 2
    const steps = 4 + Math.floor(hash2(c, 4) * 3)
    for (let k = 0; k < steps; k += 1) {
      heading += (hash2(c * 9 + k, k) - 0.5) * 0.8
      hx += Math.cos(heading) * 2.2
      hz += Math.sin(heading) * 2.2
      waterAt(hx, hz, 0.7 + hash2(hx * 2.2, hz * 2.2) * 0.3)
    }
  }
  for (let gx = -6; gx <= 6; gx += 2) {
    for (let gz = -8; gz <= 8; gz += 2) {
      if (hash2(gx * 4.9, gz * 4.9) > 0.1) continue
      waterAt(gx * 13 + 4, gz * 11 - 3, 1.4 + hash2(gx, gz) * 0.8)
    }
  }

  for (let gx = -11; gx <= 5; gx += 1) {
    for (let gz = -14; gz <= 14; gz += 1) {
      const r = Math.hypot(gx * BLOCK, gz * BLOCK)
      if (r > 70 && hash2(gx * 1.7, gz * 1.7) < (r - 70) / 40 * 0.5) continue
      fillBlock(gx * BLOCK, gz * BLOCK)
    }
  }
  const turn = (20 * Math.PI) / 180
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  for (let gx = 0; gx <= 9; gx += 1) {
    for (let gz = -14; gz <= 14; gz += 1) {
      const x = 33 + gx * BLOCK * cos - gz * BLOCK * sin
      const z = gx * BLOCK * sin + gz * BLOCK * cos
      const r = Math.hypot(x, z)
      if (r > 70 && hash2(gx * 2.3, gz * 1.3) < (r - 70) / 40 * 0.5) continue
      fillBlock(x, z)
    }
  }

  // Groves gather along lanes and water, never scattered at random.
  const groveAt = (x: number, z: number, seed: number): void => {
    const trees = 2 + Math.floor(hash2(seed, seed * 1.7) * 3)
    for (let k = 0; k < trees; k += 1) {
      const a = hash2(seed + k * 3.3, seed * 2.1) * Math.PI * 2
      const d = hash2(seed * 1.3, seed + k * 7.7) * 2.2
      const px = x + Math.cos(a) * d
      const pz = z + Math.sin(a) * d
      const s = 0.5 + hash2(px * 3.7, pz * 3.7) * 0.4
      if (quietAt(px, pz) > 0.4 || !clearAt(px, pz, 1.0) || !waterClear(px, pz, 0.8) || !claim(px, pz)) continue
      canopy.push({ x: px, z: pz, rot: 0, s })
      trunks.push({ x: px, z: pz, rot: 0, s: 0.55 + s * 0.4 })
    }
  }
  for (const road of roads) {
    const pts = road.points
    for (let i = 4; i + 4 < pts.length; i += 5) {
      if (hash2(i * 1.3, pts.length) > 0.45) continue
      const p = pts[i]
      const q = pts[Math.min(pts.length - 1, i + 1)]
      const len = Math.hypot(q.x - p.x, q.z - p.z) || 1
      const side = (i % 2 === 0 ? 1 : -1) * (4.7 + hash2(i, p.x) * 1.8)
      groveAt(p.x + (-(q.z - p.z) / len) * side, p.z + ((q.x - p.x) / len) * side, i * 7.7 + p.x)
    }
  }

  // A few groves lean over the water.
  for (let i = 0; i < waters.length; i += 3) {
    if (hash2(i * 3.3, waters.length) > 0.4) continue
    const w = waters[i]
    groveAt(w.x + 3.2, w.z + 1.5, i * 13.7 + w.x)
  }

  const dummy = new THREE.Object3D()
  const scatter = (geo: THREE.BufferGeometry, mat: THREE.Material, spots: Spot[], place: (d: THREE.Object3D, s: Spot) => void): void => {
    if (spots.length === 0) return
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length)
    spots.forEach((spot, i) => {
      place(dummy, spot)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.castShadow = false
    mesh.receiveShadow = true
    group.add(mesh)
  }
  // Beds lie flat on the table; tufts rise as low faceted mounds.
  scatter(bedGeo, bedMat, beds, (d, s) => { d.position.set(s.x, 0.03, s.z); d.scale.set(1, 1, 1); d.rotation.set(0, s.rot, 0) })
  scatter(tuftGeo, tuftMat, tufts, (d, s) => { d.position.set(s.x, 0.2, s.z); d.scale.set(s.s, 1, s.s); d.rotation.set(0, s.rot, 0) })
  scatter(canopyGeo, canopyMat, canopy, (d, s) => { d.position.set(s.x, (0.55 + s.s * 0.4) + s.s * 0.55, s.z); d.scale.set(s.s, s.s * 0.8, s.s); d.rotation.set(0, s.s * 7, 0) })
  scatter(trunkGeo, trunkMat, trunks, (d, s) => { d.position.set(s.x, s.s / 2 - 0.02, s.z); d.scale.set(1, s.s, 1); d.rotation.set(0, 0, 0) })
  scatter(pondGeo, shoreMat, shores, (d, s) => { d.position.set(s.x, 0.025, s.z); d.scale.set(s.s, 1, s.s); d.rotation.set(0, s.rot, 0) })
  scatter(pondGeo, waterMat, waters, (d, s) => { d.position.set(s.x, 0.045, s.z); d.scale.set(s.s / 1.18, 1, s.s / 1.18); d.rotation.set(0, s.rot, 0) })
  scatter(sheenGeo, sheenMat, sheens, (d, s) => { d.position.set(s.x, 0.06, s.z); d.scale.set(s.s, 1, s.s); d.rotation.set(0, s.rot, 0) })
  return group
}
