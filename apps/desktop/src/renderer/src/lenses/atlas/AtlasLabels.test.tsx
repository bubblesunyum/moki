import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  ATLAS_PERSP,
  ATLAS_TILT_DEG,
  AtlasLabels,
  layoutLabels,
  projectBoardPoint,
  type AtlasLabelItem
} from './AtlasLabels'

describe('layoutLabels', () => {
  const size = { w: 1200, h: 750 }
  const identity = { tx: 0, ty: 0, s: 1 }

  function item(key: string, x: number, y: number, lift = 70): AtlasLabelItem {
    return { key, testid: `label-${key}`, x, y, title: key, sub: 'status', lift }
  }

  it('leaves separated chips on their leaders', () => {
    const laid = layoutLabels([item('a', 30, 30), item('b', 70, 60)], size, identity)
    expect(laid.map((entry) => entry.lift)).toEqual([70, 70])
  })

  it('nudges colliding chips up without moving their anchors', () => {
    const laid = layoutLabels([item('a', 50, 50), item('b', 50, 50)], size, identity)
    const [first, second] = laid
    expect(first.x).toBe(second.x)
    expect(first.y).toBe(second.y)
    expect(second.lift).toBeGreaterThan(first.lift)
    /* The pushed chip sits fully above the other, gap included. */
    const secondBottom = second.y - second.lift
    const firstTop = first.y - first.lift - first.h
    expect(secondBottom + 10).toBeLessThanOrEqual(firstTop + 1)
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
