import * as THREE from 'three'
import type { AtlasPalette } from '../palette'
import { makeHoloMaterial, makeShellMaterial, statusMain, sceneryDark, lin } from './facade'
import { planCircleAt, planRectAt, type PlanVolume } from './massing'
import type { AtlasBucket } from '../../atlasModel'

/* The hologram half of a building: feature edges of the same massing above
 * the cut at hologram strength, per-volume floor loops following each
 * volume's own plan, a fresnel shell, and the same edges below the cut at
 * a whisper so corners read. Level 0 is edges only, neutral and fainter,
 * over a survey-marked lot with fine hatching. */

/** Split massing feature edges into above-cut and below-cut line sets. */
export function splitEdges(
  massing: THREE.BufferGeometry,
  cutY: number,
  angle = 28
): { above: THREE.BufferGeometry | null; below: THREE.BufferGeometry | null } {
  const edges = new THREE.EdgesGeometry(massing, angle)
  const pos = edges.getAttribute('position')
  const above: number[] = []
  const below: number[] = []
  const push = (target: number[], ax: number, ay: number, az: number, bx: number, by: number, bz: number): void => {
    target.push(ax, ay, az, bx, by, bz)
  }
  for (let i = 0; i < pos.count; i += 2) {
    const ax = pos.getX(i)
    const ay = pos.getY(i)
    const az = pos.getZ(i)
    const bx = pos.getX(i + 1)
    const by = pos.getY(i + 1)
    const bz = pos.getZ(i + 1)
    const aAbove = ay > cutY + 0.02
    const bAbove = by > cutY + 0.02
    if (aAbove && bAbove) {
      push(above, ax, ay, az, bx, by, bz)
    } else if (!aAbove && !bAbove) {
      push(below, ax, ay, az, bx, by, bz)
    } else {
      // Straddles the cut: split it exactly so no line crosses the section.
      const t = (cutY - ay) / (by - ay)
      const cx = ax + (bx - ax) * t
      const cz = az + (bz - az) * t
      if (aAbove) {
        push(above, cx, cutY, cz, ax, ay, az)
        push(below, cx, cutY, cz, bx, by, bz)
      } else {
        push(below, cx, cutY, cz, ax, ay, az)
        push(above, cx, cutY, cz, bx, by, bz)
      }
    }
  }
  edges.dispose()
  const toGeo = (data: number[]): THREE.BufferGeometry | null => {
    if (data.length === 0) return null
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data), 3))
    return geo
  }
  return { above: toGeo(above), below: toGeo(below) }
}

/** Faint floor loops above the cut, one per volume's own plan — the
 * unbuilt floors' ghost. Never the bounding box. */
export function floorLines(plans: PlanVolume[], cutY: number, step = 1.24): THREE.BufferGeometry | null {
  const pts: number[] = []
  for (const plan of plans) {
    const from = Math.max(plan.y0 + 0.2, cutY + 0.3)
    for (let y = Math.ceil(from / step) * step; y < plan.y1 - 0.1; y += step) {
      if (plan.shape === 'rect') {
        const { cx, cz, hx, hz } = planRectAt(plan, y)
        pts.push(
          cx - hx, y, cz - hz, cx + hx, y, cz - hz,
          cx + hx, y, cz - hz, cx + hx, y, cz + hz,
          cx + hx, y, cz + hz, cx - hx, y, cz + hz,
          cx - hx, y, cz + hz, cx - hx, y, cz - hz
        )
      } else {
        const { cx, cz, rx, rz } = planCircleAt(plan, y)
        const seg = 20
        for (let i = 0; i < seg; i += 1) {
          const a0 = (i / seg) * Math.PI * 2
          const a1 = ((i + 1) / seg) * Math.PI * 2
          pts.push(cx + Math.cos(a0) * rx, y, cz + Math.sin(a0) * rz, cx + Math.cos(a1) * rx, y, cz + Math.sin(a1) * rz)
        }
      }
    }
  }
  if (pts.length === 0) return null
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
  return geo
}

/** Survey brackets: thin 1px corner Ls marking an unstarted lot. */
export function surveyBrackets(w: number, d: number): THREE.BufferGeometry {
  const pts: number[] = []
  const y = 0.06
  const arm = 1.1
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as Array<[number, number]>) {
    const cx = (sx * w) / 2
    const cz = (sz * d) / 2
    pts.push(cx, y, cz, cx - sx * arm, y, cz, cx, y, cz, cx, y, cz - sz * arm)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
  return geo
}

/** Fine diagonal hatching across an unstarted lot, ~5% strength. */
export function surveyHatch(w: number, d: number): THREE.BufferGeometry {
  const pts: number[] = []
  const y = 0.05
  const hw = w / 2 - 0.4
  const hd = d / 2 - 0.4
  // Lines z = x + c clipped to the rect, every 0.9 units.
  for (let c = -hw - hd; c <= hw + hd; c += 0.9) {
    const x0 = Math.max(-hw, -hd - c)
    const x1 = Math.min(hw, hd - c)
    if (x1 - x0 < 0.4) continue
    pts.push(x0, y, x0 + c, x1, y, x1 + c)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
  return geo
}

/* Camera-facing beacon: a dot sprite (hot core + soft halo) and a vertical
 * gradient strip. Shared 64px canvas textures, one billboard each. */

let dotTexture: THREE.CanvasTexture | null = null
let stripTexture: THREE.CanvasTexture | null = null

function beaconDotTexture(): THREE.CanvasTexture {
  if (dotTexture !== null) return dotTexture
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.1, 'rgba(255,255,255,0.9)')
    g.addColorStop(0.25, 'rgba(255,255,255,0.28)')
    g.addColorStop(0.5, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
  }
  dotTexture = new THREE.CanvasTexture(canvas)
  return dotTexture
}

function beaconStripTexture(): THREE.CanvasTexture {
  if (stripTexture !== null) return stripTexture
  const canvas = document.createElement('canvas')
  canvas.width = 8
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    // Fades out at BOTH ends so the strip dissolves into the glow instead
    // of ending in a hard square at its foot.
    const g = ctx.createLinearGradient(0, 64, 0, 0)
    g.addColorStop(0, 'rgba(255,255,255,0)')
    g.addColorStop(0.3, 'rgba(255,255,255,0.75)')
    g.addColorStop(0.65, 'rgba(255,255,255,0.28)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 8, 64)
  }
  stripTexture = new THREE.CanvasTexture(canvas)
  return stripTexture
}

/** Billboard a plane to the camera every frame. */
function billboard(mesh: THREE.Mesh): void {
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    mesh.quaternion.copy(camera.quaternion)
  }
}

/** Hot core ~0.25 units, soft halo ~1.2. Built at full strength; the dim
 * registry in city.ts scales opacity from the first frame. */
export function makeBeaconDot(amber: THREE.Color): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    map: beaconDotTexture(),
    color: lin(amber).multiplyScalar(1.8),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), mat)
  mesh.userData.beacon = true
  billboard(mesh)
  return mesh
}

/** Vertical gradient strip ~0.25 wide, fading over 0.6*h capped at 10.
 * Built at full strength; the dim registry scales it. */
export function makeBeaconStrip(amber: THREE.Color, h: number): THREE.Mesh {
  const height = Math.min(10, 0.6 * h)
  const mat = new THREE.MeshBasicMaterial({
    map: beaconStripTexture(),
    color: lin(amber).multiplyScalar(0.9),
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  })
  const geo = new THREE.PlaneGeometry(0.25, height)
  geo.translate(0, height / 2, 0)
  const mesh = new THREE.Mesh(geo, mat)
  mesh.userData.beacon = true
  billboard(mesh)
  return mesh
}

export interface HoloSet {
  owned: THREE.Material[]
}

/** Full-strength hologram for a started building, neutral + faint for L0.
 * Nothing here is pre-dimmed: city.ts records these values as the base and
 * applies the district dim itself, from the first frame. */
export function addHologram(
  group: THREE.Group,
  massing: THREE.BufferGeometry,
  plans: PlanVolume[],
  palette: AtlasPalette,
  bucket: AtlasBucket,
  cutY: number,
  w: number,
  d: number
): HoloSet {
  const owned: THREE.Material[] = []
  const status = statusMain(palette, bucket)
  if (cutY <= 0.001) {
    // Level 0: neutral edges with more detail, hatch, brackets — no pad.
    const neutral = lin(palette.ink).multiplyScalar(0.55)
    const edges = new THREE.EdgesGeometry(massing, 18)
    const mat = makeHoloMaterial(neutral, 0.28)
    owned.push(mat)
    group.add(new THREE.LineSegments(edges, mat))
    const hatchMat = makeHoloMaterial(neutral, 0.08)
    owned.push(hatchMat)
    group.add(new THREE.LineSegments(surveyHatch(w, d), hatchMat))
    const brackets = makeHoloMaterial(sceneryDark(palette).add(lin(palette.ink).multiplyScalar(0.3)), 0.55)
    owned.push(brackets)
    group.add(new THREE.LineSegments(surveyBrackets(w, d), brackets))
    return { owned }
  }
  const { above, below } = splitEdges(massing, cutY)
  if (above !== null) {
    const mat = makeHoloMaterial(status, 0.42)
    owned.push(mat)
    group.add(new THREE.LineSegments(above, mat))
    const floors = floorLines(plans, cutY)
    if (floors !== null) {
      const fmat = makeHoloMaterial(status, 0.1)
      owned.push(fmat)
      group.add(new THREE.LineSegments(floors, fmat))
    }
  }
  if (below !== null) {
    const mat = makeHoloMaterial(status, 0.12)
    owned.push(mat)
    group.add(new THREE.LineSegments(below, mat))
  }
  const shell = makeShellMaterial(status)
  owned.push(shell)
  const shellMesh = new THREE.Mesh(massing, shell)
  shellMesh.renderOrder = 2
  group.add(shellMesh)
  return { owned }
}

export function clearBeaconCache(): void {
  dotTexture?.dispose()
  stripTexture?.dispose()
  dotTexture = null
  stripTexture = null
}
