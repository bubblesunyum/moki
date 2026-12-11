import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { KIND_FACADE, KIND_ROOF, KIND_TRIM, tagKind, type Vol } from './massing'

/* Soft organic volumes: chamfered blocks with flat window faces, barrel
 * vault caps for the foundry roof, and crescent balcony rails. Everything
 * stays in local space (feet y=0, centred xz) with a correct face tag. */

/** Filleted block: flat faces for windows and bridge mouths, soft rounded
 * corners. Tags by normal: top cap roof, underside trim, walls facade.
 * `fillet` is the corner radius as a share of the short side — 0.25 reads
 * genuinely round from the top view, not a small chamfer. */
export function chamferVolume(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  side: number = KIND_FACADE,
  top: number = KIND_ROOF,
  fillet = 0.14
): Vol {
  const radius = Math.max(0.05, Math.min(fillet * Math.min(w, d), h * 0.45, Math.min(w, h, d) / 2 - 0.01))
  const geo = new RoundedBoxGeometry(
    Math.max(0.01, w), Math.max(0.01, h), Math.max(0.01, d), 3, Math.min(radius, Math.min(w, h, d) / 2 - 0.01)
  )
  geo.translate(x, y, z)
  const non = geo.index !== null ? geo.toNonIndexed() : geo
  const normal = non.getAttribute('normal')
  const count = non.getAttribute('position').count
  const tag = new Float32Array(count)
  for (let i = 0; i < count; i += 1) {
    const ny = normal.getY(i)
    tag[i] = ny > 0.6 ? top : ny < -0.6 ? KIND_TRIM : side
  }
  non.deleteAttribute('uv')
  non.setAttribute('aKind', new THREE.BufferAttribute(tag, 1))
  if (geo !== non) geo.dispose()
  return {
    geo: non,
    plan: { shape: 'rect', cx: x, cz: z, hx: w / 2, hz: d / 2, y0: y - h / 2, y1: y + h / 2 }
  }
}

/** Barrel vault: a true extruded half-cylinder along z with glazed half-disc
 * end walls — constant profile, so ribs and PV seat exactly. Shell is roof
 * glass, ends are facade. Feet at yBase, spanning bayW in x, depth in z. */
export function vaultCap(
  cx: number,
  bayW: number,
  rise: number,
  depth: number,
  yBase: number,
  cz = 0
): Vol {
  const a = Math.max(0.05, bayW / 2)
  const r = Math.max(0.05, rise)
  const shell = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true, Math.PI / 2, Math.PI)
  shell.rotateX(Math.PI / 2)
  shell.scale(a, r, Math.max(0.05, depth))
  shell.translate(cx, yBase, cz)
  const parts: THREE.BufferGeometry[] = [tagKind(shell, KIND_ROOF)]
  for (const ez of [-1, 1]) {
    const cap = new THREE.CircleGeometry(1, 20, 0, Math.PI)
    cap.scale(a, r, 1)
    if (ez < 0) cap.rotateY(Math.PI)
    cap.translate(cx, yBase, cz + ez * Math.max(0.05, depth) / 2)
    parts.push(tagKind(cap, KIND_FACADE))
  }
  const merged = mergeGeometries(parts, false)
  for (const g of parts) g.dispose()
  return { geo: merged ?? new THREE.BufferGeometry(), plan: null }
}

/** Ribbed arch end: a vertical half-torus standing on the hall roof at a
 * vault mouth, in the XY plane bulging +y. Trim, plan-free. */
export function ribArch(
  cx: number,
  yBase: number,
  cz: number,
  radius: number,
  tube = 0.09
): Vol {
  const geo = new THREE.TorusGeometry(Math.max(0.1, radius), tube, 8, 20, Math.PI)
  geo.translate(cx, yBase, cz)
  return { geo: tagKind(geo, KIND_TRIM), plan: null }
}

/** Crescent balcony rail: a half-torus lying flat, bulging +z before yaw.
 * Sits on a terrace as a trim rail with planting inside its arms. */
export function crescentTrim(
  cx: number,
  y: number,
  cz: number,
  radius: number,
  tube = 0.09,
  yaw = 0
): Vol {
  const geo = new THREE.TorusGeometry(Math.max(0.1, radius), tube, 8, 28, Math.PI)
  geo.rotateX(Math.PI / 2)
  if (yaw !== 0) geo.rotateY(yaw)
  geo.translate(cx, y, cz)
  return { geo: tagKind(geo, KIND_TRIM), plan: null }
}
