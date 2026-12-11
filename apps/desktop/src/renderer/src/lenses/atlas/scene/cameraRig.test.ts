import { describe, expect, it } from 'vitest'
import { buildAtlasTiles } from '../atlasModel'
import { buildAtlasAreas } from '../atlasAreas'
import { GREATER_BETA } from '../sources'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import type { SceneModel, SceneView, StageSize } from './contract'
import { districtKey, partKey } from './contract'
import { buildSceneModel } from './sceneModel'
import { layoutDistricts, partFoot, partTop } from './layout'
import { rimSamples } from './plinthOutline'
import { projectAnchor, restPose, settledAnchors, topFitPoints } from './cameraRig'

const SIZES: StageSize[] = [
  { w: 1000, h: 700 },
  { w: 1340, h: 930 },
  { w: 1342, h: 956 },
  { w: 1800, h: 1000 }
]

const TOP_SIZES: StageSize[] = [
  { w: 1000, h: 700 },
  { w: 1342, h: 956 }
]

const TOP_MARGINS = { left: 40, right: 40, top: 110, bottom: 64 }

function modelOf(): SceneModel {
  const graph = buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
  return buildSceneModel(graph, true)
}

const TOP: SceneView = { district: null, part: null, chain: null, insetRight: 0 }

describe('settledAnchors', () => {
  const model = modelOf()

  it('keeps every district and building anchor on stage at the top', () => {
    for (const size of SIZES) {
      const anchors = settledAnchors(model, TOP, size)
      for (const district of model.districts) {
        const anchor = anchors.get(districtKey(district.name))
        expect(anchor, `top ${size.w}x${size.h} district:${district.name}`).toBeDefined()
        expect(anchor?.visible).toBe(true)
        for (const building of district.buildings) {
          const part = anchors.get(partKey(building.id))
          expect(part, `top ${size.w}x${size.h} part:${building.id}`).toBeDefined()
          expect(part?.visible).toBe(true)
        }
      }
    }
  })

  it('keeps the open district and its buildings on stage, every district view', () => {
    for (const size of SIZES) {
      for (const district of model.districts) {
        const view: SceneView = { district: district.name, part: null, chain: null, insetRight: 0 }
        const anchors = settledAnchors(model, view, size)
        const anchor = anchors.get(districtKey(district.name))
        expect(anchor, `${district.name} ${size.w}x${size.h}`).toBeDefined()
        expect(anchor?.visible).toBe(true)
        for (const building of district.buildings) {
          const part = anchors.get(partKey(building.id))
          expect(part, `${district.name} ${size.w}x${size.h} part:${building.id}`).toBeDefined()
          expect(part?.visible).toBe(true)
        }
      }
    }
  })

  it('leans the open part left of the detail inset', () => {
    const product = model.districts.find((d) => d.name === 'Product')
    const first = product?.buildings[0]
    expect(first).toBeDefined()
    const size = { w: 1340, h: 930 }
    const plain: SceneView = { district: 'Product', part: first?.id ?? null, chain: null, insetRight: 0 }
    const inset: SceneView = { ...plain, insetRight: 420 }
    const a = settledAnchors(model, plain, size).get(partKey(first?.id ?? ''))
    const b = settledAnchors(model, inset, size).get(partKey(first?.id ?? ''))
    expect(a?.visible).toBe(true)
    expect(b?.visible).toBe(true)
    // Framing left of the panel moves the anchor left on screen.
    expect(b?.x ?? 0).toBeLessThan(a?.x ?? 0)
    expect(b?.x ?? 0).toBeLessThan(size.w - 420)
  })

  it('poses the camera three-quarter: yaw −28°, pitch 36°', () => {
    const pose = restPose(model, TOP, { w: 1340, h: 930 })
    expect(pose.yaw).toBe(-28)
    expect(pose.pitch).toBe(36)
    expect(pose.distance).toBeGreaterThan(0)
  })

  it('is deterministic per view and size', () => {
    for (const size of SIZES) {
      expect(settledAnchors(model, TOP, size)).toEqual(settledAnchors(model, TOP, size))
    }
  })

  it('spans the districts across the top-view width with callout room', () => {
    const layouts = layoutDistricts(model)
    for (const size of SIZES) {
      const pose = restPose(model, TOP, size)
      const xs = layouts.map((l) => projectAnchor(pose, size, l.center.x, 6, l.center.z).x)
      const span = (Math.max(...xs) - Math.min(...xs)) / size.w
      // Centres sit inside the full rim-and-rooftop span, which the 80%
      // test pins — they carry the middle of the frame, not its edges.
      expect(span, `${size.w}x${size.h}`).toBeGreaterThan(0.5)
      for (const l of layouts) {
        const top = projectAnchor(pose, size, l.center.x, l.apex, l.center.z)
        expect(top.visible, `${l.name} apex`).toBe(true)
        expect(top.y, `${l.name} callout room`).toBeGreaterThanOrEqual(40)
      }
    }
  })

  it('fits the plinth outline and tops inside the district margins', () => {
    const layouts = layoutDistricts(model)
    for (const size of SIZES) {
      for (const district of model.districts) {
        const view: SceneView = { district: district.name, part: null, chain: null, insetRight: 0 }
        const pose = restPose(model, view, size)
        const l = layouts.find((l) => l.name === district.name)
        if (l === undefined) continue
        const pts: Array<[number, number, number]> = []
        // Plinth rim at the foot — box corners for slabs, rim samples
        // for round and octagonal plinths, mirroring the fit itself.
        for (const s of rimSamples(l.form, l.halfW, l.halfD)) {
          pts.push([l.center.x + s.x, partFoot(), l.center.z + s.z])
        }
        pts.push([l.center.x, l.apex, l.center.z])
        for (const p of pts) {
          const projected = projectAnchor(pose, size, p[0], p[1], p[2])
          expect(projected.visible, `${district.name} ${size.w}x${size.h}`).toBe(true)
          expect(projected.x, `${district.name} x`).toBeGreaterThanOrEqual(40 - 1)
          expect(projected.x, `${district.name} x`).toBeLessThanOrEqual(size.w - 40 + 1)
          expect(projected.y, `${district.name} y`).toBeGreaterThanOrEqual(110 - 1)
          expect(projected.y, `${district.name} y`).toBeLessThanOrEqual(size.h - 64 + 1)
        }
      }
    }
  })

  it('fits every rim and rooftop inside the real margins at both stage sizes', () => {
    const layouts = layoutDistricts(model)
    const pts = topFitPoints(layouts)
    expect(pts.length).toBeGreaterThan(layouts.length * 8)
    for (const size of TOP_SIZES) {
      const pose = restPose(model, TOP, size)
      for (const [x, y, z] of pts) {
        const projected = projectAnchor(pose, size, x, y, z)
        expect(projected.visible, `top ${size.w}x${size.h} at ${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`).toBe(true)
        expect(projected.x, `top x ${size.w}`).toBeGreaterThanOrEqual(TOP_MARGINS.left - 1)
        expect(projected.x, `top x ${size.w}`).toBeLessThanOrEqual(size.w - TOP_MARGINS.right + 1)
        expect(projected.y, `top y ${size.h}`).toBeGreaterThanOrEqual(TOP_MARGINS.top - 1)
        expect(projected.y, `top y ${size.h}`).toBeLessThanOrEqual(size.h - TOP_MARGINS.bottom + 1)
      }
    }
  })

  it('fills at least 80% of the width or the height at both stage sizes', () => {
    const layouts = layoutDistricts(model)
    const pts = topFitPoints(layouts)
    for (const size of TOP_SIZES) {
      const pose = restPose(model, TOP, size)
      const xs = pts.map(([x, y, z]) => projectAnchor(pose, size, x, y, z).x)
      const ys = pts.map(([x, y, z]) => projectAnchor(pose, size, x, y, z).y)
      const spanX = (Math.max(...xs) - Math.min(...xs)) / size.w
      const spanY = (Math.max(...ys) - Math.min(...ys)) / size.h
      expect(Math.max(spanX, spanY), `top ${size.w}x${size.h} spans ${spanX.toFixed(2)}x${spanY.toFixed(2)}`).toBeGreaterThanOrEqual(0.8)
    }
  })

  it('means on stage by visible: settled anchors stay inside the pixels', () => {
    const views: SceneView[] = [TOP, ...model.districts.map((d) => ({ district: d.name, part: null, chain: null, insetRight: 0 }) as SceneView)]
    for (const size of TOP_SIZES) {
      for (const view of views) {
        const anchors = settledAnchors(model, view, size)
        for (const [key, anchor] of anchors) {
          if (!anchor.visible) continue
          /* Silhouette anchors live while any of the building shows: the
           * box clamps to the edge, so the tip itself may sit off stage
           * while the silhouette still touches it. */
          const sil = anchor.silhouette
          if (sil !== undefined) {
            expect(sil.x1, `${key} silhouette right`).toBeGreaterThanOrEqual(0)
            expect(sil.x0, `${key} silhouette left`).toBeLessThanOrEqual(size.w)
            expect(sil.y1, `${key} silhouette bottom`).toBeGreaterThanOrEqual(0)
            expect(sil.y0, `${key} silhouette top`).toBeLessThanOrEqual(size.h)
            continue
          }
          expect(anchor.x, `${key} x`).toBeGreaterThanOrEqual(0)
          expect(anchor.x, `${key} x`).toBeLessThanOrEqual(size.w)
          expect(anchor.y, `${key} y`).toBeGreaterThanOrEqual(0)
          expect(anchor.y, `${key} y`).toBeLessThanOrEqual(size.h)
        }
      }
    }
  })

  it('frames the empty model on the table, never NaN', () => {
    const empty: SceneModel = { districts: [], roads: [], links: [] }
    for (const size of SIZES) {
      const pose = restPose(empty, TOP, size)
      for (const n of [pose.target.x, pose.target.y, pose.target.z, pose.distance]) {
        expect(Number.isFinite(n), `top ${size.w}x${size.h}`).toBe(true)
      }
      expect(pose.distance).toBeGreaterThan(0)
      expect(settledAnchors(empty, TOP, size).size).toBe(0)
    }
  })

  it('gives a lone building about half the frame height', () => {
    const size = { w: 1340, h: 930 }
    const layouts = layoutDistricts(model)
    const engineering = layouts.find((l) => l.name === 'Engineering')
    const only = engineering?.buildings[0]
    expect(only).toBeDefined()
    if (only === undefined || engineering === undefined) return
    const view: SceneView = { district: 'Engineering', part: only.id, chain: null, insetRight: 0 }
    const pose = restPose(model, view, size)
    const top = projectAnchor(pose, size, only.x, partTop(only), only.z)
    const foot = projectAnchor(pose, size, only.x, partFoot(), only.z)
    const fraction = Math.abs(top.y - foot.y) / size.h
    expect(fraction).toBeGreaterThan(0.3)
    expect(fraction).toBeLessThan(0.75)
  })

  it('frames the open part left of the detail inset with neighbours around', () => {
    const size = { w: 1340, h: 930 }
    const layouts = layoutDistricts(model)
    const product = layouts.find((l) => l.name === 'Product')
    const first = product?.buildings[0]
    expect(first).toBeDefined()
    if (first === undefined) return
    const view: SceneView = { district: 'Product', part: first.id, chain: null, insetRight: 420 }
    const pose = restPose(model, view, size)
    const top = projectAnchor(pose, size, first.x, partTop(first), first.z)
    expect(top.x).toBeLessThan(size.w - 420)
    const anchors = settledAnchors(model, view, size)
    const neighbours = (product?.buildings ?? []).filter((b) => b.id !== first.id)
    expect(neighbours.length).toBeGreaterThan(0)
    for (const n of neighbours) {
      expect(anchors.get(partKey(n.id))?.visible, n.id).toBe(true)
    }
  })
})
