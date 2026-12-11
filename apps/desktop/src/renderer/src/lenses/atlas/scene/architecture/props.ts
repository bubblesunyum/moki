import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { type DistrictLayout } from '../layout'
import type { AtlasPalette } from '../palette'
import { outlineDistance } from '../plinthOutline'
import { lin } from './facade'
import { rng } from './massing'

/* Scenery props: unlit near-black mass with fine highlights, never status
 * colour, plus a few tiny warm lamps. One merged/instanced mesh per prop
 * kind per district. All positions are tested: inside halfW/halfD minus 1
 * and outside every part footprint. Feet stand on PLINTH_TOP. */

export interface Footprint {
  x: number
  z: number
  hw: number
  hd: number
}

export function footprintsOf(layout: DistrictLayout): Footprint[] {
  return layout.buildings.map((b) => ({
    x: b.x - layout.center.x,
    z: b.z - layout.center.z,
    hw: b.w / 2,
    hd: b.d / 2
  }))
}

/** Rejection-sampled points on the plinth, a unit in from its real outline
 * (a round plinth has no box corners) and clear of footprints. `separate`
 * keeps sampled points apart from each other. */
export function scatterOnPlinth(
  layout: Pick<DistrictLayout, 'form' | 'halfW' | 'halfD'>,
  seed: number,
  count: number,
  avoid: Footprint[],
  margin = 1.2,
  separate = 0
): Array<{ x: number; z: number }> {
  const rand = rng(seed)
  const out: Array<{ x: number; z: number }> = []
  for (let tries = 0; tries < count * 60 && out.length < count; tries += 1) {
    const x = (rand() * 2 - 1) * Math.max(0.5, layout.halfW - 1)
    const z = (rand() * 2 - 1) * Math.max(0.5, layout.halfD - 1)
    if (outlineDistance(layout.form, layout.halfW, layout.halfD, x, z) > -1) continue
    const clear = avoid.every(
      (f) => Math.abs(x - f.x) > f.hw + margin || Math.abs(z - f.z) > f.hd + margin
    )
    if (!clear) continue
    if (separate > 0 && out.some((p) => Math.hypot(x - p.x, z - p.z) < separate)) continue
    out.push({ x, z })
  }
  return out
}

/** Rejection-sampled points inside radius, clear of footprints. */
export function scatterInRadius(
  radius: number,
  seed: number,
  count: number,
  avoid: Footprint[],
  margin = 1.2,
  rMin = 2
): Array<{ x: number; z: number }> {
  const rand = rng(seed)
  const out: Array<{ x: number; z: number }> = []
  for (let tries = 0; tries < count * 40 && out.length < count; tries += 1) {
    const a = rand() * Math.PI * 2
    const r = rMin + Math.sqrt(rand()) * Math.max(0.5, radius - 1.5 - rMin)
    const x = Math.cos(a) * r
    const z = Math.sin(a) * r
    const clear = avoid.every(
      (f) => Math.abs(x - f.x) > f.hw + margin || Math.abs(z - f.z) > f.hd + margin
    )
    if (clear) out.push({ x, z })
  }
  return out
}

/** Merge plain boxes into one scenery mesh (caller supplies material). */
export function mergeBoxes(parts: Array<{ w: number; h: number; d: number; x: number; y: number; z: number; ry?: number }>): THREE.BufferGeometry {
  const geos = parts.map((p) => {
    const g = new THREE.BoxGeometry(Math.max(0.02, p.w), Math.max(0.02, p.h), Math.max(0.02, p.d))
    if (p.ry !== undefined) g.rotateY(p.ry)
    g.translate(p.x, p.y, p.z)
    return g.toNonIndexed()
  })
  const merged = mergeGeometries(geos, false)
  for (const g of geos) g.dispose()
  return merged ?? new THREE.BufferGeometry()
}

/** Thin additive paving lines: rings, paths. */
export function pavingMaterial(palette: AtlasPalette, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: lin(palette.ink).multiplyScalar(0.28),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  })
}

/** Tiny warm lamp points. */
export function lampMaterial(palette: AtlasPalette, scale = 1.6): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: lin(palette.amber).multiplyScalar(scale),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
}

export interface PropSpot {
  x: number
  z: number
  hw: number
  hd: number
}

/** Faint edge highlight so dark scenery reads at close range. */
export function outlined(geo: THREE.BufferGeometry, palette: AtlasPalette, opacity = 0.16): THREE.LineSegments {
  const mat = new THREE.LineBasicMaterial({
    color: lin(palette.ink).multiplyScalar(0.5),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
  return new THREE.LineSegments(new THREE.EdgesGeometry(geo, 32), mat)
}
