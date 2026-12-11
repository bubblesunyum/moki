import { describe, expect, it } from 'vitest'
import type { AnchorMap, ScreenAnchor, StageSize } from '../scene/contract'
import { ATLAS_CALLOUT_MARGIN, layoutCallouts } from './calloutLayout'
import { DISTRICT_SINGLE_H, calloutSize } from './calloutSize'
import type { AtlasCalloutItem } from './calloutTypes'

/* The layout contract: no two callouts overlap, no leader crosses another
 * callout, everything stays fully on stage inside the 16px margin. */

function anchor(x: number, y: number): ScreenAnchor {
  return { x, y, groundX: x, groundY: y + 40, visible: true }
}

function districtItem(
  key: string,
  partCount: number,
  decisions: number
): Extract<AtlasCalloutItem, { kind: 'district' }> {
  return {
    kind: 'district',
    key,
    name: key,
    parts: Array.from({ length: partCount }, (_, i) => ({
      id: `${key}-p${i}`,
      bucket: i < decisions ? 'parked' : 'progress'
    })),
    decisionCount: decisions
  }
}

function partItem(key: string): Extract<AtlasCalloutItem, { kind: 'part' }> {
  return {
    kind: 'part',
    key,
    id: key,
    title: key,
    glance: 'a short glance line',
    bucket: 'progress',
    waiting: false
  }
}

/* Spread anchors deterministically across the stage; every third item
 * joins a tight cluster so stacking is exercised too. */
function syntheticAnchors(n: number, size: StageSize): AnchorMap {
  const map = new Map<string, ScreenAnchor>()
  for (let i = 0; i < n; i += 1) {
    const key = `district:area-${i}`
    if (i % 3 === 2) {
      const j = Math.floor(i / 3)
      map.set(key, anchor(size.w / 2 + (j % 5) * 14 - 28, size.h / 2 + (j % 3) * 12 - 12))
    } else {
      const cols = Math.ceil(Math.sqrt(n))
      const col = i % cols
      const row = Math.floor(i / cols)
      map.set(
        key,
        anchor(
          size.w * (0.15 + (0.7 * col) / Math.max(1, cols - 1 || 1)),
          size.h * (0.2 + (0.55 * row) / Math.max(1, Math.ceil(n / cols) - 1 || 1))
        )
      )
    }
  }
  return map
}

function itemsFor(n: number): AtlasCalloutItem[] {
  return Array.from({ length: n }, (_, i) =>
    i % 2 === 0
      ? districtItem(`district:area-${i}`, 3 + (i % 4), i % 3 === 0 ? 2 : 0)
      : partItem(`district:area-${i}`)
  )
}

interface Rect {
  left: number
  right: number
  top: number
  bottom: number
}

function rectOf(key: string, anchors: AnchorMap, offsets: Map<string, { dx: number; dy: number; w: number; h: number }>): Rect {
  const a = anchors.get(key) as ScreenAnchor
  const o = offsets.get(key) as { dx: number; dy: number; w: number; h: number }
  const x = a.x + o.dx
  const y = a.y + o.dy
  return { left: x, right: x + o.w, top: y, bottom: y + o.h }
}

function expectLayoutSound(
  items: AtlasCalloutItem[],
  anchors: AnchorMap,
  size: StageSize,
  scope: string
): void {
  const layout = layoutCallouts(items, anchors, size)
  const offsets = layout.offsets
  expect(offsets.size, `${scope}: every item placed`).toBe(items.length)
  const rects = new Map<string, Rect>()
  for (const item of items) {
    const rect = rectOf(item.key, anchors, offsets)
    rects.set(item.key, rect)
    expect(rect.left, `${scope} ${item.key} left margin`).toBeGreaterThanOrEqual(ATLAS_CALLOUT_MARGIN - 0.5)
    expect(rect.top, `${scope} ${item.key} top margin`).toBeGreaterThanOrEqual(ATLAS_CALLOUT_MARGIN - 0.5)
    expect(rect.right, `${scope} ${item.key} right margin`).toBeLessThanOrEqual(size.w - ATLAS_CALLOUT_MARGIN + 0.5)
    expect(rect.bottom, `${scope} ${item.key} bottom margin`).toBeLessThanOrEqual(size.h - ATLAS_CALLOUT_MARGIN + 0.5)
  }
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      /* Overflow pips may share an anchor; cards never overlap. */
      if (layout.pipKeys.has(items[i].key) || layout.pipKeys.has(items[j].key)) continue
      const a = rects.get(items[i].key) as Rect
      const b = rects.get(items[j].key) as Rect
      const hit = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
      expect(hit, `${scope}: ${items[i].key} overlaps ${items[j].key}`).toBe(false)
    }
  }
  for (const item of items) {
    const a = anchors.get(item.key) as ScreenAnchor
    const o = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
    const shelfY = a.y + o.dy + o.h
    const top = Math.min(shelfY, a.y)
    const bottom = Math.max(shelfY, a.y)
    /* The horizontal shelf caps at 120px. */
    const boxX = a.x + o.dx
    const ex = Math.min(Math.max(a.x, boxX), boxX + o.w)
    expect(Math.abs(a.x - ex), `${scope}: ${item.key} leader run`).toBeLessThanOrEqual(120.5)
    if (bottom - top < 4) continue
    for (const other of items) {
      if (other.key === item.key) continue
      const r = rects.get(other.key) as Rect
      const crossesX = a.x > r.left + 2 && a.x < r.right - 2
      const crossesY = top < r.bottom - 2 && bottom > r.top + 2
      expect(
        crossesX && crossesY,
        `${scope}: leader of ${item.key} crosses ${other.key}`
      ).toBe(false)
    }
  }
}

describe('layoutCallouts', () => {
  const sizes: StageSize[] = [
    { w: 1000, h: 700 },
    { w: 1340, h: 930 },
    { w: 1800, h: 1000 }
  ]
  for (const size of sizes) {
    for (let n = 1; n <= 12; n += 1) {
      it(`lays out ${n} items at ${size.w}x${size.h} without overlap or crossings`, () => {
        const items = itemsFor(n)
        const anchors = syntheticAnchors(n, size)
        expectLayoutSound(items, anchors, size, `${size.w}x${size.h} n=${n}`)
      })
    }
  }

  it('fans out a tight cluster instead of stacking through leaders', () => {
    const size: StageSize = { w: 1000, h: 700 }
    const items = itemsFor(6)
    const anchors = new Map<string, ScreenAnchor>()
    items.forEach((item, i) => {
      anchors.set(item.key, anchor(500 + (i % 3) * 18 - 18, 350 + Math.floor(i / 3) * 16 - 8))
    })
    expectLayoutSound(items, anchors, size, 'cluster')
  })

  it('keeps boxes on stage when anchors sit at the corners', () => {
    const size: StageSize = { w: 1000, h: 700 }
    const items = itemsFor(4)
    const anchors = new Map<string, ScreenAnchor>([
      [items[0].key, anchor(8, 8)],
      [items[1].key, anchor(992, 8)],
      [items[2].key, anchor(8, 692)],
      [items[3].key, anchor(992, 692)]
    ])
    expectLayoutSound(items, anchors, size, 'corners')
  })

  it('sizes district boxes to their measured text, never truncating', () => {
    /* Fixed 10px/char stub: Community and partners (22 chars at 15px)
     * needs 220 + chrome, Redemption and rewards (21 at 13px) 210. */
    const stub = { width: (text: string) => text.length * 10 }
    const district: AtlasCalloutItem = {
      ...districtItem('x', 6, 2),
      name: 'Community and partners'
    }
    const sized = calloutSize(district, stub)
    expect(sized.w).toBeGreaterThanOrEqual(220 + 22)
    const part: AtlasCalloutItem = {
      kind: 'part',
      key: 'p',
      id: 'p',
      title: 'Redemption and rewards',
      glance: 'POS code first, PIN backup',
      bucket: 'nearly',
      waiting: false
    }
    const partSized = calloutSize(part, stub)
    expect(partSized.w).toBeGreaterThanOrEqual(210 + 36)
  })

  it('shrinks wordless district cards to one line from the inside out', () => {
    const stub = { width: (text: string) => text.length * 10 }
    const wordless: AtlasCalloutItem = {
      kind: 'district',
      key: 'district:Legal and operations',
      name: 'Legal and operations',
      parts: [
        { id: 'a', bucket: 'early' },
        { id: 'b', bucket: 'notStarted' }
      ],
      decisionCount: 0
    }
    const sized = calloutSize(wordless, stub)
    /* Dots beside the title: 200px of name, 16px of pips, one gap. */
    expect(sized.h).toBe(DISTRICT_SINGLE_H)
    expect(sized.w).toBeGreaterThanOrEqual(200 + 8 + 16 + 24 - 2)
    expect(sized.w).toBeLessThan(200 + 8 + 16 + 24 + 12)
  })

  it('keeps every box clear of reserved regions', () => {
    const size: StageSize = { w: 1000, h: 700 }
    const items = itemsFor(6)
    const anchors = syntheticAnchors(6, size)
    const reserved = [
      { x: 0, y: 0, w: 460, h: 70 },
      { x: 0, y: size.h - 46, w: 430, h: 46 }
    ]
    const offsets = layoutCallouts(items, anchors, size, reserved).offsets
    expect(offsets.size).toBe(items.length)
    for (const item of items) {
      const a = anchors.get(item.key) as ScreenAnchor
      const o = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
      const box = { left: a.x + o.dx, top: a.y + o.dy, right: a.x + o.dx + o.w, bottom: a.y + o.dy + o.h }
      for (const r of reserved) {
        const hit =
          box.left < r.x + r.w && r.x < box.right && box.top < r.y + r.h && r.y < box.bottom
        expect(hit, `${item.key} stays out of reserved ${r.x},${r.y}`).toBe(false)
      }
    }
  })

  it('sits pips on their anchors at 6px', () => {
    const size: StageSize = { w: 1000, h: 700 }
    const items: AtlasCalloutItem[] = [
      { kind: 'pip', key: 'part:a', id: 'a', title: 'Alpha', bucket: 'progress' },
      { kind: 'pip', key: 'part:b', id: 'b', title: 'Beta', bucket: 'parked' }
    ]
    const anchors = new Map([
      ['part:a', anchor(300, 400)],
      ['part:b', anchor(700, 400)]
    ])
    const offsets = layoutCallouts(items, anchors, size).offsets
    expect(offsets.size).toBe(2)
    for (const item of items) {
      const o = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
      expect(o.w).toBe(6)
      expect(o.h).toBe(6)
      const a = anchors.get(item.key) as { x: number; y: number }
      /* Centred on the anchor: the box covers it, so no leader draws. */
      expect(a.x + o.dx).toBeCloseTo(a.x - 3, 0)
      expect(a.y + o.dy).toBeCloseTo(a.y - 3, 0)
    }
  })

  it('still places every box when all anchors stack on one point', () => {
    const size: StageSize = { w: 1000, h: 700 }
    const items = itemsFor(8)
    const anchors = new Map(items.map((item) => [item.key, anchor(500, 500)]))
    const offsets = layoutCallouts(items, anchors, size).offsets
    expect(offsets.size).toBe(items.length)
    for (const item of items) {
      const a = anchors.get(item.key) as { x: number; y: number }
      const o = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
      expect(a.x + o.dx).toBeGreaterThanOrEqual(ATLAS_CALLOUT_MARGIN - 0.5)
      expect(a.y + o.dy + o.h).toBeLessThanOrEqual(size.h - ATLAS_CALLOUT_MARGIN + 0.5)
    }
  })

  it('slides a card off another part\'s fill line when there is room', () => {
    const size: StageSize = { w: 1000, h: 700 }
    const under: AtlasCalloutItem = {
      kind: 'pip',
      key: 'part:under',
      id: 'under',
      title: 'Under',
      bucket: 'progress'
    }
    const over: AtlasCalloutItem = {
      kind: 'part',
      key: 'part:over',
      id: 'over',
      title: 'Over',
      glance: '',
      bucket: 'progress',
      waiting: false
    }
    const anchors = new Map<string, ScreenAnchor>([
      ['part:under', { x: 500, y: 300, groundX: 500, groundY: 600, visible: true }],
      ['part:over', anchor(500, 550)]
    ])
    const layout = layoutCallouts([under, over], anchors, size)
    const o = layout.offsets.get('part:over') as { dx: number; dy: number; w: number; h: number }
    /* The centred slot would sit on Under's anchor-to-foot span
     * (x 482-518 with the beacon margin); the card steps aside. */
    const left = 500 + o.dx
    const right = left + o.w
    expect(
      right <= 482.5 || left >= 517.5,
      `over avoids under's span, got ${left.toFixed(0)}-${right.toFixed(0)}`
    ).toBe(true)
  })

  it('slides a card off another part\'s silhouette when there is room', () => {
    const size: StageSize = { w: 1000, h: 700 }
    const under: AtlasCalloutItem = {
      kind: 'pip',
      key: 'part:under',
      id: 'under',
      title: 'Under',
      bucket: 'progress'
    }
    const over: AtlasCalloutItem = {
      kind: 'part',
      key: 'part:over',
      id: 'over',
      title: 'Over',
      glance: '',
      bucket: 'progress',
      waiting: false
    }
    /* Under's real silhouette is 200px wide; the centred slot for Over
     * (above its anchor) would sit inside it. Under's pip stands aside
     * so the escape corridor's leader stays clean. */
    const anchors = new Map<string, ScreenAnchor>([
      ['part:under', { x: 460, y: 300, groundX: 460, groundY: 600, visible: true, silhouette: { x0: 400, y0: 300, x1: 600, y1: 600 } }],
      ['part:over', { x: 500, y: 550, groundX: 500, groundY: 590, visible: true, silhouette: { x0: 470, y0: 510, x1: 530, y1: 590 } }]
    ])
    const layout = layoutCallouts([under, over], anchors, size)
    const o = layout.offsets.get('part:over') as { dx: number; dy: number; w: number; h: number }
    const left = 500 + o.dx
    const right = left + o.w
    const top = 550 + o.dy
    const bottom = top + o.h
    const overlaps =
      left < 600 && 400 < right && top < 600 && 300 < bottom
    expect(overlaps, `over avoids under's silhouette, got ${left.toFixed(0)}-${right.toFixed(0)} x ${top.toFixed(0)}-${bottom.toFixed(0)}`).toBe(false)
  })


  it('keeps shrinking past cards that are already pips', () => {
    /* Anchors a few pixels apart: pips overlap each other at once, and
     * that pair must not use up every pass. */
    const items: AtlasCalloutItem[] = Array.from({ length: 18 }, (_, i) => ({
      kind: 'part' as const,
      key: `part:tight-${i}`,
      id: `tight-${i}`,
      title: `Crowded part number ${i}`,
      glance: 'a short glance line',
      bucket: 'progress' as const,
      waiting: false
    }))
    const anchors = new Map<string, ScreenAnchor>(
      items.map((item, i) => [item.key, anchor(440 + (i % 6) * 14, 320 + Math.floor(i / 6) * 4)])
    )
    const { offsets, pipKeys } = layoutCallouts(items, anchors, { w: 1000, h: 700 })
    const cards = items
      .filter((item) => !pipKeys.has(item.key))
      .map((item) => {
        const a = anchors.get(item.key) as ScreenAnchor
        const o = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
        return { x: a.x + o.dx, y: a.y + o.dy, w: o.w, h: o.h }
      })
    expect(cards.length).toBeGreaterThan(0)
    cards.forEach((a, i) => {
      for (const b of cards.slice(i + 1)) {
        const hit = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
        expect(hit).toBe(false)
      }
    })
  })

  for (const n of [15, 20]) {
    it(`lays out ${n} crowded parts with no overlapping cards, fast`, () => {
      const size: StageSize = { w: 1000, h: 700 }
      const items: AtlasCalloutItem[] = Array.from({ length: n }, (_, i) => ({
        kind: 'part' as const,
        key: `part:crowd-${i}`,
        id: `crowd-${i}`,
        title: `Crowded part number ${i}`,
        glance: 'a short glance line',
        bucket: (i % 5 === 0 ? 'parked' : 'progress') as 'parked' | 'progress',
        waiting: i % 5 === 0
      }))
      const anchors = new Map<string, ScreenAnchor>()
      items.forEach((item, i) => {
        const cols = 5
        anchors.set(
          item.key,
          anchor(140 + (i % cols) * 180, 180 + Math.floor(i / cols) * 130)
        )
      })
      const start = performance.now()
      const layout = layoutCallouts(items, anchors, size)
      const elapsed = performance.now() - start
      expect(elapsed, `${n} parts lay out under 15ms`).toBeLessThan(15)
      const rects = new Map<string, Rect>()
      for (const item of items) {
        const a = anchors.get(item.key) as ScreenAnchor
        const o = layout.offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
        rects.set(item.key, { left: a.x + o.dx, right: a.x + o.dx + o.w, top: a.y + o.dy, bottom: a.y + o.dy + o.h })
      }
      const cards = items.filter((item) => !layout.pipKeys.has(item.key))
      for (let i = 0; i < cards.length; i += 1) {
        for (let j = i + 1; j < cards.length; j += 1) {
          const a = rects.get(cards[i].key) as Rect
          const b = rects.get(cards[j].key) as Rect
          const hit = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
          expect(hit, `${cards[i].key} overlaps ${cards[j].key}`).toBe(false)
        }
      }
      /* Waiting parts keep their cards first. */
      for (const item of items) {
        if (item.kind === 'part' && item.waiting) {
          expect(layout.pipKeys.has(item.key), `${item.key} keeps its card`).toBe(false)
        }
      }
      if (n === 20) {
        expect(layout.pipKeys.size, 'overflow shrinks to pips').toBeGreaterThan(0)
      }
    })
  }
})
