import * as THREE from 'three'
import type { DistrictForm } from '../atlasAreas'

/* ONE plinth outline, shared by the plinth mesh, the road exits and the
 * clearance checks — so roads start exactly where the plastic ends.
 * Circle for tower/houses, octagon for compound, rounded slab for the
 * makers. All maths in plinth-local coords, centre at the origin. */

export interface OutlineHit {
  /** Distance from the centre to the outline along the exit ray. */
  dist: number
  /** Outward normal at the hit, unit length in local xz. */
  nx: number
  nz: number
}

export function isRound(form: DistrictForm): boolean {
  return form === 'tower' || form === 'houses'
}

function cornerRadius(halfW: number, halfD: number): number {
  return Math.min(4, halfW / 3, halfD / 3)
}

function octVerts(halfW: number, halfD: number): Array<[number, number]> {
  const verts: Array<[number, number]> = []
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8
    verts.push([Math.cos(a) * halfW, Math.sin(a) * halfD])
  }
  return verts
}

/** Where the exit ray meets the outline, and which way the edge faces. */
export function outlineHit(form: DistrictForm, halfW: number, halfD: number, dx: number, dz: number): OutlineHit {
  const len = Math.hypot(dx, dz) || 1
  const ux = dx / len
  const uz = dz / len
  if (isRound(form)) {
    const r = Math.max(halfW, halfD)
    return { dist: r, nx: ux, nz: uz }
  }
  if (form === 'compound') {
    let best = Infinity
    let nx = ux
    let nz = uz
    const v = octVerts(halfW, halfD)
    for (let i = 0; i < 8; i += 1) {
      const [ax, az] = v[i]
      const [bx, bz] = v[(i + 1) % 8]
      const ex = bx - ax
      const ez = bz - az
      const denom = ux * ez - uz * ex
      if (Math.abs(denom) < 1e-9) continue
      const t = (ax * ez - az * ex) / denom
      const s = (ax * uz - az * ux) / denom
      if (t < 1e-6 || s < 0 || s > 1 || t >= best) continue
      best = t
      const el = Math.hypot(ex, ez) || 1
      let qx = ez / el
      let qz = -ex / el
      if (qx * (t * ux) + qz * (t * uz) < 0) {
        qx = -qx
        qz = -qz
      }
      nx = qx
      nz = qz
    }
    return { dist: best, nx, nz }
  }
  // Rounded slab: flat faces first, then the four corner arcs.
  const w = halfW
  const h = halfD
  const r = cornerRadius(w, h)
  let best = Infinity
  let nx = ux
  let nz = uz
  if (Math.abs(ux) > 1e-9) {
    for (const sx of [1, -1]) {
      const t = (sx * w) / ux
      if (t > 1e-6 && Math.abs(t * uz) <= h - r && t < best) {
        best = t
        nx = sx
        nz = 0
      }
    }
  }
  if (Math.abs(uz) > 1e-9) {
    for (const sz of [1, -1]) {
      const t = (sz * h) / uz
      if (t > 1e-6 && Math.abs(t * ux) <= w - r && t < best) {
        best = t
        nx = 0
        nz = sz
      }
    }
  }
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      const cx = sx * (w - r)
      const cz = sz * (h - r)
      const b = ux * cx + uz * cz
      const c = cx * cx + cz * cz - r * r
      const disc = b * b - c
      if (disc < 0) continue
      const root = Math.sqrt(disc)
      // The ray starts inside the slab and outside the corner disc, so
      // the near root only enters the disc — the far root exits the slab.
      const t = b + root
      if (t < 1e-6 || t >= best) continue
      const hx = t * ux
      const hz = t * uz
      if (Math.sign(hx - cx) !== sx || Math.sign(hz - cz) !== sz) continue
      best = t
      const nl = Math.hypot(hx - cx, hz - cz) || 1
      nx = (hx - cx) / nl
      nz = (hz - cz) / nl
    }
  }
  return { dist: best, nx, nz }
}

/** Signed distance to the outline in local coords: positive outside. */
export function outlineDistance(form: DistrictForm, halfW: number, halfD: number, x: number, z: number): number {
  if (isRound(form)) return Math.hypot(x, z) - Math.max(halfW, halfD)
  if (form === 'compound') {
    // Convex octagon: the max over outward edge distances is the
    // signed distance (negative inside, nearest edge away).
    let d = -Infinity
    const v = octVerts(halfW, halfD)
    for (let i = 0; i < 8; i += 1) {
      const [ax, az] = v[i]
      const [bx, bz] = v[(i + 1) % 8]
      const ex = bx - ax
      const ez = bz - az
      const el = Math.hypot(ex, ez) || 1
      let qx = ez / el
      let qz = -ex / el
      const mx = (ax + bx) / 2
      const mz = (az + bz) / 2
      if (qx * mx + qz * mz < 0) {
        qx = -qx
        qz = -qz
      }
      d = Math.max(d, (x - ax) * qx + (z - az) * qz)
    }
    return d
  }
  const r = cornerRadius(halfW, halfD)
  const qx = Math.abs(x) - (halfW - r)
  const qz = Math.abs(z) - (halfD - r)
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r
}

/** Rim samples for framing: box corners for slabs, rim points for
 * round and octagonal plinths. Local coords, centre at origin. */
export function rimSamples(form: DistrictForm, halfW: number, halfD: number): Array<{ x: number; z: number }> {  if (form === 'cluster' || form === 'factory') {
    const pts: Array<{ x: number; z: number }> = []
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) pts.push({ x: sx * halfW, z: sz * halfD })
    }
    return pts
  }
  if (form === 'compound') {
    const v = octVerts(halfW, halfD)
    const pts = v.map(([x, z]) => ({ x, z }))
    for (let i = 0; i < 8; i += 1) {
      const [ax, az] = v[i]
      const [bx, bz] = v[(i + 1) % 8]
      pts.push({ x: (ax + bx) / 2, z: (az + bz) / 2 })
    }
    return pts
  }
  const pts: Array<{ x: number; z: number }> = []
  const r = Math.max(halfW, halfD)
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2
    pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r })
  }
  return pts
}

/** Dense rim for clearance: 128 points on or just outside the outline, so
 * a sampled min-gap is exact to a hundredth of a unit. Box corners sit
 * outside the rounded cuts — conservative, never short. */
export function denseRim(
  form: DistrictForm,
  halfW: number,
  halfD: number,
  n = 128
): Array<{ x: number; z: number }> {
  const pts: Array<{ x: number; z: number }> = []
  if (isRound(form)) {
    const r = Math.max(halfW, halfD)
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2
      pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r })
    }
    return pts
  }
  const per = Math.max(1, Math.floor(n / 8))
  if (form === 'compound') {
    const v = octVerts(halfW, halfD)
    for (let i = 0; i < 8; i += 1) {
      const [ax, az] = v[i]
      const [bx, bz] = v[(i + 1) % 8]
      for (let k = 0; k < per; k += 1) {
        const t = k / per
        pts.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t })
      }
    }
    return pts
  }
  const edge = Math.max(1, Math.floor(n / 4))
  const corners: Array<[number, number]> = [
    [halfW, halfD],
    [-halfW, halfD],
    [-halfW, -halfD],
    [halfW, -halfD]
  ]
  for (let i = 0; i < 4; i += 1) {
    const [ax, az] = corners[i]
    const [bx, bz] = corners[(i + 1) % 4]
    for (let k = 0; k < edge; k += 1) {
      const t = k / edge
      pts.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t })
    }
  }
  return pts
}

/** The extruded plinth shape — the mesh reads this, never its own copy. */
export function plinthShape(form: DistrictForm, halfW: number, halfD: number): THREE.Shape {
  const shape = new THREE.Shape()
  if (isRound(form)) {
    const r = Math.max(halfW, halfD)
    shape.absarc(0, 0, r, 0, Math.PI * 2)
    return shape
  }
  if (form === 'compound') {
    // Octagonal courtyard wall, fitted to the half extents.
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8
      const x = Math.cos(a) * halfW
      const y = Math.sin(a) * halfD
      if (i === 0) shape.moveTo(x, y)
      else shape.lineTo(x, y)
    }
    shape.closePath()
    return shape
  }
  // Rounded slab for the makers, hugging the real extent.
  const w = halfW
  const h = halfD
  const r = cornerRadius(w, h)
  shape.moveTo(-w + r, -h)
  shape.lineTo(w - r, -h)
  shape.quadraticCurveTo(w, -h, w, -h + r)
  shape.lineTo(w, h - r)
  shape.quadraticCurveTo(w, h, w - r, h)
  shape.lineTo(-w + r, h)
  shape.quadraticCurveTo(-w, h, -w, h - r)
  shape.lineTo(-w, -h + r)
  shape.quadraticCurveTo(-w, -h, -w + r, -h)
  return shape
}
