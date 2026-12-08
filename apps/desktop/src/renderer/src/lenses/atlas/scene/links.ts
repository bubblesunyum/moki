import * as THREE from 'three'
import type { AtlasPalette } from './palette'
import { partFoot, type PlacedBuilding } from './layout'

/* Dependency arcs: 1–1.5px lines of light rising between rooftops with a
 * soft gradient and a short travelling pulse. Only the open district's
 * parts and the hovered chain light up; the rest stays quiet. */

export interface PartLink {
  from: string
  to: string
}

export interface LinkNetwork {
  group: THREE.Group
  /** Show arcs for these part-level links. */
  set: (links: PartLink[], byId: Map<string, PlacedBuilding>, visible: (id: string) => boolean) => void
  update: (time: number) => void
  dispose: () => void
}

function arcCurve(a: PlacedBuilding, b: PlacedBuilding): THREE.QuadraticBezierCurve3 {
  const start = new THREE.Vector3(a.x, partFoot() + a.h + 0.8, a.z)
  const end = new THREE.Vector3(b.x, partFoot() + b.h + 0.8, b.z)
  const mid = start.clone().add(end).multiplyScalar(0.5)
  // ~25% of the span, capped so arcs stay below the callout band.
  const span = start.distanceTo(end)
  mid.y = Math.max(start.y, end.y) + Math.min(span * 0.25, 8)
  return new THREE.QuadraticBezierCurve3(start, mid, end)
}

let arcTexture: THREE.CanvasTexture | null = null

function arcTextureShared(): THREE.CanvasTexture {
  if (arcTexture !== null) return arcTexture
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 4
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    const gradient = ctx.createLinearGradient(0, 0, 64, 0)
    gradient.addColorStop(0, 'rgba(255,255,255,0)')
    gradient.addColorStop(0.25, 'rgba(255,255,255,0.7)')
    gradient.addColorStop(0.75, 'rgba(255,255,255,0.7)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 64, 4)
  }
  arcTexture = new THREE.CanvasTexture(canvas)
  return arcTexture
}

/** Violet-to-cyan gradient along the tube, from → to. */
function paintGradient(geo: THREE.BufferGeometry, palette: AtlasPalette): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute
  const colors = new Float32Array(uv.count * 3)
  const from = palette.violet.clone()
  const to = palette.cyan.clone()
  const tmp = new THREE.Color()
  for (let i = 0; i < uv.count; i += 1) {
    tmp.copy(from).lerp(to, uv.getX(i))
    colors[i * 3] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

export function disposeLinksShared(): void {
  arcTexture?.dispose()
  arcTexture = null
}

export function buildLinks(parent: THREE.Group, palette: AtlasPalette): LinkNetwork {
  const group = new THREE.Group()
  parent.add(group)
  const arcMat = new THREE.MeshBasicMaterial({
    map: arcTextureShared(),
    vertexColors: true,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
  const arcFrom = palette.violet.clone()
  const arcTo = palette.cyan.clone()
  const beadAt = (t: number, target: THREE.Color): THREE.Color => target.copy(arcFrom).lerp(arcTo, t)
  const pulses: Array<{ curve: THREE.QuadraticBezierCurve3; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; speed: number }> = []
  const arcGeos: THREE.BufferGeometry[] = []
  const beadGeo = new THREE.SphereGeometry(0.1, 12, 8)
  const tmpColor = new THREE.Color()

  const clear = (): void => {
    while (group.children.length > 0) {
      const child = group.children[0]
      group.remove(child)
    }
    for (const geo of arcGeos) geo.dispose()
    arcGeos.length = 0
    for (const pulse of pulses) pulse.mat.dispose()
    pulses.length = 0
  }

  return {
    group,
    set: (links, byId, visible) => {
      clear()
      const shown = links.filter((link) => {
        const a = byId.get(link.from)
        const b = byId.get(link.to)
        return a !== undefined && b !== undefined && visible(a.id) && visible(b.id)
      }).slice(0, 40)
      for (const link of shown) {
        const a = byId.get(link.from) as PlacedBuilding
        const b = byId.get(link.to) as PlacedBuilding
        const curve = arcCurve(a, b)
        // Hairline tube with a violet-to-cyan gradient along its length.
        const geo = new THREE.TubeGeometry(curve, 24, 0.035, 5, false)
        arcGeos.push(geo)
        paintGradient(geo, palette)
        group.add(new THREE.Mesh(geo, arcMat))
        // A small soft bead in the arc's own colour — no fat white pulse.
        const mat = new THREE.MeshBasicMaterial({
          color: beadAt(0, new THREE.Color()),
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
        const bead = new THREE.Mesh(beadGeo, mat)
        group.add(bead)
        pulses.push({ curve, mesh: bead, mat, speed: 0.3 })
      }
    },
    update: (time: number) => {
      for (const pulse of pulses) {
        const t = (time * pulse.speed) % 1
        pulse.mesh.position.copy(pulse.curve.getPoint(t))
        pulse.mat.color.copy(beadAt(t, tmpColor))
        const s = 1 + 0.25 * Math.sin(time * 3 + t * 6.28)
        pulse.mesh.scale.setScalar(s)
      }
    },
    dispose: () => {
      clear()
      beadGeo.dispose()
      parent.remove(group)
      arcMat.dispose()
      disposeLinksShared()
    }
  }
}
