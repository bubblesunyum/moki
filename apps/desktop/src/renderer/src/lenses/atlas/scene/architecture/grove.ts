import * as THREE from 'three'
import { PLINTH_TOP, type DistrictLayout } from '../layout'
import { outlineDistance } from '../plinthOutline'
import type { AtlasPalette } from '../palette'
import { makeSceneryMaterial } from './facade'
import { scatterOnPlinth } from './props'
import { solarGlassMaterial } from './energy'

/* The eco-village's green wood: orchard rows in the free wedges and a
 * glass seed-dome pavilion, both held to the same clearances as the tree
 * clusters (parts, fountain, cottages, each other) and the plinth rim. */

export interface GroveAvoid {
  x: number
  z: number
  hw: number
  hd: number
}

/** Grafted grid over the free wedges: deterministic scan order, first
 * spots that clear everything win, capped at ten trees. */
export function orchardRows(
  layout: DistrictLayout,
  avoid: GroveAvoid[],
  clear: Array<{ x: number; z: number }>
): Array<{ x: number; z: number }> {
  const out: Array<{ x: number; z: number }> = []
  const clearRect = (x: number, z: number, hw: number, hd: number): boolean =>
    avoid.every((f) => Math.abs(x - f.x) > f.hw + hw || Math.abs(z - f.z) > f.hd + hd)
  for (let gx = -layout.halfW + 3; gx <= layout.halfW - 3 && out.length < 10; gx += 2.6) {
    for (let gz = -layout.halfD + 3; gz <= layout.halfD - 3 && out.length < 10; gz += 2.6) {
      if (outlineDistance(layout.form, layout.halfW, layout.halfD, gx, gz) > -1.3) continue
      if (!clearRect(gx, gz, 1.3, 1.3)) continue
      if (!clear.every((t) => Math.hypot(gx - t.x, gz - t.z) >= 2.4)) continue
      if (!out.every((t) => Math.hypot(gx - t.x, gz - t.z) >= 2.4)) continue
      out.push({ x: gx, z: gz })
    }
  }
  return out
}

/** One pavilion spot with room for the dome and its ring: clamped to hold
 * the whole dome on the plinth, then re-checked — never in a part. */
export function domeSpot(
  layout: DistrictLayout,
  seed: number,
  avoid: GroveAvoid[]
): { x: number; z: number } | null {
  if (layout.halfW < 7 || layout.halfD < 7) return null
  const clearRect = (x: number, z: number): boolean =>
    avoid.every((f) => Math.abs(x - f.x) > f.hw + 1.6 || Math.abs(z - f.z) > f.hd + 1.6)
  for (const c of scatterOnPlinth(layout, seed * 4.9 + 1.3, 5, avoid, 1.6, 0)) {
    const x = Math.min(layout.halfW - 2.8, Math.max(-(layout.halfW - 2.8), c.x))
    const z = Math.min(layout.halfD - 2.8, Math.max(-(layout.halfD - 2.8), c.z))
    if (outlineDistance(layout.form, layout.halfW, layout.halfD, x, z) > -1.5) continue
    if (!clearRect(x, z)) continue
    return { x, z }
  }
  return null
}

/** The seed-house dome on its plinth ring, door to the lanes. */
export function addSeedDome(
  district: THREE.Group,
  dome: { x: number; z: number },
  palette: AtlasPalette,
  owned: THREE.Material[]
): void {
  const base = PLINTH_TOP
  const glass = solarGlassMaterial(palette)
  owned.push(glass)
  const cupola = new THREE.Mesh(new THREE.SphereGeometry(1.3, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass)
  cupola.position.set(dome.x, base + 0.22, dome.z)
  cupola.castShadow = true
  district.add(cupola)
  const ringMat = makeSceneryMaterial(palette, 0.12)
  owned.push(ringMat)
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.45, 0.22, 20), ringMat)
  ring.position.set(dome.x, base + 0.11, dome.z)
  ring.castShadow = true
  district.add(ring)
}
