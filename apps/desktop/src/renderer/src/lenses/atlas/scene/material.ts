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
