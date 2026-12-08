import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/* A building is a massing: a list of volumes merged into ONE BufferGeometry
 * with a per-vertex face tag (facade / roof / trim). The facade shader reads
 * the tag so windows only ever land on walls; the cut shader reads local y.
 * Every volume is placed in local space: feet at y=0, centred on xz. */

/** Facade walls: the only faces that ever carry windows. */
export const KIND_FACADE = 0
/** Roof slopes, caps, sawteeth: dark glass, never windows. */
export const KIND_ROOF = 1
/** Fins, parapets, spires, trims: near-black, never windows. */
export const KIND_TRIM = 2

/** Deterministic stream from a building seed — no Math.random anywhere. */
export function rng(seed: number): () => number {
  let a = Math.floor(seed * 4294967295) >>> 0
  return () => {
    a |= 0
    a = (a + (0x6d2b79f5) | 0) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* Every solid volume knows its plan polygon and height range, so the cut
 * can be closed with a floor plate and the hologram can loop each volume's
 * own outline instead of the bounding box. hz1/r1 describe an optional
 * linear taper toward the top (gables narrow, tiers flare). */
export interface PlanRect {
  shape: 'rect'
  cx: number
  cz: number
  hx: number
  hz: number
  y0: number
  y1: number
  hz1?: number
}
export interface PlanCircle {
  shape: 'circle'
  cx: number
  cz: number
  rx: number
  rz: number
  y0: number
  y1: number
  rx1?: number
  rz1?: number
}
export type PlanVolume = PlanRect | PlanCircle

/** One volume: merged geometry plus the plan the cut logic walks. */
export interface Vol {
  geo: THREE.BufferGeometry
  plan: PlanVolume | null
}

/** Plates and loops sit just inside the body: a hair, not a share, or a long
 * hall shows an open gap between its floor and its end wall. */
const insetHalf = (half: number): number => Math.max(half * 0.94, half - 0.06)

/** Half-extents of a plan at height y (taper aware), inset. */
export function planRectAt(plan: PlanRect, y: number): { cx: number; cz: number; hx: number; hz: number } {
  const t = Math.min(1, Math.max(0, (y - plan.y0) / Math.max(1e-6, plan.y1 - plan.y0)))
  const hz = insetHalf(plan.hz + ((plan.hz1 ?? plan.hz) - plan.hz) * t)
  return { cx: plan.cx, cz: plan.cz, hx: insetHalf(plan.hx), hz: Math.max(0.01, hz) }
}

export function planCircleAt(plan: PlanCircle, y: number): { cx: number; cz: number; rx: number; rz: number } {
  const t = Math.min(1, Math.max(0, (y - plan.y0) / Math.max(1e-6, plan.y1 - plan.y0)))
  const rx = (plan.rx + ((plan.rx1 ?? plan.rx) - plan.rx) * t) * 0.94
  const rz = (plan.rz + ((plan.rz1 ?? plan.rz) - plan.rz) * t) * 0.94
  return { cx: plan.cx, cz: plan.cz, rx: Math.max(0.01, rx), rz: Math.max(0.01, rz) }
}

/** Keep only what the merge needs, then stamp the face tag. */
function finalize(geo: THREE.BufferGeometry, kinds: Array<[number, number, number]>): THREE.BufferGeometry {
  const out = geo.index !== null ? geo.toNonIndexed() : geo
  out.deleteAttribute('uv')
  const count = out.getAttribute('position').count
  const tag = new Float32Array(count)
  for (const [from, to, kind] of kinds) {
    for (let i = from; i < Math.min(to, count); i += 1) tag[i] = kind
  }
  out.setAttribute('aKind', new THREE.BufferAttribute(tag, 1))
  if (geo !== out) geo.dispose()
  return out
}

/** Box: sides facade, top roof, underside trim. BoxGeometry emits faces in
 * px, nx, py, ny, pz, nz order — six vertices each once non-indexed. */
export function boxVolume(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  side: number = KIND_FACADE,
  top: number = KIND_ROOF
): Vol {
  const geo = new THREE.BoxGeometry(Math.max(0.01, w), Math.max(0.01, h), Math.max(0.01, d))
  geo.translate(x, y, z)
  return {
    geo: finalize(geo, [
      [0, 12, side],
      [12, 18, top],
      [18, 24, KIND_TRIM],
      [24, 36, side]
    ]),
    plan: { shape: 'rect', cx: x, cz: z, hx: w / 2, hz: d / 2, y0: y - h / 2, y1: y + h / 2 }
  }
}

/** Cylinder with independent side / top-cap / bottom-cap tags. */
export function cylVolume(
  rTop: number,
  rBottom: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  side: number = KIND_FACADE,
  top: number = KIND_ROOF,
  sx = 1,
  sz = 1
): Vol {
  const geo = new THREE.CylinderGeometry(Math.max(0.01, rTop), Math.max(0.01, rBottom), Math.max(0.01, h), seg)
  geo.scale(sx, 1, sz)
  geo.translate(x, y, z)
  const non = geo.index !== null ? geo.toNonIndexed() : geo
  // Glazed sides are flat walls: smooth normals would turn the window grid
  // partway across each face and tear it.
  if (side === KIND_FACADE) non.computeVertexNormals()
  const total = non.getAttribute('position').count
  const cap = seg * 3
  const torso = Math.max(0, total - cap * 2)
  if (geo !== non) geo.dispose()
  const radius = Math.max(rTop, rBottom)
  return {
    geo: finalize(non, [
      [0, torso, side],
      [torso, torso + cap, top],
      [torso + cap, total, KIND_TRIM]
    ]),
    plan: {
      shape: 'circle', cx: x, cz: z,
      rx: radius * sx, rz: radius * sz,
      y0: y - h / 2, y1: y + h / 2,
      rx1: rTop * sx, rz1: rTop * sz
    }
  }
}

/** Gable roof: two roof slopes, two facade gable ends (lit gable windows),
 * trim underside. Ridge runs along x. */
export function gableVolume(
  w: number,
  rise: number,
  d: number,
  yBase: number,
  endKind: number = KIND_FACADE
): Vol {
  const hw = w / 2
  const hd = d / 2
  const apex = yBase + rise
  const quads: number[] = [
    // +z slope
    -hw, yBase, hd, hw, yBase, hd, hw, apex, 0, -hw, yBase, hd, hw, apex, 0, -hw, apex, 0,
    // -z slope
    hw, yBase, -hd, -hw, yBase, -hd, -hw, apex, 0, hw, yBase, -hd, -hw, apex, 0, hw, apex, 0,
    // +x gable end
    hw, yBase, -hd, hw, yBase, hd, hw, apex, 0,
    // -x gable end
    -hw, yBase, hd, -hw, yBase, -hd, -hw, apex, 0,
    // underside
    -hw, yBase, -hd, hw, yBase, -hd, hw, yBase, hd, -hw, yBase, -hd, hw, yBase, hd, -hw, yBase, hd
  ]
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(quads), 3))
  geo.computeVertexNormals()
  return {
    geo: finalize(geo, [
      [0, 12, KIND_ROOF],
      [12, 18, endKind],
      [18, 24, KIND_TRIM]
    ]),
    plan: { shape: 'rect', cx: 0, cz: 0, hx: hw, hz: hd, y0: yBase, y1: apex, hz1: 0 }
  }
}

/** One sawtooth bay: a vertical glazed face and a sloped roof face, both
 * spanning the full depth. `glassToward` picks which x side the glass sits. */
export function sawtoothVolume(
  bayW: number,
  rise: number,
  d: number,
  x0: number,
  yBase: number,
  glassToward: 1 | -1
): Vol {
  const hd = d / 2
  const gx = glassToward === 1 ? x0 : x0 + bayW
  const back = glassToward === 1 ? x0 + bayW : x0
  const top = yBase + rise
  const quads: number[] = [
    // glazed vertical face
    gx - 0.01, yBase, -hd, gx - 0.01, yBase, hd, gx - 0.01, top, hd,
    gx - 0.01, yBase, -hd, gx - 0.01, top, hd, gx - 0.01, top, -hd,
    // sloped roof face from glass head down to the back eave
    gx, top, -hd, gx, top, hd, back, yBase, hd,
    gx, top, -hd, back, yBase, hd, back, yBase, -hd
  ]
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(quads), 3))
  geo.computeVertexNormals()
  return {
    geo: finalize(geo, [
      [0, 6, KIND_FACADE],
      [6, 12, KIND_ROOF]
    ]),
    plan: null
  }
}

/** Hemisphere dome, apex up. */
export function domeVolume(r: number, yBase: number, x = 0, z = 0, seg = 18, kind: number = KIND_ROOF): Vol {
  const geo = new THREE.SphereGeometry(Math.max(0.01, r), seg, Math.max(2, Math.floor(seg / 2)), 0, Math.PI * 2, 0, Math.PI / 2)
  geo.translate(x, yBase, z)
  return {
    geo: finalize(geo, [[0, Number.MAX_SAFE_INTEGER, kind]]),
    plan: null
  }
}

/** Spire / finial cone. */
export function coneVolume(r: number, h: number, x: number, yBase: number, z: number, seg = 8): Vol {
  const geo = new THREE.ConeGeometry(Math.max(0.01, r), Math.max(0.01, h), seg)
  geo.translate(x, yBase + h / 2, z)
  return { geo: finalize(geo, [[0, Number.MAX_SAFE_INTEGER, KIND_TRIM]]), plan: null }
}

/** Stamp a plain geometry (bridges, trims) with one face tag. */
export function tagKind(geo: THREE.BufferGeometry, kind: number): THREE.BufferGeometry {
  const out = geo.index !== null ? geo.toNonIndexed() : geo
  out.deleteAttribute('uv')
  const count = out.getAttribute('position').count
  const tag = new Float32Array(count).fill(kind)
  out.setAttribute('aKind', new THREE.BufferAttribute(tag, 1))
  if (geo !== out) geo.dispose()
  return out
}

export interface Massing {
  geo: THREE.BufferGeometry
  plans: PlanVolume[]
}

/** One merged massing from volumes. Caller owns the inputs; the merge owns
 * the output. All volumes must already sit in local space. */
export function mergeMassing(volumes: Vol[]): Massing {
  const geos = volumes.map((v) => v.geo)
  const merged = mergeGeometries(geos, false)
  for (const geo of geos) geo.dispose()
  const plans = volumes.map((v) => v.plan).filter((p): p is PlanVolume => p !== null)
  if (merged === null) {
    const empty = new THREE.BufferGeometry()
    empty.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3))
    empty.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0]), 3))
    empty.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array([KIND_TRIM]), 1))
    return { geo: empty, plans }
  }
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return { geo: merged, plans }
}
