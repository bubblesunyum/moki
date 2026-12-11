import * as THREE from 'three'
import type { AtlasPalette } from './palette'

/* Drifting pollen and firefly motes: one additive Points cloud over the
 * table, warm sun with a breath of cyan and leaf. Positions drift on
 * slow sines on the CPU — a hundred points, trivial per frame. The city
 * freezes the clock under reduced motion, so the air holds still. */

export interface Motes {
  points: THREE.Points
  /** Advance the drift; pass a frozen time to hold still. */
  update: (t: number) => void
}

function spriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 32
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.4, 'rgba(255,255,255,0.4)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 32, 32)
  }
  return new THREE.CanvasTexture(canvas)
}

function hash(i: number, salt: number): number {
  const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453
  return s - Math.floor(s)
}

export function buildMotes(palette: AtlasPalette): Motes {
  const count = 130
  const base = new Float32Array(count * 3)
  const phase = new Float32Array(count)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const warm = palette.sun.clone()
  const cool = palette.cyan.clone()
  const green = palette.leaf.clone()
  const tmp = new THREE.Color()
  for (let i = 0; i < count; i += 1) {
    const r = 12 + hash(i, 1) * 88
    const a = hash(i, 2) * Math.PI * 2
    base[i * 3] = Math.cos(a) * r
    base[i * 3 + 1] = 1.5 + hash(i, 3) * 11
    base[i * 3 + 2] = Math.sin(a) * r
    phase[i] = hash(i, 4) * Math.PI * 2
    const pick = hash(i, 5)
    if (pick < 0.6) tmp.copy(warm)
    else if (pick < 0.8) tmp.copy(cool)
    else tmp.copy(green)
    colors[i * 3] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
  }
  positions.set(base)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mat = new THREE.PointsMaterial({
    size: 0.9,
    map: spriteTexture(),
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    sizeAttenuation: true
  })
  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  return {
    points,
    update: (t: number) => {
      const pos = geo.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < count; i += 1) {
        const p = phase[i]
        pos.setXYZ(
          i,
          base[i * 3] + Math.sin(t * 0.12 + p) * 2.2,
          base[i * 3 + 1] + Math.sin(t * 0.2 + p * 1.7) * 0.9,
          base[i * 3 + 2] + Math.cos(t * 0.1 + p) * 2.2
        )
      }
      pos.needsUpdate = true
    }
  }
}
