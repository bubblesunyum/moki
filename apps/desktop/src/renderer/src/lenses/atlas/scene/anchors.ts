import type { AnchorFeed, AnchorMap, ScreenAnchor } from './contract'
import { districtKey, partKey } from './contract'
import { partFoot, type DistrictLayout } from './layout'
import { BEACON_LIFT, roofTop } from './architecture/roofline'
import type { DistrictForm } from '../atlasAreas'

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

/* Beacon lift above the roofline (architecture/roofline); the anchor air
 * the camera frames is 2 above (layout.ts partTop). Leaders land on the
 * beacon dot, silhouettes cover the air. */
const BEACON_AIR_ABOVE = 2

function boundsIntersectStage(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  w: number,
  h: number
): boolean {
  return x1 >= 0 && x0 <= w && y1 >= 0 && y0 <= h
}

/* Screen-space bounds over projected points. Points behind the camera
 * project to a fixed off-stage mark and must not stretch the box: a
 * building diving behind the lens never keeps a clamped label pointing
 * top-left. */
interface Bounds {
  x0: number
  y0: number
  x1: number
  y1: number
  front: boolean
  empty: boolean
}

function emptyBounds(): Bounds {
  return { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, front: false, empty: true }
}

function addPoint(bounds: Bounds, p: ScreenPoint): void {
  if (!p.front) return
  if (p.x < bounds.x0) bounds.x0 = p.x
  if (p.y < bounds.y0) bounds.y0 = p.y
  if (p.x > bounds.x1) bounds.x1 = p.x
  if (p.y > bounds.y1) bounds.y1 = p.y
  bounds.front = true
  bounds.empty = false
}

function boundsVisible(bounds: Bounds, size: { w: number; h: number }): boolean {
  return (
    !bounds.empty &&
    bounds.front &&
    boundsIntersectStage(bounds.x0, bounds.y0, bounds.x1, bounds.y1, size.w, size.h)
  )
}

/* One building's screen box: its w x h x d corners, plus the beacon air
 * point when it waits. */
function partBounds<P>(
  b: { x: number; z: number; w: number; d: number; h: number; bucket: string },
  form: DistrictForm,
  project: (x: number, y: number, z: number) => P,
  toScreen: (p: P) => ScreenPoint,
  tipY: number
): Bounds {
  const bounds = emptyBounds()
  const footY = partFoot()
  addPoint(bounds, toScreen(project(b.x, tipY, b.z)))
  addPoint(bounds, toScreen(project(b.x, footY, b.z)))
  for (const ox of [-b.w / 2, b.w / 2]) {
    for (const oz of [-b.d / 2, b.d / 2]) {
      addPoint(bounds, toScreen(project(b.x + ox, footY, b.z + oz)))
      addPoint(bounds, toScreen(project(b.x + ox, footY + roofTop(form, b), b.z + oz)))
    }
  }
  if (b.bucket === 'parked') {
    addPoint(bounds, toScreen(project(b.x, footY + roofTop(form, b) + BEACON_AIR_ABOVE, b.z)))
  }
  return bounds
}

/* A district's plinth footprint on screen: the four foot-level corners.
 * Cards of other districts price this band so labels keep off the rim. */
function plinthBounds<P>(
  layout: DistrictLayout,
  project: (x: number, y: number, z: number) => P,
  toScreen: (p: P) => ScreenPoint
): Bounds {
  const bounds = emptyBounds()
  const footY = partFoot()
  for (const ox of [-layout.halfW, layout.halfW]) {
    for (const oz of [-layout.halfD, layout.halfD]) {
      addPoint(bounds, toScreen(project(layout.center.x + ox, footY, layout.center.z + oz)))
    }
  }
  return bounds
}

export function walkAnchors<P>(
  layouts: DistrictLayout[],
  project: (x: number, y: number, z: number) => P,
  toScreen: (p: P) => ScreenPoint,
  size: { w: number; h: number }
): AnchorMap {
  const map = new Map<string, ScreenAnchor>()
  for (const layout of layouts) {
    map.set(districtKey(layout.name), districtAnchor(layout, project, toScreen, size))
    for (const b of layout.buildings) {
      map.set(partKey(b.id), partAnchor(b, layout.form, project, toScreen, size))
    }
  }
  return map
}

/* District anchor on its tallest roof, or the plinth centre when empty.
 * The label lives while any building shows; the plinth band rides along
 * so other districts' cards price the rim. */
function districtAnchor<P>(
  layout: DistrictLayout,
  project: (x: number, y: number, z: number) => P,
  toScreen: (p: P) => ScreenPoint,
  size: { w: number; h: number }
): ScreenAnchor {
  let tallest = layout.buildings[0] ?? null
  for (const b of layout.buildings) {
    if (tallest === null || b.h > tallest.h) tallest = b
  }
  const dx = tallest !== null ? tallest.x : layout.center.x
  const dz = tallest !== null ? tallest.z : layout.center.z
  const roofY = tallest !== null ? partFoot() + roofTop(layout.form, tallest) : layout.apex
  const top = toScreen(project(dx, roofY, dz))
  const foot = toScreen(project(dx, partFoot(), dz))
  const sil = emptyBounds()
  addPoint(sil, top)
  addPoint(sil, foot)
  for (const b of layout.buildings) {
    const box = partBounds(
      b,
      layout.form,
      project,
      toScreen,
      partFoot() + roofTop(layout.form, b) + (b.bucket === 'parked' ? BEACON_LIFT : 0)
    )
    if (box.empty) continue
    if (box.x0 < sil.x0) sil.x0 = box.x0
    if (box.y0 < sil.y0) sil.y0 = box.y0
    if (box.x1 > sil.x1) sil.x1 = box.x1
    if (box.y1 > sil.y1) sil.y1 = box.y1
    sil.front = sil.front || box.front
    sil.empty = false
  }
  const plinth = plinthBounds(layout, project, toScreen)
  const visible = boundsVisible(sil, size) || (top.front && top.onStage && foot.front)
  return {
    x: top.x,
    y: top.y,
    groundX: foot.x,
    groundY: foot.y,
    visible,
    ...(sil.empty ? {} : { silhouette: { x0: sil.x0, y0: sil.y0, x1: sil.x1, y1: sil.y1 } }),
    ...(plinth.empty
      ? {}
      : { plinth: { x0: plinth.x0, y0: plinth.y0, x1: plinth.x1, y1: plinth.y1 } })
  }
}

/* Part anchor on the beacon dot itself (roof when not waiting), with the
 * full box silhouette for cover pricing and the stay-visible check. */
function partAnchor<P>(
  b: { x: number; z: number; w: number; d: number; h: number; bucket: string },
  form: DistrictForm,
  project: (x: number, y: number, z: number) => P,
  toScreen: (p: P) => ScreenPoint,
  size: { w: number; h: number }
): ScreenAnchor {
  const footY = partFoot()
  const tipY = footY + roofTop(form, b) + (b.bucket === 'parked' ? BEACON_LIFT : 0)
  const tip = toScreen(project(b.x, tipY, b.z))
  const base = toScreen(project(b.x, footY, b.z))
  const box = partBounds(b, form, project, toScreen, tipY)
  const silhouette = box.empty
    ? undefined
    : { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 }
  return {
    x: tip.x,
    y: tip.y,
    groundX: base.x,
    groundY: base.y,
    visible: silhouette === undefined ? tip.onStage && base.front : boundsVisible(box, size),
    ...(silhouette === undefined ? {} : { silhouette })
  }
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
    walkAnchors(
      layouts,
      project,
      (q) => {
        const [x, y] = toPx(q.x, q.y)
        return {
          x,
          y,
          front: q.z < 1,
          onStage: Math.abs(q.x) <= 1 && Math.abs(q.y) <= 1 && q.z < 1
        }
      },
      { w, h }
    )
  )
}
