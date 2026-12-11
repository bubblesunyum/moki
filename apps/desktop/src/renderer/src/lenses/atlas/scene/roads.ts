import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { RoadTraffic } from '../atlasAreas'
import type { AtlasPalette } from './palette'
import type { DistrictLayout } from './layout'
import { outlineHit } from './plinthOutline'
import { createLineRegistry, premix, type LineRegistry } from './line2'
import { curveIsClear, dashLines, edgeLines, junctionDiscs, laneGeometry, railLines, rampGeometry, ribbonGeometry, roadCurve, thresholdMarks, vergeGeometry, type ExitDir } from './roadShapes'

/* Roads: green transit lanes on the table — leaf-tinted ribbons with
 * planted verges, a steel-pale tram pair, and ramps landing on the
 * terrace tops. Traffic lives in the lane strip itself: a shader draws
 * moving streaks in arc-length uv, so light follows every bend with
 * constant speed. Curves start on each plinth's real outline and leave
 * along its normal as smooth cubics, steer clear of third districts,
 * and start at separated thresholds. */

export interface RoadDef {
  key: string
  from: string
  to: string
  critical: boolean
  traffic: RoadTraffic | 'trickle'
}

export interface RoadSample {
  key: string
  points: THREE.Vector3[]
  halfWidth: number
}

function trafficCount(traffic: RoadDef['traffic'], reduced: boolean): number {
  if (traffic === 'still') return 0
  if (reduced) return 2
  switch (traffic) {
    case 'trickle':
      return 2
    case 'steady':
      return 5
    case 'busy':
      return 10
  }
}

function trafficSpeed(traffic: RoadDef['traffic']): number {
  switch (traffic) {
    case 'still':
      return 0
    case 'trickle':
      return 3
    case 'steady':
      return 7
    case 'busy':
      return 13
  }
}

/* Exit directions per plinth, spread so two thresholds never crowd: the
 * exit *points on the real outline* keep 4+ units apart, whatever the
 * plinth's shape. Same-side roads push each other around the rim. */
function spreadExits(layouts: DistrictLayout[], roads: RoadDef[]): Map<string, [ExitDir, ExitDir]> {
  const byDistrict = new Map<string, Array<{ key: string; side: 0 | 1; angle: number }>>()
  for (const road of roads) {
    for (const [name, other, side] of [
      [road.from, road.to, 0],
      [road.to, road.from, 1]
    ] as const) {
      const a = layouts.find((l) => l.name === name)
      const b = layouts.find((l) => l.name === other)
      if (a === undefined || b === undefined) continue
      const dx = b.center.x - a.center.x
      const dz = b.center.z - a.center.z
      const len = Math.hypot(dx, dz) || 1
      const list = byDistrict.get(name) ?? []
      list.push({ key: road.key, side, angle: Math.atan2(dz / len, dx / len) })
      byDistrict.set(name, list)
    }
  }
  const out = new Map<string, [ExitDir, ExitDir]>()
  for (const road of roads) out.set(road.key, [dirTo(road.from, road.to), dirTo(road.to, road.from)])
  function dirTo(from: string, to: string): ExitDir {
    const a = layouts.find((l) => l.name === from)
    const b = layouts.find((l) => l.name === to)
    if (a === undefined || b === undefined) return { x: 1, z: 0 }
    const dx = b.center.x - a.center.x
    const dz = b.center.z - a.center.z
    const len = Math.hypot(dx, dz) || 1
    return { x: dx / len, z: dz / len }
  }
  const exitPoint = (l: DistrictLayout, angle: number): { x: number; z: number } => {
    const hit = outlineHit(l.form, l.halfW, l.halfD, Math.cos(angle), Math.sin(angle))
    return { x: l.center.x + Math.cos(angle) * hit.dist, z: l.center.z + Math.sin(angle) * hit.dist }
  }
  for (const [name, list] of byDistrict) {
    const layout = layouts.find((l) => l.name === name)
    if (layout === undefined || list.length < 2) continue
    list.sort((p, q) => p.angle - q.angle)
    for (let pass = 0; pass < 3; pass += 1) {
      for (let i = 0; i < list.length; i += 1) {
        const cur = list[i]
        // Nearest neighbour on the rim decides the crowding, not the
        // angular gap — rectangular plinths distort angles badly.
        let best = Infinity
        for (let j = 0; j < list.length; j += 1) {
          if (j === i) continue
          const p = exitPoint(layout, cur.angle)
          const q = exitPoint(layout, list[j].angle)
          best = Math.min(best, Math.hypot(p.x - q.x, p.z - q.z))
        }
        if (best < 4.5) {
          const local = Math.max(1, outlineHit(layout.form, layout.halfW, layout.halfD, Math.cos(cur.angle), Math.sin(cur.angle)).dist)
          cur.angle += (4.5 - best) / local
        }
      }
    }
    for (const entry of list) {
      const pair = out.get(entry.key)
      if (pair === undefined) continue
      const dir = { x: Math.cos(entry.angle), z: Math.sin(entry.angle) }
      pair[entry.side] = dir
    }
  }
  return out
}

const laneVertex = 'varying vec2 vLaneUv; void main() { vLaneUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }'
const laneFragment =
  'uniform float uTime; uniform float uLen; uniform float uSpacing; uniform float uSpeed; uniform float uGain; uniform vec3 uColor; varying vec2 vLaneUv;' +
  'void main() { float s = vLaneUv.x * uLen; float phase = fract(s / uSpacing - uTime * uSpeed / uSpacing);' +
  ' float head = smoothstep(0.0, 0.05, phase) * (1.0 - smoothstep(0.05, 0.4, phase)); float across = exp(-pow((vLaneUv.y - 0.5) * 5.0, 2.0));' +
  ' float glow = head * across; gl_FragColor = vec4(uColor * glow * uGain, glow); }'

export interface RoadNetwork {
  group: THREE.Group
  lines: LineRegistry
  /** Sampled centrelines for fabric clearance. */
  samples: RoadSample[]
  update: (dt: number, time: number) => void
  dispose: () => void
}

export function buildRoads(
  parent: THREE.Group,
  roads: RoadDef[],
  layouts: DistrictLayout[],
  palette: AtlasPalette,
  reducedMotion: boolean
): RoadNetwork {
  const group = new THREE.Group()
  parent.add(group)
  // Leaf-tinted asphalt: quiet, but a transit way rather than a highway.
  const asphalt = palette.ground.clone().lerp(palette.leaf, 0.22)
  const lines = createLineRegistry(asphalt)
  const byName = new Map(layouts.map((l) => [l.name, l]))
  const owned: Array<THREE.Material | THREE.BufferGeometry> = []
  const samples: RoadSample[] = []
  const laneMats: THREE.ShaderMaterial[] = []
  const vergeMat = new THREE.MeshStandardMaterial({ color: palette.ground.clone().lerp(palette.leaf, 0.3), roughness: 1, metalness: 0 })
  const rampMat = new THREE.MeshBasicMaterial({ color: asphalt })
  const shrubMat = new THREE.MeshStandardMaterial({ color: palette.leaf.clone().lerp(palette.ground, 0.4), roughness: 1, metalness: 0, emissive: palette.leaf.clone().multiplyScalar(0.12) })
  owned.push(vergeMat, rampMat, shrubMat)
  const vergeGeos: THREE.BufferGeometry[] = []
  const rampGeos: THREE.BufferGeometry[] = []
  const shrubMats: THREE.Matrix4[] = []
  const dummy = new THREE.Object3D()

  const exits = spreadExits(layouts, roads)

  for (const road of roads) {
    const a = byName.get(road.from)
    const b = byName.get(road.to)
    if (a === undefined || b === undefined) continue
    const [dirA, dirB] = exits.get(road.key) ?? [
      { x: 1, z: 0 },
      { x: -1, z: 0 }
    ]
    // Steer around third districts: try bows before giving up.
    const natural = (a.center.x * 7 + b.center.z * 13) % 2 === 0 ? 1 : -1
    let curve = roadCurve(a, b, dirA, dirB, natural)
    for (const bow of [-natural, natural * 1.8]) {
      if (curveIsClear(curve, layouts, road.from, road.to)) break
      curve = roadCurve(a, b, dirA, dirB, bow)
    }
    const width = road.critical ? 1.9 : 1.1
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: asphalt,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    })
    owned.push(ribbonMat)
    const ribbonGeo = ribbonGeometry(curve, width)
    owned.push(ribbonGeo)
    group.add(new THREE.Mesh(ribbonGeo, ribbonMat))
    vergeGeos.push(vergeGeometry(curve, width))
    rampGeos.push(rampGeometry(curve, width))
    // Tram pair riding the lane strip: static steel, the motion stays in the shader.
    for (const rail of railLines(lines, curve, palette.ink.clone().multiplyScalar(0.5), 0.45)) group.add(rail)
    // Verge shrubs alternate sides, clear of the ramp landings.
    for (let s = 0, spans = Math.max(2, Math.floor(curve.getLength() / 2.6)); s <= spans; s += 1) {
      const t = s / spans
      if (t < 0.07 || t > 0.93) continue
      const point = curve.getPointAt(t)
      const tangent = curve.getTangentAt(t)
      const side = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize()
      const jitter = ((s * 37 + spans * 11) % 10) / 10
      const out = (s % 2 === 0 ? 1 : -1) * (width / 2 + 0.55 + jitter * 0.2)
      dummy.position.set(point.x + side.x * out, 0.2, point.z + side.z * out)
      dummy.scale.setScalar(0.7 + jitter * 0.7)
      dummy.rotation.set(0, jitter * Math.PI, 0)
      dummy.updateMatrix()
      shrubMats.push(dummy.matrix.clone())
    }

    // Critical edges stay ink-white and wider, but step back ~35% so
    // waiting decisions keep the brightest seat at the table.
    const edgeRaw = road.critical ? palette.ink.clone().multiplyScalar(0.65) : palette.cyan.clone().multiplyScalar(0.55)
    for (const line of edgeLines(lines, curve, width, edgeRaw, road.critical ? 0.7 : 0.45)) {
      group.add(line)
    }
    const dashRaw = road.critical ? palette.ink.clone().multiplyScalar(0.65) : palette.cyan.clone().multiplyScalar(0.5)
    for (const line of dashLines(lines, curve, road.critical, dashRaw, road.critical ? 0.7 : 0.4)) {
      group.add(line)
    }

    const thresholdMat = new THREE.MeshBasicMaterial({
      color: premix(edgeRaw, road.critical ? 0.7 : 0.45, asphalt)
    })
    owned.push(thresholdMat)
    for (const mark of thresholdMarks(curve, width, thresholdMat, owned)) group.add(mark)

    const pts: THREE.Vector3[] = []
    for (let i = 0; i <= 48; i += 1) pts.push(curve.getPointAt(i / 48))
    samples.push({ key: road.key, points: pts, halfWidth: width / 2 })

    // Traffic in the lane strip: streaks drawn in arc-length uv.
    const count = trafficCount(road.traffic, reducedMotion)
    if (count > 0) {
      const geo = laneGeometry(curve)
      owned.push(geo)
      const length = curve.getLength()
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uLen: { value: length },
          uSpacing: { value: length / count },
          uSpeed: { value: trafficSpeed(road.traffic) },
          uGain: { value: road.critical ? 0.9 : 2.0 },
          uColor: { value: road.critical ? palette.ink.clone().multiplyScalar(0.65) : palette.cyan.clone() }
        },
        vertexShader: laneVertex,
        fragmentShader: laneFragment
      })
      owned.push(mat)
      laneMats.push(mat)
      const mesh = new THREE.Mesh(geo, mat)
      mesh.frustumCulled = false
      group.add(mesh)
    }
  }

  const junctionMat = new THREE.MeshBasicMaterial({
    color: premix(palette.cyan.clone().multiplyScalar(0.4), 0.4, asphalt)
  })
  owned.push(junctionMat)
  for (const disc of junctionDiscs(samples, junctionMat, owned)) group.add(disc)

  // Greens merge to one draw each; ramps land every lane on its terrace top.
  for (const [geos, mat] of [[vergeGeos, vergeMat], [rampGeos, rampMat]] as Array<[THREE.BufferGeometry[], THREE.Material]>) {
    if (geos.length === 0) continue
    const merged = mergeGeometries(geos)
    owned.push(merged)
    group.add(new THREE.Mesh(merged, mat))
  }
  if (shrubMats.length > 0) {
    const shrubGeo = new THREE.IcosahedronGeometry(0.32, 1)
    owned.push(shrubGeo)
    const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubMats.length)
    shrubMats.forEach((m, i) => shrubs.setMatrixAt(i, m))
    shrubs.instanceMatrix.needsUpdate = true
    group.add(shrubs)
  }

  return {
    group,
    lines,
    samples,
    update: (_dt: number, time: number) => {
      // Reduced motion freezes the shader at its rest phase.
      for (const mat of laneMats) mat.uniforms.uTime.value = reducedMotion ? 0 : time
    },
    dispose: () => {
      parent.remove(group)
      for (const item of owned) item.dispose()
    }
  }
}
