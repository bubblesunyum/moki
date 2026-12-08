import type { AnchorMap, StageSize } from '../scene/contract'
import { PIP_SIZE, calloutSize } from './calloutSize'
import { leaderSegmentsFor } from './calloutLeader'
import { createTextMeasurer, type TextMeasurer } from './textMeasure'
import type { AtlasCalloutItem, CalloutOffset, ReservedRect } from './calloutTypes'

/* Pure layout: one offset per callout from its settled anchor. Sorted by
 * priority (districts, then waiting parts, then the rest), each box takes
 * the cheapest slot above its anchor (centred, then shifted, then stacked
 * higher) — hard faults are overlaps, leader crossings and reserved
 * regions; soft costs prefer elbow room, uncovered buildings, short
 * leaders and near slots. A repair pass re-seats whatever still troubles;
 * when nothing helps, the lowest-priority card shrinks to its pip, so a
 * crowded stage degrades instead of overlapping. Pips sit on anchors. */

export const ATLAS_CALLOUT_MARGIN = 16
const LEADER_GAP = 26
const BOX_SEP = 12
const MAX_RUN = 120
const MAX_LEADER = 140
const ROWS = 5
const SHIFTS = [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1]
const SPAN_HALF = 18
const BEACON_UP = 24

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

interface Drop {
  x: number
  top: number
  bottom: number
}

/** One clamp for first paint and frame ticks: the whole box on stage. */
export function clampToStage(
  x: number,
  y: number,
  w: number,
  h: number,
  W: number,
  H: number
): { x: number; y: number } {
  return {
    x: Math.min(Math.max(Math.round(x), 0), Math.max(0, W - w)),
    y: Math.min(Math.max(Math.round(y), 0), Math.max(0, H - h))
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

function hits(a: Rect, b: Rect, sep: number): boolean {
  return a.x < b.x + b.w + sep && b.x < a.x + a.w + sep && a.y < b.y + b.h + sep && b.y < a.y + a.h + sep
}

function dropCrosses(x: number, top: number, bottom: number, r: Rect): boolean {
  if (bottom - top < 4 || x <= r.x + 2 || x >= r.x + r.w - 2) return false
  return top < r.y + r.h - 2 && bottom > r.y + 2
}

/* A part's truss on screen: its anchor-to-foot span, beacon air above
 * when it waits. Cards prefer not to sit on other parts' buildings. */
interface CoverSpan {
  key: string
  x0: number
  x1: number
  y0: number
  y1: number
}

function coverArea(trial: Rect, span: CoverSpan): number {
  const w = Math.min(trial.x + trial.w, span.x1) - Math.max(trial.x, span.x0)
  const h = Math.min(trial.y + trial.h, span.y1) - Math.max(trial.y, span.y0)
  return w > 0 && h > 0 ? w * h : 0
}

/* Hard faults dominate; soft costs pick among clear slots. Soft stays
 * under 100 so any hard fault always loses. */
function trouble(
  trial: Rect,
  ax: number,
  ay: number,
  solids: Rect[],
  drops: Drop[],
  spans: CoverSpan[],
  selfKey: string
): { hard: number; total: number } {
  let hard = 0
  let soft = 0
  for (const o of solids) {
    if (hits(trial, o, 0)) hard += 10000
    else if (hits(trial, o, BOX_SEP)) soft += 4
  }
  const seg = leaderSegmentsFor(trial.x, trial.y, trial.w, trial.h, ax, ay)
  for (const o of solids) if (dropCrosses(seg.x, seg.top, seg.bottom, o)) hard += 100
  for (const d of drops) if (dropCrosses(d.x, d.top, d.bottom, trial)) hard += 100
  if (seg.toX - seg.fromX > MAX_RUN + 0.5) hard += 10000
  for (const span of spans) {
    if (span.key === selfKey) continue
    soft += coverArea(trial, span) / 300
  }
  soft += Math.max(0, ay - (trial.y + trial.h) - MAX_LEADER) / 20
  soft += Math.abs(ax - (trial.x + trial.w / 2)) / 1000
  return { hard, total: hard + soft }
}

function slots(ax: number, ay: number, w: number, h: number, W: number, H: number): Rect[] {
  const maxX = Math.max(ATLAS_CALLOUT_MARGIN, W - w - ATLAS_CALLOUT_MARGIN)
  const maxY = Math.max(ATLAS_CALLOUT_MARGIN, H - h - ATLAS_CALLOUT_MARGIN)
  const xLo = Math.max(ATLAS_CALLOUT_MARGIN, ax - MAX_RUN - w)
  const xHi = Math.min(maxX, ax + MAX_RUN)
  const out: Rect[] = []
  /* Stacked rows above the anchor, then one hugging row with its bottom
   * on the anchor for when chrome fills the space upstairs. */
  const rows: number[] = []
  for (let row = 0; row <= ROWS; row += 1) rows.push(ay - LEADER_GAP - h - row * (h + BOX_SEP))
  rows.push(ay - h)
  for (const y of rows) {
    for (const s of SHIFTS) {
      out.push({
        x: clamp(ax - w / 2 + s * w, Math.min(xLo, xHi), Math.max(xLo, xHi)),
        y: clamp(y, ATLAS_CALLOUT_MARGIN, maxY),
        w,
        h
      })
    }
  }
  return out
}

interface Placed {
  ax: number
  ay: number
  pip: boolean
  rank: number
  rect: Rect
}

export interface PlacedCallouts {
  offsets: Map<string, CalloutOffset>
  /** Full cards that shrank to pips: render the dot, not the card. */
  pipKeys: ReadonlySet<string>
}

function pipRect(ax: number, ay: number, w: number, h: number, W: number, H: number): Rect {
  return {
    x: clamp(ax - w / 2, ATLAS_CALLOUT_MARGIN, Math.max(ATLAS_CALLOUT_MARGIN, W - w - ATLAS_CALLOUT_MARGIN)),
    y: clamp(ay - h / 2, ATLAS_CALLOUT_MARGIN, Math.max(ATLAS_CALLOUT_MARGIN, H - h - ATLAS_CALLOUT_MARGIN)),
    w,
    h
  }
}

export function layoutCallouts(
  items: AtlasCalloutItem[],
  settled: AnchorMap,
  size: StageSize,
  reserved: ReservedRect[] = [],
  measure: TextMeasurer = createTextMeasurer()
): PlacedCallouts {
  const W = Math.max(0, size.w)
  const H = Math.max(0, size.h)
  const walls: Rect[] = reserved.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }))
  /* Waiting cards claim slots first, so they survive crowding. */
  const rankOf = (item: AtlasCalloutItem): number =>
    item.kind === 'district' ? 0 : item.kind === 'pip' ? 3 : item.waiting ? 1 : 2
  const order = [...items].sort((a, b) => {
    const rank = rankOf(a) - rankOf(b)
    if (rank !== 0) return rank
    const pa = settled.get(a.key)
    const pb = settled.get(b.key)
    return (pa?.y ?? H / 2) - (pb?.y ?? H / 2) || (pa?.x ?? W / 2) - (pb?.x ?? W / 2)
  })
  const boxes = new Map<string, Placed>()
  for (const item of order) {
    const ax = settled.get(item.key)?.x ?? W / 2
    const ay = settled.get(item.key)?.y ?? H / 2
    const { w, h } = calloutSize(item, measure)
    const pip = item.kind === 'pip' || w <= PIP_SIZE
    boxes.set(item.key, {
      ax,
      ay,
      pip,
      rank: rankOf(item),
      rect: pip ? pipRect(ax, ay, w, h, W, H) : { x: 0, y: 0, w, h }
    })
  }
  const spans: CoverSpan[] = []
  for (const item of order) {
    if (item.kind === 'district') continue
    const a = settled.get(item.key)
    if (a === undefined) continue
    const waiting = item.kind === 'part' && item.waiting
    spans.push({
      key: item.key,
      x0: Math.min(a.x, a.groundX) - SPAN_HALF,
      x1: Math.max(a.x, a.groundX) + SPAN_HALF,
      y0: Math.min(a.y, a.groundY) - (waiting ? BEACON_UP : 0),
      y1: Math.max(a.y, a.groundY)
    })
  }
  /* Solids and drops around one box: everyone else plus the walls. */
  const around = (skip: string): { solids: Rect[]; drops: Drop[] } => {
    const solids = [...walls]
    const drops: Drop[] = []
    for (const [k, b] of boxes) {
      if (k === skip) continue
      solids.push(b.rect)
      const seg = leaderSegmentsFor(b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.ax, b.ay)
      if (seg.bottom - seg.top >= 4) drops.push({ x: seg.x, top: seg.top, bottom: seg.bottom })
    }
    return { solids, drops }
  }
  /* Cheapest slot for one box against everyone else; the first clear
   * slot in candidate order wins over any priced fallback. */
  const seat = (key: string): { rect: Rect; hard: number } => {
    const b = boxes.get(key) as Placed
    const { solids, drops } = around(key)
    let win = slots(b.ax, b.ay, b.rect.w, b.rect.h, W, H)[0]
    let winHard = Number.POSITIVE_INFINITY
    let winTotal = Number.POSITIVE_INFINITY
    for (const trial of slots(b.ax, b.ay, b.rect.w, b.rect.h, W, H)) {
      const { hard, total } = trouble(trial, b.ax, b.ay, solids, drops, spans, key)
      if (hard === 0 && total < winTotal) {
        win = trial
        winHard = 0
        winTotal = total
        if (total === Math.abs(b.ax - (trial.x + trial.w / 2)) / 1000) break
      } else if (hard < winHard || (hard === winHard && total < winTotal)) {
        win = trial
        winHard = hard
        winTotal = total
      }
    }
    return { rect: win, hard: winHard }
  }
  for (const item of order) {
    const b = boxes.get(item.key) as Placed
    if (!b.pip) b.rect = seat(item.key).rect
  }
  /* Repair: re-seat boxes while the stage scores dirty. Seen states
   * stop cycles, so this always terminates. Crowded stages (more than a
   * dozen cards) skip the plateau walk and shrink instead. */
  const seen = new Set<string>()
  const crowded = order.length > 12
  const global = (): number => {
    let score = 0
    const all = [...boxes.values()].map((b) => b.rect)
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        if (hits(all[i], all[j], 0)) score += 10000
      }
    }
    for (const wall of walls) for (const r of all) if (hits(r, wall, 0)) score += 10000
    for (const [k, b] of boxes) {
      const seg = leaderSegmentsFor(b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.ax, b.ay)
      if (seg.bottom - seg.top < 4) continue
      const others = [...walls, ...[...boxes].filter(([k2]) => k2 !== k).map(([, v]) => v.rect)]
      for (const o of others) if (dropCrosses(seg.x, seg.top, seg.bottom, o)) score += 100
    }
    return score
  }
  /* Shrink the lowest-priority card in the first hard violation to its
   * pip. Districts and waiting cards never shrink. */
  const orderIndex = new Map(order.map((item, index) => [item.key, index]))
  const pickLower = (a: string, b: string): string | null => {
    const ba = boxes.get(a) as Placed
    const bb = boxes.get(b) as Placed
    // A card that is already a pip has nothing left to give up.
    const canA = ba.rank >= 2 && !ba.pip
    const canB = bb.rank >= 2 && !bb.pip
    if (canA && canB) {
      return (orderIndex.get(a) as number) > (orderIndex.get(b) as number) ? a : b
    }
    if (canA) return a
    if (canB) return b
    return null
  }
  const shrink = (key: string): boolean => {
    const b = boxes.get(key) as Placed
    b.pip = true
    b.rect = pipRect(b.ax, b.ay, PIP_SIZE, PIP_SIZE, W, H)
    pipKeys.add(key)
    return true
  }
  const demoteOne = (): boolean => {
    const entries = [...boxes]
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        if (!hits(entries[i][1].rect, entries[j][1].rect, 0)) continue
        const victim = pickLower(entries[i][0], entries[j][0])
        if (victim !== null) return shrink(victim)
      }
    }
    for (const [k, b] of entries) {
      const seg = leaderSegmentsFor(b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.ax, b.ay)
      if (seg.bottom - seg.top < 4) continue
      for (const wall of walls) {
        if (!dropCrosses(seg.x, seg.top, seg.bottom, wall)) continue
        if (b.rank >= 2 && !b.pip) return shrink(k)
      }
      for (const [k2, o] of entries) {
        if (k2 === k || !dropCrosses(seg.x, seg.top, seg.bottom, o.rect)) continue
        const victim = pickLower(k, k2)
        if (victim !== null) return shrink(victim)
      }
    }
    return false
  }
  const pipKeys = new Set<string>()
  for (let pass = 0; pass < 60; pass += 1) {
    const before = global()
    if (before === 0) break
    if (!crowded) {
      const key = order
        .map((item) => {
          const r = (boxes.get(item.key) as Placed).rect
          return `${Math.round(r.x)},${Math.round(r.y)}`
        })
        .join(';')
      if (!seen.has(key)) {
        seen.add(key)
        /* The globally best single re-seat, including equal-cost moves:
         * a zero-trouble box stepping aside can unblock its neighbour. */
        let pick: { item: AtlasCalloutItem; rect: Rect; after: number } | null = null
        for (const item of order) {
          const b = boxes.get(item.key) as Placed
          if (b.pip) continue
          const saved = b.rect
          for (const trial of slots(b.ax, b.ay, b.rect.w, b.rect.h, W, H)) {
            if (trial.x === saved.x && trial.y === saved.y) continue
            b.rect = trial
            const after = global()
            if (pick === null || after < pick.after) pick = { item, rect: trial, after }
            if (after < before) break
          }
          b.rect = saved
          if (pick !== null && pick.after < before) break
        }
        if (pick !== null && pick.after <= before) {
          ;(boxes.get(pick.item.key) as Placed).rect = pick.rect
          continue
        }
      }
    }
    if (!demoteOne()) break
  }
  const out = new Map<string, CalloutOffset>()
  for (const item of order) {
    const b = boxes.get(item.key) as Placed
    out.set(item.key, { dx: b.rect.x - b.ax, dy: b.rect.y - b.ay, w: b.rect.w, h: b.rect.h })
  }
  return { offsets: out, pipKeys }
}
