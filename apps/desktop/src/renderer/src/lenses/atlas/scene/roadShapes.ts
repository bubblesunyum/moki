import * as THREE from 'three'
import type { DistrictLayout } from './layout'
import { outlineDistance, outlineHit } from './plinthOutline'
import { flatLine, type LineRegistry } from './line2'
import type { Line2 } from 'three/examples/jsm/lines/Line2.js'

/* Road shapes: curved centrelines that leave each plinth along its own
 * edge normal, asphalt ribbons tucked under the plinth lip, edge lines,
 * centre dashes and thin threshold bars across the road at each rim.
 * Pure three.js geometry — traffic lives in roads.ts. */

export interface ExitDir {
  x: number
  z: number
}

/** Roads stay this far from third plinths, measured off the real edge. */
export const ROAD_VERGE = 2

/* One smooth cubic per road: it starts on the plinth outline, leaves
 * along the outline's normal, then bends gently — no kinks by
 * construction, minimum radius held by the control distance. */
export function roadCurve(
  a: DistrictLayout,
  b: DistrictLayout,
  dirA: ExitDir,
  dirB: ExitDir,
  bow: number
): THREE.CubicBezierCurve3 {
  const hitA = outlineHit(a.form, a.halfW, a.halfD, dirA.x, dirA.z)
  const hitB = outlineHit(b.form, b.halfW, b.halfD, dirB.x, dirB.z)
  const start = new THREE.Vector3(
    a.center.x + dirA.x * hitA.dist,
    0,
    a.center.z + dirA.z * hitA.dist
  )
  const end = new THREE.Vector3(
    b.center.x + dirB.x * hitB.dist,
    0,
    b.center.z + dirB.z * hitB.dist
  )
  const dist = Math.hypot(end.x - start.x, end.z - start.z)
  const nx = (end.x - start.x) / (dist || 1)
  const nz = (end.z - start.z) / (dist || 1)
  // Control distance scales with the span: short roads stay straight-ish,
  // long ones earn their bend. Same-side bow keeps one gentle C.
  const L = Math.min(26, Math.max(8, dist * 0.35))
  const bend = Math.min(12, dist * 0.08) * bow
  const px = -nz
  const pz = nx
  const p1 = new THREE.Vector3(
    start.x + hitA.nx * L + px * bend,
    0,
    start.z + hitA.nz * L + pz * bend
  )
  const p2 = new THREE.Vector3(
    end.x + hitB.nx * L + px * bend,
    0,
    end.z + hitB.nz * L + pz * bend
  )
  return new THREE.CubicBezierCurve3(start, p1, p2, end)
}

/** True when the curve stays clear of every district it doesn't join —
 * measured off each plinth's real outline, not its bounding circle. */
export function curveIsClear(
  curve: THREE.Curve<THREE.Vector3>,
  layouts: DistrictLayout[],
  from: string,
  to: string
): boolean {
  for (let s = 0; s <= 24; s += 1) {
    const p = curve.getPoint(s / 24)
    for (const l of layouts) {
      if (l.name === from || l.name === to) continue
      if (outlineDistance(l.form, l.halfW, l.halfD, p.x - l.center.x, p.z - l.center.z) < ROAD_VERGE) {
        return false
      }
    }
  }
  return true
}

export function ribbonGeometry(curve: THREE.Curve<THREE.Vector3>, width: number): THREE.BufferGeometry {
  const segments = 64
  const positions: number[] = []
  const indices: number[] = []
  const up = new THREE.Vector3(0, 1, 0)
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments
    const point = curve.getPointAt(t)
    const tangent = curve.getTangentAt(t)
    const side = new THREE.Vector3().crossVectors(tangent, up).normalize().multiplyScalar(width / 2)
    positions.push(point.x - side.x, 0.08, point.z - side.z, point.x + side.x, 0.08, point.z + side.z)
    if (i < segments) {
      const base = i * 2
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

function offsetPoints(curve: THREE.Curve<THREE.Vector3>, offset: number, y: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = []
  const up = new THREE.Vector3(0, 1, 0)
  for (let i = 0; i <= 64; i += 1) {
    const t = i / 64
    const point = curve.getPointAt(t)
    const tangent = curve.getTangentAt(t)
    const normal = new THREE.Vector3().crossVectors(tangent, up).normalize()
    pts.push(new THREE.Vector3(point.x + normal.x * offset, y, point.z + normal.z * offset))
  }
  return pts
}

/** Two 1.25px edge lines tracing the ribbon. */
export function edgeLines(
  reg: LineRegistry,
  curve: THREE.Curve<THREE.Vector3>,
  width: number,
  color: THREE.Color,
  opacity: number
): Line2[] {
  return [-1, 1].map((side) =>
    flatLine(reg, offsetPoints(curve, (side * width) / 2, 0.1), { color, opacity })
  )
}

/** Fine centre dashes — single, or a double line for critical roads. */
export function dashLines(
  reg: LineRegistry,
  curve: THREE.Curve<THREE.Vector3>,
  critical: boolean,
  color: THREE.Color,
  opacity: number
): Line2[] {
  const offsets = critical ? [0.35, -0.35] : [0]
  return offsets.map((offset) =>
    flatLine(
      reg,
      offsetPoints(curve, offset, 0.1),
      { color, opacity, dashed: true, dashSize: 1.2, gapSize: 1.6 }
    )
  )
}

/** Thin bars across the ribbon where the road meets each plinth rim —
 * as wide as the road, 0.15 deep, never brighter than the edge lines. */
export function thresholdMarks(
  curve: THREE.Curve<THREE.Vector3>,
  width: number,
  mat: THREE.Material,
  owned: Array<THREE.Material | THREE.BufferGeometry>
): THREE.Mesh[] {
  return [0, 1].map((t) => {
    const point = curve.getPointAt(t)
    const tangent = curve.getTangentAt(t)
    const mark = new THREE.Mesh(new THREE.BoxGeometry(width, 0.06, 0.15), mat)
    owned.push(mark.geometry)
    mark.position.set(point.x, 0.12, point.z)
    mark.rotation.y = -Math.atan2(tangent.z, tangent.x) + Math.PI / 2
    return mark
  })
}

/** Planted verge: two soft strips flanking the ribbon, so the lane reads
 * as a green transit way. One merged geometry per road, tucked low. */
export function vergeGeometry(curve: THREE.Curve<THREE.Vector3>, width: number): THREE.BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  const up = new THREE.Vector3(0, 1, 0)
  let base = 0
  for (const side of [-1, 1]) {
    const inner = (width / 2 + 0.15) * side
    const outer = (width / 2 + 0.85) * side
    for (let i = 0; i <= 48; i += 1) {
      const t = i / 48
      const point = curve.getPointAt(t)
      const normal = new THREE.Vector3().crossVectors(curve.getTangentAt(t), up).normalize()
      positions.push(point.x + normal.x * inner, 0.06, point.z + normal.z * inner)
      positions.push(point.x + normal.x * outer, 0.06, point.z + normal.z * outer)
      if (i < 48) indices.push(base + i * 2, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2)
    }
    base += 49 * 2
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

/** Tram rails: a narrow pair riding the lane strip — static steel-pale
 * infrastructure, the motion stays in the shader. */
export function railLines(
  reg: LineRegistry,
  curve: THREE.Curve<THREE.Vector3>,
  color: THREE.Color,
  opacity: number
): Line2[] {
  // The lane strip spans 0.2..0.7 right of centre; the rails sit inside it.
  return [0.27, 0.63].map((offset) =>
    flatLine(reg, offsetPoints(curve, offset, 0.16), { color, opacity, widthPx: 1.0 })
  )
}

/** Ramps: where a lane meets a plinth it climbs to the terrace top instead
 * of cutting into the side — one sloped quad per end, 1.8 units of run. */
export function rampGeometry(curve: THREE.Curve<THREE.Vector3>, width: number): THREE.BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  ;[0, 1].forEach((t, end) => {
    const point = curve.getPointAt(t)
    const tangent = curve.getTangentAt(t)
    const inward = tangent.clone().multiplyScalar(t === 0 ? -1 : 1)
    const top = point.clone().addScaledVector(inward, 1.8)
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize().multiplyScalar(width / 2)
    positions.push(point.x - side.x, 0.08, point.z - side.z)
    positions.push(point.x + side.x, 0.08, point.z + side.z)
    positions.push(top.x - side.x, 0.8, top.z - side.z)
    positions.push(top.x + side.x, 0.8, top.z + side.z)
    indices.push(end * 4, end * 4 + 1, end * 4 + 2, end * 4 + 1, end * 4 + 3, end * 4 + 2)
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}
/** Lane strip for shader traffic: right-hand lane, arc-length uv. */
export function laneGeometry(curve: THREE.Curve<THREE.Vector3>): THREE.BufferGeometry {
  const segments = 64
  const width = 0.5
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments
    const point = curve.getPointAt(t)
    const tangent = curve.getTangentAt(t)
    const right = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize()
    const cx = point.x + right.x * 0.45
    const cz = point.z + right.z * 0.45
    const sx = right.x * (width / 2)
    const sz = right.z * (width / 2)
    positions.push(cx - sx, 0.14, cz - sz, cx + sx, 0.14, cz + sz)
    uvs.push(t, 0, t, 1)
    if (i < segments) {
      const base = i * 2
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

/** Discs where centrelines cross, so crossings read as built. */
export function junctionDiscs(
  samples: Array<{ points: THREE.Vector3[] }>,
  mat: THREE.Material,
  owned: Array<THREE.Material | THREE.BufferGeometry>
): THREE.Mesh[] {
  const geo = new THREE.CircleGeometry(1.4, 24)
  owned.push(geo)
  const discs: THREE.Mesh[] = []
  for (let i = 0; i < samples.length; i += 1) {
    for (let j = i + 1; j < samples.length; j += 1) {
      let best = 1e9
      let bx = 0
      let bz = 0
      for (const a of samples[i].points) {
        for (const b of samples[j].points) {
          const d = (a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z)
          if (d < best) {
            best = d
            bx = (a.x + b.x) / 2
            bz = (a.z + b.z) / 2
          }
        }
      }
      if (best < 2.6) {
        const disc = new THREE.Mesh(geo, mat)
        disc.rotation.x = -Math.PI / 2
        disc.position.set(bx, 0.09, bz)
        discs.push(disc)
      }
    }
  }
  return discs
}
