import type { StageSize } from './contract'

/* Real perspective maths with no DOM and no WebGL: the stage points its
 * real camera at the rest pose, so settled anchors and the rendered frame
 * agree. Yaw −28° / pitch 36°: a three-quarter view onto two faces. */

export const STAGE_FOV = 30
export const STAGE_YAW = -28
export const STAGE_PITCH = 36

export interface CameraPose {
  target: { x: number; y: number; z: number }
  yaw: number
  pitch: number
  distance: number
}

const DEG = Math.PI / 180
const TAN_HALF = Math.tan((STAGE_FOV / 2) * DEG)

/** World units per CSS pixel at the focus distance. */
export function worldPerPixel(distance: number, h: number): number {
  return (2 * distance * TAN_HALF) / Math.max(1, h)
}

export function rightOf(yaw: number): { x: number; z: number } {
  return { x: Math.cos(yaw * DEG), z: -Math.sin(yaw * DEG) }
}

export interface Projector {
  project: (x: number, y: number, z: number) => { x: number; y: number; visible: boolean; front: boolean }
  /** World-space camera axes: image moves opposite to the target shift. */
  right: { x: number; y: number; z: number }
  up: { x: number; y: number; z: number }
}

export function makeProjector(pose: CameraPose, size: StageSize): Projector {
  const yaw = pose.yaw * DEG
  const pitch = pose.pitch * DEG
  const pos = {
    x: pose.target.x + pose.distance * Math.sin(yaw) * Math.cos(pitch),
    y: pose.target.y + pose.distance * Math.sin(pitch),
    z: pose.target.z + pose.distance * Math.cos(yaw) * Math.cos(pitch)
  }
  const len = Math.hypot(pose.target.x - pos.x, pose.target.y - pos.y, pose.target.z - pos.z)
  const f = {
    x: (pose.target.x - pos.x) / len,
    y: (pose.target.y - pos.y) / len,
    z: (pose.target.z - pos.z) / len
  }
  // r = f × up, u = r × f
  const r = { x: -f.z, y: 0, z: f.x }
  const rLen = Math.hypot(r.x, r.z) || 1
  r.x /= rLen
  r.z /= rLen
  const u = {
    x: r.y * f.z - r.z * f.y,
    y: r.z * f.x - r.x * f.z,
    z: r.x * f.y - r.y * f.x
  }
  const tanV = TAN_HALF
  const tanH = tanV * (size.w / Math.max(1, size.h))
  return {
    right: r,
    up: u,
    project: (x: number, y: number, z: number) => {
      const vx = x - pos.x
      const vy = y - pos.y
      const vz = z - pos.z
      const zc = vx * f.x + vy * f.y + vz * f.z
      if (zc <= 0.1) return { x: -100, y: -100, visible: false, front: false }
      const xc = vx * r.x + vy * r.y + vz * r.z
      const yc = vx * u.x + vy * u.y + vz * u.z
      const nx = xc / (zc * tanH)
      const ny = yc / (zc * tanV)
      // Visible means on the stage: the overlay trusts this to lay out.
      const visible = nx > -1 && nx < 1 && ny > -1 && ny < 1
      return {
        x: (nx * 0.5 + 0.5) * size.w,
        y: (1 - (ny * 0.5 + 0.5)) * size.h,
        visible,
        front: true
      }
    }
  }
}

export interface FitMargins {
  left: number
  right: number
  top: number
  bottom: number
}

function insideMargins(
  projector: Projector,
  size: StageSize,
  margins: FitMargins,
  x: number,
  y: number,
  z: number
): boolean {
  const projected = projector.project(x, y, z)
  if (!projected.visible) return false
  return (
    projected.x >= margins.left &&
    projected.x <= size.w - margins.right &&
    projected.y >= margins.top &&
    projected.y <= size.h - margins.bottom
  )
}

/** Smallest distance keeping every point inside the pixel margins —
 * the fit search behind every view, so framing never guesses. */
export function fitPoints(
  points: Array<[number, number, number]>,
  target: { x: number; y: number; z: number },
  size: StageSize,
  margins: FitMargins,
  lo: number,
  hi: number
): number {
  let low = lo
  let high = hi
  for (let i = 0; i < 24; i += 1) {
    const mid = (low + high) / 2
    const projector = makeProjector({ target, yaw: STAGE_YAW, pitch: STAGE_PITCH, distance: mid }, size)
    const ok = points.every(([x, y, z]) => insideMargins(projector, size, margins, x, y, z))
    if (ok) high = mid
    else low = mid
  }
  return Math.min(hi, high)
}

/* Project one world point for tests: real projection, no WebGL. */
export function projectAnchor(
  pose: CameraPose,
  size: StageSize,
  x: number,
  y: number,
  z: number
): { x: number; y: number; visible: boolean } {
  return makeProjector(pose, size).project(x, y, z)
}

/** Apply a pose to a camera-like (three camera or the projector above). */
export function posePosition(pose: CameraPose): { x: number; y: number; z: number } {
  const yaw = pose.yaw * DEG
  const pitch = pose.pitch * DEG
  return {
    x: pose.target.x + pose.distance * Math.sin(yaw) * Math.cos(pitch),
    y: pose.target.y + pose.distance * Math.sin(pitch),
    z: pose.target.z + pose.distance * Math.cos(yaw) * Math.cos(pitch)
  }
}
