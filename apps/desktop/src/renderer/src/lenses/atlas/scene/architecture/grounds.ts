import * as THREE from 'three'
import { PLINTH_TOP, hashId, type DistrictLayout } from '../layout'
import type { AtlasPalette } from '../palette'
import { lin, makeSceneryMaterial, sceneryDark } from './facade'
import { rng } from './massing'
import { addCottages, cottageFootprints, cottageSpots, laneLines, type CottageSpot } from './cottages'
import { addSeedDome, domeSpot, orchardRows } from './grove'
import { footprintsOf, lampMaterial, mergeBoxes, outlined, pavingMaterial, scatterOnPlinth } from './props'

/* The houses green and the compound wall: soft landscape and boundary
 * scenery. The green holds a small square, engraved lane arcs, dense dark
 * tree clusters and lanterns; cottages line the lanes between the parts. */

/* Houses green: small square, engraved lanes, dense dark tree clusters,
 * tiny warm lanterns. No mint lollipops, no planks. */
export function housesGreen(
  district: THREE.Group,
  layout: DistrictLayout,
  palette: AtlasPalette,
  owned: THREE.Material[]
): { cottages: CottageSpot[]; trees: Array<{ x: number; z: number }> } {
  const base = PLINTH_TOP
  const greenMat = new THREE.MeshStandardMaterial({
    color: lin(palette.ink).multiplyScalar(0.05),
    roughness: 1,
    metalness: 0
  })
  owned.push(greenMat)
  const green = new THREE.Mesh(new THREE.CircleGeometry(3.2, 48), greenMat)
  green.rotation.x = -Math.PI / 2
  green.position.y = base + 0.02
  green.receiveShadow = true
  district.add(green)
  // The small square: a green disc with fine paving rings and a low
  // fountain, at plinth darkness.
  const squareMat = new THREE.MeshStandardMaterial({
    color: lin(palette.ink).multiplyScalar(0.045),
    roughness: 1,
    metalness: 0
  })
  owned.push(squareMat)
  const square = new THREE.Mesh(new THREE.CircleGeometry(2.6, 40), squareMat)
  square.rotation.x = -Math.PI / 2
  square.position.y = base + 0.035
  square.receiveShadow = true
  district.add(square)
  const fountainMat = makeSceneryMaterial(palette, 0.12)
  owned.push(fountainMat)
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.78, 0.32, 20), fountainMat)
  basin.position.y = base + 0.16
  basin.castShadow = true
  district.add(basin)
  const waterMat = new THREE.MeshBasicMaterial({
    color: lin(palette.ink).multiplyScalar(0.3),
    transparent: true,
    opacity: 0.5,
    depthWrite: false
  })
  owned.push(waterMat)
  const water = new THREE.Mesh(new THREE.CircleGeometry(0.6, 20), waterMat)
  water.rotation.x = -Math.PI / 2
  water.position.y = base + 0.3
  district.add(water)
  const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.8, 8), fountainMat)
  jet.position.y = base + 0.6
  district.add(jet)
  // Fine paving rings inside the square, clearly separated from each
  // other and its edge — never doubling the green's rim.
  const ringMat = pavingMaterial(palette, 0.4)
  owned.push(ringMat)
  for (const r of [1.6, 2.3]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.07, r, 64), ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = base + 0.03
    district.add(ring)
  }
  // Lanes: engraved arcs, not planks.
  const laneMat = new THREE.LineBasicMaterial({
    color: lin(palette.ink).multiplyScalar(0.5),
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
  owned.push(laneMat)
  const lanes = new THREE.LineSegments(laneLines(layout.halfW - 1, layout.halfD - 1), laneMat)
  lanes.position.y = base
  district.add(lanes)
  // Trees: dense dark clusters that keep clear of parts, the fountain,
  // every cottage and each other — cottages are placed first (same seed,
  // same spots) so the trees can avoid them. All stay on the plinth.
  const seed = hashId(layout.slug)
  const feet = footprintsOf(layout)
  const fountain = { x: 0, z: 0, hw: 3.6, hd: 3.6 }
  const cottagePlanned = cottageSpots(layout.halfW - 1, layout.halfD - 1, seed * 5.3 + 0.4, feet)
  const treeAvoid = [...feet, fountain, ...cottageFootprints(cottagePlanned)]
  const dome = domeSpot(layout, seed, treeAvoid)
  const domeRect = dome === null ? [] : [{ x: dome.x, z: dome.z, hw: 1.6, hd: 1.6 }]
  const treeSpots = scatterOnPlinth(
    layout,
    seed * 3.1 + 0.7,
    14 + Math.floor(seed * 10),
    [...treeAvoid, ...domeRect],
    1.2,
    1.5
  )
  // Orchard rows in the free wedges, held to the same clearances.
  const orchard = orchardRows(
    layout,
    [...treeAvoid, ...domeRect],
    [...treeSpots, ...cottagePlanned.map((c) => ({ x: c.x, z: c.z }))]
  )
  const allTrees = [...treeSpots, ...orchard]
  const rand = rng(seed * 9.4 + 0.3)
  const blobGeo = new THREE.IcosahedronGeometry(0.5, 1)
  // White base so per-instance colours land exactly; the hue lives in them.
  const foliageMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 1, 1), roughness: 1, metalness: 0 })
  owned.push(foliageMat)
  const perTree = [...treeSpots.map(() => 4 + Math.floor(rand() * 3)), ...orchard.map(() => 5)]
  const totalBlobs = perTree.reduce((a, b) => a + b, 0)
  const blobs = new THREE.InstancedMesh(blobGeo, foliageMat, Math.max(1, totalBlobs))
  const trunkGeo = new THREE.CylinderGeometry(0.05, 0.08, 0.6, 6)
  const trunkMat = new THREE.MeshStandardMaterial({ color: sceneryDark(palette), roughness: 1, metalness: 0 })
  owned.push(trunkMat)
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, allTrees.length))
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const s = new THREE.Vector3()
  const v = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0)
  const cDark = lin(palette.ink).multiplyScalar(0.07)
  const cTop = cDark.clone().lerp(lin(palette.mint).multiplyScalar(0.1), 0.4)
  // Orchard rows read grafted, not wild: leaf-dark with a sun-warmed crown.
  const oDark = lin(palette.leaf).multiplyScalar(0.12)
  const oTop = oDark.clone().lerp(lin(palette.sun).multiplyScalar(0.14), 0.45)
  const c = new THREE.Color()
  let bi = 0
  allTrees.forEach((spot, ti) => {
    const grafted = ti >= treeSpots.length
    const treeH = grafted ? 0.75 : 0.6 + rand() * 0.4
    m.makeTranslation(spot.x, base + 0.3, spot.z)
    trunks.setMatrixAt(ti, m)
    for (let k = 0; k < perTree[ti]; k += 1) {
      const topness = k / Math.max(1, perTree[ti] - 1)
      const spread = grafted ? 0.55 : 0.3 * treeH
      v.set(
        spot.x + (rand() - 0.5) * spread,
        base + treeH * (0.45 + rand() * 0.5),
        spot.z + (rand() - 0.5) * spread
      )
      q.setFromAxisAngle(up, rand() * Math.PI * 2)
      const sc = grafted ? 0.42 + rand() * 0.25 : (0.32 + rand() * 0.3) * (1 + topness * 0.15)
      s.set(sc, sc * (0.85 + rand() * 0.3), sc)
      m.compose(v, q, s)
      blobs.setMatrixAt(bi, m)
      if (grafted) c.copy(oDark).lerp(oTop, topness * 0.7 + rand() * 0.3)
      else c.copy(cDark).lerp(cTop, topness * 0.8 + rand() * 0.2)
      blobs.setColorAt(bi, c)
      bi += 1
    }
  })
  blobs.count = bi
  trunks.count = allTrees.length
  if (blobs.instanceColor !== null) blobs.instanceColor.needsUpdate = true
  blobs.castShadow = true
  district.add(blobs)
  district.add(trunks)
  // The seed-house dome on its plinth ring, door to the lanes.
  if (dome !== null) addSeedDome(district, dome, palette, owned)
  // The neighbourhood between the parts, on the same spots the trees
  // already avoided.
  const cottages = addCottages(district, layout, palette, owned, cottagePlanned)
  // Tiny warm lanterns along the lanes.
  const lampMat = lampMaterial(palette, 1.5)
  owned.push(lampMat)
  const lanterns = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 8, 6), lampMat, 8)
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + 0.2
    m.makeTranslation(
      Math.cos(a) * (layout.halfW - 1) * 0.52,
      base + 0.7,
      Math.sin(a) * (layout.halfD - 1) * 0.52
    )
    lanterns.setMatrixAt(i, m)
  }
  district.add(lanterns)
  return { cottages, trees: allTrees }
}

/* Low perimeter wall inside the plinth with a gate, following the plinth
 * outline (the compound plinth is an octagon). One merged mesh with a
 * faint edge so the shape reads up close. */
export interface WallSegment {
  ax: number
  az: number
  bx: number
  bz: number
}

export function compoundWall(
  district: THREE.Group,
  layout: DistrictLayout,
  palette: AtlasPalette,
  owned: THREE.Material[]
): WallSegment[] {
  const base = PLINTH_TOP
  // The plinth outline, inset about 1 unit in each half extent.
  const hx = Math.max(2, layout.halfW - 1)
  const hz = Math.max(2, layout.halfD - 1)
  const verts: Array<{ x: number; z: number }> = []
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8
    verts.push({ x: Math.cos(a) * hx, z: Math.sin(a) * hz })
  }
  let gateEdge = 0
  let gateZ = -Infinity
  for (let i = 0; i < 8; i += 1) {
    const mid = (verts[i].z + verts[(i + 1) % 8].z) / 2
    if (mid > gateZ) {
      gateZ = mid
      gateEdge = i
    }
  }
  // Low, so it never hides the parts.
  const wallH = 0.6
  const scenery = makeSceneryMaterial(palette)
  owned.push(scenery)
  const segments: WallSegment[] = []
  const boxes: Array<{ w: number; h: number; d: number; x: number; y: number; z: number; ry?: number }> = []
  const lampSpots: Array<{ x: number; z: number }> = []
  for (let i = 0; i < 8; i += 1) {
    const a = verts[i]
    const b = verts[(i + 1) % 8]
    const mx = (a.x + b.x) / 2
    const mz = (a.z + b.z) / 2
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    // Box length runs along local X: yaw so X lands on the segment.
    const yaw = Math.atan2(-(b.z - a.z), b.x - a.x)
    if (i === gateEdge) {
      // Gate: two half walls, posts, lamps.
      const half = (len - 1.6) / 2
      const dxn = (b.x - a.x) / len
      const dzn = (b.z - a.z) / len
      for (const side of [-1, 1]) {
        const hx = mx + dxn * side * (0.8 + half / 2)
        const hz = mz + dzn * side * (0.8 + half / 2)
        boxes.push({
          w: half, h: wallH, d: 0.35,
          x: hx, y: base + wallH / 2, z: hz,
          ry: yaw
        })
        segments.push({ ax: hx - dxn * half / 2, az: hz - dzn * half / 2, bx: hx + dxn * half / 2, bz: hz + dzn * half / 2 })
        lampSpots.push({ x: mx + dxn * side * 0.8, z: mz + dzn * side * 0.8 })
      }
      continue
    }
    segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z })
    boxes.push({ w: len, h: wallH, d: 0.35, x: mx, y: base + wallH / 2, z: mz, ry: yaw })
  }
  const wallGeo = mergeBoxes(boxes)
  const wallMesh = new THREE.Mesh(wallGeo, scenery)
  wallMesh.castShadow = true
  district.add(wallMesh)
  const wallEdge = outlined(wallGeo, palette, 0.14)
  district.add(wallEdge)
  owned.push(wallEdge.material as THREE.Material)
  const lampMat = lampMaterial(palette, 0.4)
  owned.push(lampMat)
  for (const s of lampSpots) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.0, 0.22), scenery)
    post.position.set(s.x, base + 0.5, s.z)
    district.add(post)
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), lampMat)
    lamp.position.set(s.x, base + 1.1, s.z)
    district.add(lamp)
  }
  return segments
}
