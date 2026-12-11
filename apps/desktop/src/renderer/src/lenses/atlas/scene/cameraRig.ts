import type { AnchorMap, SceneModel, SceneView, StageSize } from './contract'
import { layoutDistricts, partFoot, partTop, type DistrictLayout } from './layout'
import { rimSamples } from './plinthOutline'
import { walkAnchors } from './anchors'
import {
  STAGE_FOV,
  STAGE_PITCH,
  STAGE_YAW,
  fitPoints,
  makeProjector,
  posePosition,
  projectAnchor,
  rightOf,
  worldPerPixel,
  type CameraPose,
  type FitMargins
} from './projection'

export { STAGE_FOV, posePosition, projectAnchor, STAGE_PITCH, STAGE_YAW }
export type { CameraPose, FitMargins }

/* Every plinth outline and every building top inside these margins —
 * left/right 40, top 110 (callout room), bottom 64. */

/** Every plinth rim and every building's top corners, in world space —
 * the full set the top fit must land inside the margins. */
export function topFitPoints(layouts: DistrictLayout[]): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = []
  for (const l of layouts) {
    for (const s of rimSamples(l.form, l.halfW, l.halfD)) {
      pts.push([l.center.x + s.x, partFoot(), l.center.z + s.z])
    }
    pts.push([l.center.x, l.apex, l.center.z])
    for (const b of l.buildings) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          pts.push([b.x + (sx * b.w) / 2, partTop(b), b.z + (sz * b.d) / 2])
        }
      }
    }
  }
  return pts
}

/** Shift the target so the projected bounds centre on the stage: the
 * image moves opposite to the target, along the camera axes. */
function recenter(
  pts: Array<[number, number, number]>,
  target: { x: number; y: number; z: number },
  distance: number,
  size: StageSize
): { x: number; y: number; z: number } {
  if (pts.length === 0) return target
  const projector = makeProjector({ target, yaw: STAGE_YAW, pitch: STAGE_PITCH, distance }, size)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y, z] of pts) {
    const p = projector.project(x, y, z)
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  const dx = size.w / 2 - (minX + maxX) / 2
  const dy = size.h / 2 - (minY + maxY) / 2
  if (Math.hypot(dx, dy) < 0.5) return target
  // Shift the target so the content moves onto the centre: along the
  // camera right by −dx, along the camera up by +dy — screen y grows
  // downward while the up axis grows upward, hence the flipped sign.
  const wpp = worldPerPixel(distance, size.h)
  const { right, up } = projector
  return {
    x: target.x - (right.x * dx - up.x * dy) * wpp,
    y: target.y - (right.y * dx - up.y * dy) * wpp,
    z: target.z - (right.z * dx - up.z * dy) * wpp
  }
}

/** Open district's anchors inside the callout margins. */
function fitDistrictDistance(
  model: SceneModel,
  name: string,
  target: { x: number; y: number; z: number },
  size: StageSize,
  margins: FitMargins
): number {
  const layouts = layoutDistricts(model)
  const district = layouts.find((l) => l.name === name)
  if (district === undefined) return 80
  const points: Array<[number, number, number]> = []
  // Plinth rim at the foot, so wide halls frame instead of clipping.
  for (const s of rimSamples(district.form, district.halfW, district.halfD)) {
    points.push([district.center.x + s.x, partFoot(), district.center.z + s.z])
  }
  points.push([district.center.x, district.apex, district.center.z])
  for (const b of district.buildings) {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        points.push([b.x + (sx * b.w) / 2, partTop(b), b.z + (sz * b.d) / 2])
        points.push([b.x + (sx * b.w) / 2, partFoot(), b.z + (sz * b.d) / 2])
      }
    }
  }
  return fitPoints(points, target, size, margins, 36, 220)
}

/** Where the camera rests once the flight settles for this view. */
export function restPose(model: SceneModel, view: SceneView, size: StageSize): CameraPose {
  const margins: FitMargins = { left: 40, right: 40, top: 110, bottom: 64 }
  const layouts = layoutDistricts(model)
  const byName = new Map(layouts.map((l) => [l.name, l]))
  const district = view.district === null ? null : (byName.get(view.district) ?? null)
  const part =
    view.part === null
      ? null
      : (layouts.flatMap((l) => l.buildings).find((b) => b.id === view.part) ?? null)

  // No districts, no bounds to centre: frame the empty table instead of
  // handing NaNs to the camera.
  if (layouts.length === 0) {
    return {
      target: { x: 0, y: 6, z: 0 },
      yaw: STAGE_YAW,
      pitch: STAGE_PITCH,
      distance: 120
    }
  }

  if (part !== null) {
    // Height fills ~50% of the frame — measured off the district's
    // tallest top, so taller neighbours keep their anchors on stage —
    // the footprint must still land on stage (fully, left of the
    // panel), whichever needs more distance.
    const districtOfPart = layouts.find((l) => l.buildings.some((b) => b.id === part.id))
    const maxH = districtOfPart !== undefined ? Math.max(...districtOfPart.buildings.map((b) => b.h)) : part.h
    const tanV = Math.tan((STAGE_FOV / 2) * (Math.PI / 180))
    const tanH = tanV * (size.w / Math.max(1, size.h))
    const roomW = Math.max(200, size.w - view.insetRight)
    const forHeight = maxH / (2 * 0.5 * tanV)
    const forWidth = (Math.max(part.w, part.d) / (2 * 1.0 * tanH)) * (size.w / roomW)
    const distance = Math.min(150, Math.max(26, forHeight, forWidth))
    const shift = (view.insetRight / 2) * worldPerPixel(distance, size.h)
    const right = rightOf(STAGE_YAW)
    return {
      target: {
        x: part.x + right.x * shift,
        y: partFoot() + part.h * 0.45,
        z: part.z + right.z * shift
      },
      yaw: STAGE_YAW,
      pitch: STAGE_PITCH,
      distance
    }
  }
  if (district !== null) {
    const target = { x: district.center.x, y: 5, z: district.center.z }
    const distance = fitDistrictDistance(model, district.name, target, size, margins)
    return { target, yaw: STAGE_YAW, pitch: STAGE_PITCH, distance }
  }
  // Top: fit every rim and rooftop inside the margins, then centre the
  // projected bounds — so Product's edge and Engineering's plinth stop
  // kissing the frame, and the city spans it instead of floating in void.
  const pts = topFitPoints(layouts)
  let target = {
    x: layouts.reduce((sum, l) => sum + l.center.x, 0) / Math.max(1, layouts.length),
    y: 6,
    z: layouts.reduce((sum, l) => sum + l.center.z, 0) / Math.max(1, layouts.length)
  }
  let distance = fitPoints(pts, target, size, margins, 70, 320)
  for (let k = 0; k < 3; k += 1) {
    target = recenter(pts, target, distance, size)
    distance = fitPoints(pts, target, size, margins, 70, 320)
  }
  return { target, yaw: STAGE_YAW, pitch: STAGE_PITCH, distance }
}

/** Screen anchors at the settled pose — the overlay lays labels out once. */
export function settledAnchors(model: SceneModel, view: SceneView, size: StageSize): AnchorMap {
  const pose = restPose(model, view, size)
  const projector = makeProjector(pose, size)
  return walkAnchors(
    layoutDistricts(model),
    (x, y, z) => projector.project(x, y, z),
    (p) => ({ x: p.x, y: p.y, front: p.front, onStage: p.visible }),
    size
  )
}
