import type { AnchorFeed, AnchorMap, ScreenAnchor } from './contract'
import { districtKey, partKey } from './contract'
import { partFoot, partTop, type DistrictLayout } from './layout'

/* The anchor sink the stage publishes into: the overlay moves DOM nodes
 * from the latest map directly, never through React state. Synchronous
 * and allocation-free on subscribe; publish swaps one reference. */

export interface AnchorSink extends AnchorFeed {
  publish: (map: AnchorMap) => void
}

const EMPTY: AnchorMap = new Map()

export function createAnchorFeed(): AnchorSink {
  let current: AnchorMap = EMPTY
  const listeners = new Set<(anchors: AnchorMap) => void>()
  return {
    current: () => current,
    subscribe: (listener: (anchors: AnchorMap) => void) => {
      listeners.add(listener)
      listener(current)
      return () => {
        listeners.delete(listener)
      }
    },
    publish: (map: AnchorMap) => {
      current = map
      for (const listener of listeners) listener(map)
    }
  }
}

/* One walk for settled and live anchors, parameterised by the projection:
 * the world walk (districts, then every part's tip and base) is identical,
 * only the projection and the pixel/front test differ. Foot and tip use
 * the same shared functions as the camera rig. */

/** A projected point: stage pixels, in front, and fully on stage. */
export interface ScreenPoint {
  x: number
  y: number
  /** In front of the camera (the foot may dangle off stage). */
  front: boolean
  /** Inside the stage bounds (the overlay trusts this to lay out). */
  onStage: boolean
}

export function walkAnchors<P>(
  layouts: DistrictLayout[],
  project: (x: number, y: number, z: number) => P,
  toScreen: (p: P) => ScreenPoint
): AnchorMap {
  const map = new Map<string, ScreenAnchor>()
  for (const layout of layouts) {
    const top = toScreen(project(layout.center.x, layout.apex, layout.center.z))
    const foot = toScreen(project(layout.center.x, partFoot(), layout.center.z))
    map.set(districtKey(layout.name), {
      x: top.x,
      y: top.y,
      groundX: foot.x,
      groundY: foot.y,
      visible: top.onStage && foot.front
    })
    for (const b of layout.buildings) {
      const tip = toScreen(project(b.x, partTop(b), b.z))
      const base = toScreen(project(b.x, partFoot(), b.z))
      map.set(partKey(b.id), {
        x: tip.x,
        y: tip.y,
        groundX: base.x,
        groundY: base.y,
        visible: tip.onStage && base.front
      })
    }
  }
  return map
}

/* Live anchors from the running camera, published every frame. Layouts
 * carry world positions, so this is pure projection — no scene handles. */
export function publishLiveAnchors(
  sink: AnchorSink,
  project: (x: number, y: number, z: number) => { x: number; y: number; z: number },
  layouts: DistrictLayout[],
  w: number,
  h: number
): void {
  const toPx = (nx: number, ny: number): [number, number] => [
    (nx * 0.5 + 0.5) * w,
    (1 - (ny * 0.5 + 0.5)) * h
  ]
  sink.publish(
    walkAnchors(layouts, project, (q) => {
      const [x, y] = toPx(q.x, q.y)
      return {
        x,
        y,
        front: q.z < 1,
        onStage: Math.abs(q.x) <= 1 && Math.abs(q.y) <= 1 && q.z < 1
      }
    })
  )
}
