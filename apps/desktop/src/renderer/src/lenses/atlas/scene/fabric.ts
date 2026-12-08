import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { AtlasPalette } from './palette'
import type { DistrictLayout } from './layout'
import type { RoadSample } from './roads'

/* City fabric: solid dark street blocks, not neon outlines. Each block
 * holds 4–9 small buildings sharing walls with varied heights, split by
 * thin dark streets — a satellite view of a city at night. Faces differ
 * by key light alone; 2% of buildings carry a dim window point or two.
 * Density falls toward the table edge and into nothing. */

function boxAt(w: number, h: number, d: number, x: number, z: number): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d)
  geo.translate(x, h / 2 - 0.5, z)
  return geo
}

/* Footprints tessellate the ±0.5 object-space box so per-instance scaling
 * stays uniform across all three meshes. */
function footprintGeometries(): THREE.BufferGeometry[] {
  const slab = new THREE.BoxGeometry(1, 1, 1)
  const ell = mergeGeometries([
    boxAt(1, 1, 0.45, 0, -0.275),
    boxAt(0.45, 1, 1, -0.275, 0)
  ])
  const court = mergeGeometries([
    boxAt(1, 1, 0.28, 0, -0.36),
    boxAt(1, 1, 0.28, 0, 0.36),
    boxAt(0.28, 1, 0.44, -0.36, 0),
    boxAt(0.28, 1, 0.44, 0.36, 0)
  ])
  return [slab, ell, court]
}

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

interface Placement {
  x: number
  z: number
  w: number
  h: number
  d: number
  rot: number
  lit: boolean
}

export function buildFabric(
  parent: THREE.Group,
  palette: AtlasPalette,
  layouts: DistrictLayout[],
  roads: RoadSample[]
): THREE.Group {
  const group = new THREE.Group()
  parent.add(group)
  const geos = footprintGeometries()
  const buckets: Placement[][] = [[], [], []]
  // Street blocks on a coarse pitch; buildings fill each block wall to
  // wall, streets run between blocks. A second grid turns ~20° far side.
  const BLOCK = 11
  const occupied = new Set<string>()

  const clearAt = (x: number, z: number, halfDiag: number): boolean => {
    if (Math.hypot(x, z) > 102) return false
    for (const l of layouts) {
      if (Math.hypot(x - l.center.x, z - l.center.z) < l.radius + 3) return false
    }
    if (distToSamples(x, z, roads) < halfDiag + 2.5) return false
    return true
  }

  const fillBlock = (bx: number, bz: number, rot: number): void => {
    // Block footprint ~8 units; 3×3 buildings sharing walls.
    const per = 3
    const cell = 8 / per
    for (let ix = 0; ix < per; ix += 1) {
      for (let iz = 0; iz < per; iz += 1) {
        const s = hash2(bx + ix * 3.7, bz + iz * 9.1)
        if (s < 0.08) continue
        const w = cell * (0.92 + (s * 5.3 % 1) * 0.08)
        const d = cell * (0.92 + (s * 8.9 % 1) * 0.08)
        const lx = (ix - (per - 1) / 2) * cell
        const lz = (iz - (per - 1) / 2) * cell
        const cos = Math.cos(rot)
        const sin = Math.sin(rot)
        const x = bx + lx * cos - lz * sin
        const z = bz + lx * sin + lz * cos
        if (!clearAt(x, z, Math.hypot(w, d) / 2)) continue
        const key = `${Math.round(x)},${Math.round(z)}`
        if (occupied.has(key)) continue
        occupied.add(key)
        buckets[Math.floor(s * 2.99) % 3].push({
          x,
          z,
          w,
          h: 0.4 + (s * 13.7 % 1) * 1.8,
          d,
          rot,
          lit: (s * 91.3 % 1) < 0.02
        })
      }
    }
  }

  for (let gx = -11; gx <= 5; gx += 1) {
    for (let gz = -14; gz <= 14; gz += 1) {
      const r = Math.hypot(gx * BLOCK, gz * BLOCK)
      if (r > 70 && hash2(gx * 1.7, gz * 1.7) < (r - 70) / 40 * 0.5) continue
      fillBlock(gx * BLOCK, gz * BLOCK, 0)
    }
  }
  const turn = (20 * Math.PI) / 180
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  for (let gx = 0; gx <= 9; gx += 1) {
    for (let gz = -14; gz <= 14; gz += 1) {
      const lx = gx * BLOCK
      const lz = gz * BLOCK
      const x = 33 + lx * cos - lz * sin
      const z = lx * sin + lz * cos
      const r = Math.hypot(x, z)
      if (r > 70 && hash2(gx * 2.3, gz * 1.3) < (r - 70) / 40 * 0.5) continue
      fillBlock(x, z, turn)
    }
  }

  const mat = new THREE.MeshStandardMaterial({
    color: palette.ground.clone().multiplyScalar(4.2),
    roughness: 0.9,
    metalness: 0.1,
    envMapIntensity: 0.1
  })
  const dummy = new THREE.Object3D()
  const lampSpots: THREE.Matrix4[] = []
  geos.forEach((geo, kind) => {
    const placements = buckets[kind]
    if (placements.length === 0) return
    const mesh = new THREE.InstancedMesh(geo, mat, placements.length)
    placements.forEach((p, i) => {
      dummy.position.set(p.x, 0, p.z)
      dummy.scale.set(p.w, p.h, p.d)
      dummy.rotation.set(0, p.rot, 0)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      if (p.lit) lampSpots.push(dummy.matrix.clone())
    })
    mesh.instanceMatrix.needsUpdate = true
    // No shadow casting: the blocks read through their lit faces, and
    // the table stays free of their long dark streaks.
    mesh.castShadow = false
    mesh.receiveShadow = true
    group.add(mesh)
  })

  // A few dim window points on lit buildings — ink at ~10%, never data.
  if (lampSpots.length > 0) {
    const lampMat = new THREE.MeshBasicMaterial({
      color: palette.ink.clone().multiplyScalar(0.35),
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
    const lampGeo = new THREE.PlaneGeometry(0.28, 0.2)
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, lampSpots.length * 2)
    const up = new THREE.Object3D()
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    lampSpots.forEach((m, i) => {
      m.decompose(pos, quat, scl)
      for (let k = 0; k < 2; k += 1) {
        const face = k === 0 ? 1 : -1
        up.position.set(
          pos.x + face * (scl.x / 2 + 0.03),
          0.3 + ((i * 7 + k * 3) % 10) / 10 * Math.max(0.2, scl.y * 0.55),
          pos.z + (((i + k) % 5) - 2) * 0.2
        )
        up.rotation.set(0, face > 0 ? Math.PI / 2 : -Math.PI / 2, 0)
        up.scale.set(1, 1, 1)
        up.updateMatrix()
        lamps.setMatrixAt(i * 2 + k, up.matrix)
      }
    })
    lamps.instanceMatrix.needsUpdate = true
    lamps.frustumCulled = false
    group.add(lamps)
  }
  return group
}
