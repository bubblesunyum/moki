import { describe, expect, it } from 'vitest'
import { createFlight } from './flight'
import type { SceneView, StageSize } from './contract'
import type { CameraPose } from './projection'

/* Hovering (chain-only view changes) must not reset the camera: the goal
 * depends only on district, part, inset and size, so an unchanged rest
 * pose keeps the user's orbit and zoom. */

const SIZE: StageSize = { w: 1000, h: 700 }

const POSE_A: CameraPose = { target: { x: 0, y: 6, z: 0 }, yaw: -28, pitch: 36, distance: 120 }
const POSE_B: CameraPose = { target: { x: 40, y: 6, z: 20 }, yaw: -28, pitch: 36, distance: 80 }

const VIEW_TOP: SceneView = { district: null, part: null, chain: null, insetRight: 0 }
const VIEW_HOVER: SceneView = { ...VIEW_TOP, chain: new Set(['part-1']) }
const VIEW_DISTRICT: SceneView = { district: 'Product', part: null, chain: null, insetRight: 0 }

function setup() {
  const canvas = document.createElement('canvas')
  const flight = createFlight({
    canvas,
    initial: POSE_A,
    reduced: () => true,
    // Chain never reaches the pose: equal framing, equal pose.
    restPoseFor: (view) => {
      const base = view.district === null ? POSE_A : POSE_B
      return { ...base, target: { ...base.target } }
    }
  })
  return { canvas, flight }
}

function drag(canvas: HTMLCanvasElement, dx: number): void {
  canvas.dispatchEvent(
    new window.PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerId: 1, isPrimary: true })
  )
  canvas.dispatchEvent(
    new window.PointerEvent('pointermove', { bubbles: true, button: 0, clientX: 10 + dx, clientY: 10, pointerId: 1, isPrimary: true })
  )
  window.dispatchEvent(new window.PointerEvent('pointerup', { bubbles: true, pointerId: 1, isPrimary: true }))
}

function zoom(canvas: HTMLCanvasElement, deltaY: number): void {
  canvas.dispatchEvent(new window.WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
}

function settle(flight: { frame: (dt: number, t: number) => CameraPose }): CameraPose {
  let pose: CameraPose = POSE_A
  for (let i = 0; i < 400; i += 1) pose = flight.frame(0.016, i * 0.016)
  return pose
}

describe('createFlight', () => {
  it('moves the camera 1:1 with a drag on the very next frame, no easing', () => {
    const { canvas, flight } = setup()
    const rest = flight.frame(0.016, 0).yaw
    drag(canvas, 100)
    // 0.12° per pixel, applied at once: no spring lag behind the hand.
    expect(flight.frame(0.016, 0.016).yaw).toBeCloseTo(rest - 12, 1)
  })

  it('keeps the orbit across a chain-only change', () => {
    const { canvas, flight } = setup()
    drag(canvas, 100)
    const before = settle(flight).yaw
    // A 100px drag right turns the city right: the camera orbits −12° off
    // the −28° rest yaw.
    expect(before).toBeCloseTo(-40, 0)
    flight.setGoal(VIEW_HOVER, SIZE)
    const after = settle(flight).yaw
    expect(after).toBeCloseTo(before, 1)
  })

  it('keeps the zoom across a chain-only change', () => {
    const { canvas, flight } = setup()
    zoom(canvas, 200)
    const zoomed = settle(flight).distance
    expect(zoomed).toBeGreaterThan(POSE_A.distance + 1)
    flight.setGoal(VIEW_HOVER, SIZE)
    expect(settle(flight).distance).toBeCloseTo(zoomed, 1)
  })

  it('resets orbit and zoom on a real framing change', () => {
    const { canvas, flight } = setup()
    drag(canvas, 100)
    zoom(canvas, -100)
    const moved = settle(flight)
    expect(moved.distance).toBeLessThan(POSE_A.distance - 1)
    flight.setGoal(VIEW_DISTRICT, SIZE)
    const reset = settle(flight)
    expect(reset.yaw).toBeCloseTo(POSE_B.yaw, 0)
    expect(reset.distance).toBeCloseTo(POSE_B.distance, 0)
    expect(reset.target.x).toBeCloseTo(POSE_B.target.x, 1)
  })
})
