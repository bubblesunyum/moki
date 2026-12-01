import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  ATLAS_PERSP,
  ATLAS_TILT_DEG,
  AtlasLabels,
  cssProjectBoardPoint,
  districtLabelItems,
  layoutLabels,
  planeTransform,
  projectBoardPoint,
  type AtlasCamera,
  type AtlasLabelItem
} from './AtlasLabels'
import {
  districtForm,
  districtPositions,
  fitCamera,
  zoomCamera,
  type AtlasPoint
} from './atlasAreas'
import { buildAtlasTiles } from './atlasModel'
import { buildAtlasAreas } from './atlasAreas'
import { ATLAS_FIXTURES } from './atlasFixtures'
import { districtTopClearance } from './AtlasLabels'
import { buildingSlots } from './AtlasCity'
import { GREATER_BETA } from './sources'

describe('layoutLabels', () => {
  const size = { w: 1200, h: 750 }
  const identity = { tx: 0, ty: 0, s: 1 }

  function item(key: string, x: number, y: number, lift = 70): AtlasLabelItem {
    return { key, testid: `label-${key}`, x, y, title: key, sub: 'status', lift }
  }

  it('leaves separated chips on their leaders', () => {
    const laid = layoutLabels([item('a', 30, 30), item('b', 70, 60)], size, identity)
    /* Chips stagger by building x, so distinct anchors rest at distinct
     * heights — still attached to their leaders. */
    expect(laid.map((entry) => entry.lift)).toEqual([70, 76])
  })

  it('nudges colliding chips up without moving their anchors', () => {
    const laid = layoutLabels([item('a', 50, 50), item('b', 50, 50)], size, identity)
    expect(laid[0].x).toBe(laid[1].x)
    expect(laid[0].y).toBe(laid[1].y)
    /* Order-agnostic: the upper chip's bottom clears the lower chip's
     * top, gap included, whatever order the loop settled in. */
    const byBottom = [...laid].sort((p, q) => p.y - p.lift - (q.y - q.lift))
    const [upper, lower] = byBottom
    expect(upper.y - upper.lift + 10).toBeLessThanOrEqual(
      lower.y - lower.lift - lower.h + 1
    )
    expect(upper.lift).not.toBe(lower.lift)
  })

  it('renders labels with leaders attached', () => {
    render(
      <AtlasLabels
        items={[item('a', 50, 50), { ...item('b', 50, 50), badge: 2 }]}
        size={size}
        camera={identity}
      />
    )
    expect(screen.getByTestId('label-a')).toBeDefined()
    expect(screen.getByTestId('label-b-badge').textContent).toBe('2')
  })
})

describe('projectBoardPoint', () => {
  const size = { w: 1200, h: 750 }
  const identity = { tx: 0, ty: 0, s: 1 }

  it('pins the board centre to the screen centre', () => {
    expect(projectBoardPoint(50, 50, size.w, size.h, identity)).toEqual({ x: 600, y: 375 })
  })

  it('matches the plane constants', () => {
    expect(ATLAS_TILT_DEG).toBe(54)
    expect(ATLAS_PERSP).toBe(1100)
  })

  it('compresses vertically like a tilted plane', () => {
    const top = projectBoardPoint(50, 0, size.w, size.h, identity)
    const bottom = projectBoardPoint(50, 100, size.w, size.h, identity)
    /* The far edge squeezes toward the horizon; the near edge spreads. */
    expect(375 - top.y).toBeLessThan(bottom.y - 375)
    expect(top.x).toBeCloseTo(600)
    expect(bottom.x).toBeCloseTo(600)
  })

  it('moves the focus district to the centre when zoomed', () => {
    /* Centring (30, 36) at 1.4x needs the translate scaled too. */
    const focused = projectBoardPoint(30, 36, size.w, size.h, { tx: 28, ty: 19.6, s: 1.4 })
    expect(focused.x).toBeCloseTo(600)
    expect(focused.y).toBeCloseTo(375)
  })

  it('keeps neighbours on screen at rest and distinct when zoomed', () => {
    const rest = [
      [26, 28],
      [50, 46],
      [80, 50]
    ].map(([x, y]) => projectBoardPoint(x, y, size.w, size.h, identity))
    for (const point of rest) {
      expect(point.x).toBeGreaterThan(0)
      expect(point.x).toBeLessThan(size.w)
      expect(point.y).toBeGreaterThan(0)
      expect(point.y).toBeLessThan(size.h)
    }
    /* Zoomed to Product, districts stay distinct — far ones may leave
     * the frame, which is how they fade to the edges. */
    const camera = { tx: 67.2, ty: 61.6, s: 2.8 }
    const zoomed = [
      [26, 28],
      [50, 46],
      [28, 66]
    ].map(([x, y]) => projectBoardPoint(x, y, size.w, size.h, camera))
    const keys = new Set(zoomed.map((point) => `${Math.round(point.x)},${Math.round(point.y)}`))
    expect(keys.size).toBe(3)
    for (const point of zoomed) {
      expect(Number.isFinite(point.x)).toBe(true)
      expect(Number.isFinite(point.y)).toBe(true)
    }
  })
})

describe('planeTransform', () => {
  it('spells the exact CSS transform list the plane renders', () => {
    expect(planeTransform({ tx: 0, ty: 0, s: 1 })).toBe(
      'rotateX(54deg) translate(0%, 0%) scale(1)'
    )
    expect(planeTransform({ tx: -4.444, ty: -8.888, s: 1.481 })).toBe(
      'rotateX(54deg) translate(-4.444%, -8.888%) scale(1.481)'
    )
  })
})

describe('projection agrees with the CSS transform', () => {
  const size = { w: 1200, h: 750 }
  const names = [
    'Strategy',
    'Product',
    'Engineering',
    'Community and partners',
    'Legal and operations'
  ]
  const positions = districtPositions(names)
  const product = positions.get('Product') as AtlasPoint
  const cameras: Record<string, AtlasCamera> = {
    identity: { tx: 0, ty: 0, s: 1 },
    /* The top-view camera: non-unit scale and offset, where the old plane
     * (unstyled, scale 1) disagreed with the labels. */
    fit: fitCamera(positions),
    zoomProduct: zoomCamera(product)
  }
  const points: Array<[number, number]> = [
    [50, 50],
    [0, 0],
    [100, 100],
    [0, 100],
    [100, 0],
    [26, 28],
    [50, 46],
    [28, 66],
    [80, 50],
    [62, 84],
    [10, 90],
    [90, 10],
    [33.3, 77.7]
  ]

  it('the top-view fit camera actually scales and shifts (non-unit)', () => {
    expect(cameras.fit.s).not.toBe(1)
    expect(cameras.fit.tx).not.toBe(0)
    expect(cameras.fit.ty).not.toBe(0)
  })

  for (const [name, camera] of Object.entries(cameras)) {
    it(`maps every board point like the CSS matrix at ${name} (s=${camera.s.toFixed(3)})`, () => {
      for (const [x, y] of points) {
        const fast = projectBoardPoint(x, y, size.w, size.h, camera)
        const ref = cssProjectBoardPoint(x, y, size.w, size.h, camera)
        expect(fast.x).toBeCloseTo(ref.x, 5)
        expect(fast.y).toBeCloseTo(ref.y, 5)
      }
    })
  }
})

describe('label leaders stay clear', () => {
  const size = { w: 1200, h: 750 }
  const names = [
    'Strategy',
    'Product',
    'Engineering',
    'Community and partners',
    'Legal and operations'
  ]
  const positions = districtPositions(names)
  const tiles = buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA)
  const graph = buildAtlasAreas(ATLAS_FIXTURES, tiles, GREATER_BETA)
  const noop = (): void => undefined

  function laidFor(activeName: string | null): ReturnType<typeof layoutLabels> {
    const active = activeName === null
      ? null
      : (graph.areas.find((area) => area.name === activeName) ?? null)
    const camera =
      activeName === null ? fitCamera(positions) : zoomCamera(positions.get(activeName) as AtlasPoint)
    const items = districtLabelItems(
      graph,
      positions,
      active,
      null,
      null,
      { s: camera.s, tableH: size.h },
      noop,
      noop
    )
    return layoutLabels(items, size, camera)
  }

  function expectClear(laid: ReturnType<typeof layoutLabels>, scope: string): void {
    const rects = laid.map((entry) => ({
      left: entry.x - entry.w / 2,
      right: entry.x + entry.w / 2,
      top: entry.y - entry.lift - entry.h,
      bottom: entry.y - entry.lift
    }))
    for (let i = 0; i < laid.length; i += 1) {
      for (let j = i + 1; j < laid.length; j += 1) {
        const horizontal = rects[i].left < rects[j].right - 10 && rects[j].left < rects[i].right - 10
        const vertical = rects[i].top < rects[j].bottom - 10 && rects[j].top < rects[i].bottom - 10
        expect(horizontal && vertical, `${scope}: chips ${i} and ${j} overlap`).toBe(false)
      }
    }
    for (let t = 0; t < laid.length; t += 1) {
      for (let o = 0; o < laid.length; o += 1) {
        if (t === o) continue
        const leaderX = laid[o].x
        const leaderTop = laid[o].y - laid[o].lift
        const leaderBottom = laid[o].y
        const crossesX = leaderX > rects[t].left + 2 && leaderX < rects[t].right - 2
        const crossesY = leaderTop < rects[t].bottom - 8 && leaderBottom > rects[t].top + 8
        expect(
          crossesX && crossesY,
          `${scope}: leader ${o} passes behind chip ${t}`
        ).toBe(false)
      }
    }
  }

  it('zooms Product to one dossier per building with clear leaders', () => {
    const laid = laidFor('Product')
    expect(laid).toHaveLength(6)
    expectClear(laid, 'product')
    /* No runaway: the tallest dossier floats within reach of its
     * building (a regression tripwire, not a window-size promise — small
     * tables legitimately stack dossiers higher). */
    for (const entry of laid) {
      expect(entry.lift).toBeLessThan(900)
    }
  })

  it('keeps the top-level district chips and leaders clear', () => {
    const laid = laidFor(null)
    expect(laid).toHaveLength(5)
    expectClear(laid, 'top')
    for (const entry of laid) {
      expect(entry.lift).toBeLessThan(400)
    }
  })

  it('roomy cluster buildings stand on distinct vertical paths', () => {
    const active = graph.areas.find((area) => area.name === 'Product') ?? null
    expect(active).not.toBeNull()
    const slots = buildingSlots(districtForm('Product'), active?.tiles ?? [], true)
    expect(slots).toHaveLength(6)
    const camera = zoomCamera(positions.get('Product') as AtlasPoint)
    const xs = slots.map((slot) =>
      projectBoardPoint(
        (positions.get('Product') as AtlasPoint).x + slot.dx,
        (positions.get('Product') as AtlasPoint).y + slot.dy,
        size.w,
        size.h,
        camera
      ).x
    )
    /* Neighbouring leaders stand on distinct vertical paths: the gap
     * clears the 100px dossier half-width, so no leader can cross another
     * chip whatever the heights. */
    const ordered = [...xs].sort((a, b) => a - b)
    for (let i = 1; i < ordered.length; i += 1) {
      expect(ordered[i] - ordered[i - 1]).toBeGreaterThan(100)
    }
    /* Every dossier lift still floats above its own building. */
    for (const slot of slots) {
      expect(
        districtTopClearance([slot], size.h, camera.s)
      ).toBeGreaterThan(0)
    }
  })
})
