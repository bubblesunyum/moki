import * as THREE from 'three'
import { clearBeaconCache } from './architecture/hologram'

/* Shared scene materials that live outside any one building: the soft
 * contact darkening every massing stands on. Per-building glass lives in
 * architecture/facade so the window grid, cut and hologram share one place.
 * All colour is born in facade.ts from the palette — no hex here. */

let contactTexture: THREE.CanvasTexture | null = null

/** Soft contact darkening at a building's feet. */
export function contactTextureShared(): THREE.CanvasTexture {
  if (contactTexture !== null) return contactTexture
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    const gradient = ctx.createRadialGradient(32, 32, 4, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(0,0,0,0.62)')
    gradient.addColorStop(0.55, 'rgba(0,0,0,0.28)')
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 64, 64)
  }
  contactTexture = new THREE.CanvasTexture(canvas)
  return contactTexture
}

export function disposeShared(): void {
  clearBeaconCache()
  contactTexture?.dispose()
  contactTexture = null
}

/** Deep dispose for a city subtree. Line2 unregisters itself; meshes free
 * geometry; materials free their textures first (every *Map slot) and
 * then themselves; InstancedMesh also frees its instance buffers. */
export function disposeObjectTree(root: THREE.Object3D, skips: Set<THREE.Material> = new Set()): void {
  root.traverse((node) => {
    const line = node as unknown as { isLine2?: boolean; dispose?: () => void }
    if (line.isLine2 === true && typeof line.dispose === 'function') {
      line.dispose()
      return
    }
    const mesh = node as THREE.Mesh
    const points = node as THREE.Points
    if (mesh.isMesh !== true && points.isPoints !== true && (node as THREE.LineSegments).isLineSegments !== true) return
    const inst = node as unknown as { isInstancedMesh?: boolean; dispose?: () => void }
    if (inst.isInstancedMesh === true && typeof inst.dispose === 'function') inst.dispose()
    const geo = (mesh.geometry ?? points.geometry) as THREE.BufferGeometry | undefined
    if (geo !== undefined) geo.dispose()
    const holder = node as THREE.Mesh | THREE.Points | THREE.LineSegments
    const materials = Array.isArray(holder.material) ? holder.material : [holder.material]
    for (const mat of materials) {
      if (mat === null || mat === undefined || skips.has(mat)) continue
      const rec = mat as unknown as Record<string, unknown>
      for (const key of Object.keys(rec)) {
        if (key !== 'map' && !key.endsWith('Map')) continue
        const tex = rec[key] as { dispose?: () => void } | null | undefined
        if (tex !== null && tex !== undefined && typeof tex.dispose === 'function') tex.dispose()
      }
      mat.dispose()
    }
  })
}
