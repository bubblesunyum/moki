import type { AnchorMap, StageSize } from '../scene/contract'
import { PIP_SIZE, calloutSize } from './calloutSize'
import { leaderSegmentsFor } from './calloutLeader'
import { createTextMeasurer, type TextMeasurer } from './textMeasure'
import type { AtlasCalloutItem, CalloutOffset, ReservedRect } from './calloutTypes'
import {
  MAX_RUN,
  pipRect,
  slots,
  type Drop,
  type Rect
} from './calloutSlots'
import {
  buildCoverSpans,
  coverOf,
  dropCrosses,
  hits,
  trouble,
  type CoverSpan
} from './calloutCover'
export { ATLAS_CALLOUT_MARGIN } from './calloutSlots'

/* Pure layout: one offset per callout from its settled anchor. Sorted by
 * priority (districts, then waiting parts, then the rest), each box takes
 * the cheapest slot above its anchor (centred, then shifted, then stacked
 * higher) — hard faults are overlaps, leader crossings and reserved
 * regions; soft costs prefer elbow room, uncovered buildings and plinths,
 * short straight leaders and near slots. A box that still covers a
 * building gets one relaxed re-seat with a longer leader allowance,
 * because empty ground beats a covered building. A repair pass re-seats
 * whatever still troubles; when nothing helps, the lowest-priority card
 * shrinks to its pip, so a crowded stage degrades instead of overlapping.
 * Pips sit on anchors. Only seated boxes count as solids: unseated boxes
 * have no position yet, and their phantoms must not block real slots. */

/** Relaxed leader allowance for one cover-blocked card. */
export const RELAXED_RUN = 220
/** Extra sideways reach for the relaxed seat: empty ground beats cover. */
const RELAXED_SHIFTS = [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1, -1.25, 1.25]
/** A card covering more than this share of its area gets the relaxed seat. */
const COVER_FRACTION = 0.01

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
  const spans: CoverSpan[] = buildCoverSpans(items, settled)
  /* Solids and drops around one box: seated boxes plus the walls.
   * Pips place first and never move, so they count from the start. */
  const seated = new Set<string>()
  for (const [key, b] of boxes) if (b.pip) seated.add(key)
  const around = (skip: string): { solids: Rect[]; drops: Drop[] } => {
    const solids = [...walls]
    const drops: Drop[] = []
    for (const [k, b] of boxes) {
      if (k === skip || !seated.has(k)) continue
      solids.push(b.rect)
      const seg = leaderSegmentsFor(b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.ax, b.ay)
      if (seg.bottom - seg.top >= 4) drops.push({ x: seg.x, top: seg.top, bottom: seg.bottom })
    }
    return { solids, drops }
  }
  /* Cheapest slot for one box against everyone seated so far; the first
   * clear slot in candidate order wins over any priced fallback. */
  const seat = (key: string, maxRun: number = MAX_RUN): { rect: Rect; hard: number } => {
    const b = boxes.get(key) as Placed
    const { solids, drops } = around(key)
    let win = slots(b.ax, b.ay, b.rect.w, b.rect.h, W, H, maxRun)[0]
    let winHard = Number.POSITIVE_INFINITY
    let winTotal = Number.POSITIVE_INFINITY
    for (const trial of slots(b.ax, b.ay, b.rect.w, b.rect.h, W, H, maxRun)) {
      const { hard, total } = trouble(trial, b.ax, b.ay, solids, drops, spans, key, maxRun)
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
    seated.add(item.key)
  }
  /* One relaxed re-seat for cards still covering buildings: empty ground
   * within a longer leader beats sitting on a neighbour. Only a strictly
   * clearer hard-clean slot replaces the seat. */
  for (const item of order) {
    const b = boxes.get(item.key) as Placed
    if (b.pip) continue
    const current = coverOf(b.rect, spans, item.key)
    if (current <= COVER_FRACTION * b.rect.w * b.rect.h) continue
    const { solids, drops } = around(item.key)
    let pick: Rect | null = null
    let pickCover = current
    let pickTotal = Number.POSITIVE_INFINITY
    for (const trial of slots(b.ax, b.ay, b.rect.w, b.rect.h, W, H, RELAXED_RUN, RELAXED_SHIFTS)) {
      const { hard, total } = trouble(trial, b.ax, b.ay, solids, drops, spans, item.key, RELAXED_RUN)
      if (hard !== 0) continue
      const cover = coverOf(trial, spans, item.key)
      if (cover < pickCover || (cover === pickCover && total < pickTotal)) {
        pick = trial
        pickCover = cover
        pickTotal = total
      }
    }
    if (pick !== null) b.rect = pick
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
