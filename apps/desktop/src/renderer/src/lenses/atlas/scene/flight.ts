import { ATLAS_FALLBACK_SIZE, type SceneView, type StageSize } from './contract'
import type { CameraPose } from './cameraRig'

/* Camera flight: a critically damped spring (~900ms) toward the rest pose
 * for the current view. Drag orbit (±35° yaw, 25–50° pitch) and wheel zoom
 * move the camera directly, 1:1 with the input — the spring only carries
 * view changes. At rest a barely-there drift and small pointer parallax
 * keep the hologram alive; parallax holds still while dragging. Reduced
 * motion cuts the flight. */

export interface Flight {
  /** Steer at a new view (resets orbit offsets and zoom). */
  setGoal: (view: SceneView, size: StageSize) => void
  /** Advance the spring one frame and return the camera pose. */
  frame: (dt: number, t: number) => CameraPose
  dispose: () => void
}

const K = 22
const C = 2 * Math.sqrt(K)

type Axis = 'yaw' | 'pitch' | 'distance' | 'tx' | 'ty' | 'tz'

/** Rest poses are pure in the framing (district, part, inset, size): a
 * hover only changes the chain, so an unchanged pose means the camera
 * already flies where it should — keep the user's orbit and zoom. */
function posesEqual(a: CameraPose, b: CameraPose): boolean {
  return (
    a.yaw === b.yaw &&
    a.pitch === b.pitch &&
    a.distance === b.distance &&
    a.target.x === b.target.x &&
    a.target.y === b.target.y &&
    a.target.z === b.target.z
  )
}

export function createFlight(opts: {
  canvas: HTMLCanvasElement
  initial: CameraPose
  reduced: () => boolean
  restPoseFor: (view: SceneView, size: StageSize) => CameraPose
}): Flight {
  const first = opts.initial
  const current = {
    yaw: first.yaw,
    pitch: first.pitch,
    distance: first.distance,
    tx: first.target.x,
    ty: first.target.y,
    tz: first.target.z
  }
  const vel = { yaw: 0, pitch: 0, distance: 0, tx: 0, ty: 0, tz: 0 }
  let goal: CameraPose = first
  let goalYawOff = 0
  let goalPitchOff = 0
  let zoomMul = 1
  const parallax = { x: 0, y: 0 }

  const snapTo = (pose: CameraPose): void => {
    goal = pose
    current.yaw = pose.yaw
    current.pitch = pose.pitch
    current.distance = pose.distance
    current.tx = pose.target.x
    current.ty = pose.target.y
    current.tz = pose.target.z
    vel.yaw = vel.pitch = vel.distance = vel.tx = vel.ty = vel.tz = 0
  }
  const pitchFor = (off: number): number => Math.min(50, Math.max(25, goal.pitch + off))
  let lastPointer: { x: number; y: number } | null = null
  const onPointerDown = (event: PointerEvent): void => {
    lastPointer = { x: event.clientX, y: event.clientY }
  }
  const onPointerMove = (event: PointerEvent): void => {
    const rect = opts.canvas.getBoundingClientRect()
    if (rect.width > 0 && lastPointer === null) {
      parallax.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      parallax.y = ((event.clientY - rect.top) / rect.height) * 2 - 1
    }
    if (lastPointer === null) return
    const dx = event.clientX - lastPointer.x
    const dy = event.clientY - lastPointer.y
    if (Math.hypot(dx, dy) < 2) return
    lastPointer = { x: event.clientX, y: event.clientY }
    // Grab the table: dragging right turns the city right, so the camera
    // orbits the other way (yaw grows toward +x). The same step lands on
    // the camera now, not through the spring, so the city follows the hand.
    const yawTo = Math.min(35, Math.max(-35, goalYawOff - dx * 0.12))
    const pitchTo = Math.min(14, Math.max(-11, goalPitchOff + dy * 0.1))
    current.yaw += yawTo - goalYawOff
    current.pitch += pitchFor(pitchTo) - pitchFor(goalPitchOff)
    goalYawOff = yawTo
    goalPitchOff = pitchTo
  }
  const onPointerUp = (): void => {
    lastPointer = null
  }
  const onWheel = (event: WheelEvent): void => {
    event.preventDefault()
    const next = Math.min(1.6, Math.max(0.6, zoomMul * (1 + event.deltaY * 0.001)))
    current.distance *= next / zoomMul
    zoomMul = next
  }
  opts.canvas.addEventListener('pointerdown', onPointerDown)
  opts.canvas.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  opts.canvas.addEventListener('wheel', onWheel, { passive: false })

  return {
    setGoal: (view, size) => {
      const pose = opts.restPoseFor(view, size.w > 0 ? size : ATLAS_FALLBACK_SIZE)
      if (posesEqual(pose, goal)) return
      goalYawOff = 0
      goalPitchOff = 0
      zoomMul = 1
      if (opts.reduced()) snapTo(pose)
      else goal = pose
    },
    frame: (dt, t) => {
      const integrate = (key: Axis, target: number): void => {
        const acc = (target - current[key]) * K - vel[key] * C
        vel[key] += acc * dt
        current[key] += vel[key] * dt
      }
      integrate('yaw', goal.yaw + goalYawOff)
      integrate('pitch', pitchFor(goalPitchOff))
      integrate('distance', goal.distance * zoomMul)
      integrate('tx', goal.target.x)
      integrate('ty', goal.target.y)
      integrate('tz', goal.target.z)
      const reduced = opts.reduced()
      const drift = reduced ? 0 : 0.8 * Math.sin((t * 2 * Math.PI) / 20)
      return {
        target: { x: current.tx, y: current.ty, z: current.tz },
        yaw: current.yaw + drift + (reduced ? 0 : parallax.x * 1.5),
        pitch: current.pitch + (reduced ? 0 : -parallax.y * 1.0),
        distance: current.distance
      }
    },
    dispose: () => {
      opts.canvas.removeEventListener('pointerdown', onPointerDown)
      opts.canvas.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      opts.canvas.removeEventListener('wheel', onWheel)
    }
  }
}
