import * as THREE from 'three'
import type { PlacedBuilding } from '../layout'
import { tagKind } from './massing'

/* Skybridges: only between face-adjacent neighbours, axis running
 * perpendicular to both faces, at a height where BOTH sides are solid.
 * Shared by the cluster builder and the placement tests. */

export interface BridgeSpec {
  ai: number
  bi: number
  y: number
}

export function findBridges(buildings: PlacedBuilding[], cuts: number[]): BridgeSpec[] {
  const found: BridgeSpec[] = []
  for (let i = 0; i < buildings.length && found.length < 2; i += 1) {
    for (let j = i + 1; j < buildings.length && found.length < 2; j += 1) {
      if (found.some((f) => f.ai === i || f.bi === i || f.ai === j || f.bi === j)) continue
      const a = buildings[i]
      const b = buildings[j]
      const dx = Math.abs(b.x - a.x) - (a.w + b.w) / 2
      const dz = Math.abs(b.z - a.z) - (a.d + b.d) / 2
      const xAdj = dx > 0.4 && dx < 4 && Math.abs(b.z - a.z) < Math.min(a.d, b.d) / 2
      const zAdj = dz > 0.4 && dz < 4 && Math.abs(b.x - a.x) < Math.min(a.w, b.w) / 2
      if (!xAdj && !zAdj) continue
      const y = Math.min(cuts[i], cuts[j]) * 0.72
      if (y < 2.5 || y + 0.5 > Math.min(cuts[i], cuts[j])) continue
      found.push({ ai: i, bi: j, y })
    }
  }
  return found
}

/** Thin glass bridge between two face-adjacent neighbours, in district
 * space. */
export function bridgeGeometry(
  a: PlacedBuilding,
  b: PlacedBuilding,
  spec: BridgeSpec
): { geo: THREE.BufferGeometry; x: number; y: number; z: number } {
  const alongX = Math.abs(b.z - a.z) < Math.min(a.d, b.d) / 2
  const gap = alongX ? Math.abs(b.x - a.x) - (a.w + b.w) / 2 : Math.abs(b.z - a.z) - (a.d + b.d) / 2
  const len = gap + 0.6
  return {
    geo: tagKind(new THREE.BoxGeometry(alongX ? len : 1.15, 0.55, alongX ? 1.15 : len), 0),
    x: (a.x + b.x) / 2,
    y: spec.y,
    z: (a.z + b.z) / 2
  }
}
