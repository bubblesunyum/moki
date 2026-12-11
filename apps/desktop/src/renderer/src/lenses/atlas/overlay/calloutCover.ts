import type { AnchorMap } from '../scene/contract'
import { leaderSegmentsFor } from './calloutLeader'
import type { AtlasCalloutItem } from './calloutTypes'
import { BOX_SEP, MAX_LEADER, MAX_RUN, type Drop, type Rect } from './calloutSlots'

/* Cover pricing: cards keep off other parts' buildings and other
 * districts' plinths. Every silhouette is padded a few pixels so a card
 * edge merely touching an outline still prices — touches read as
 * failures, only a visible gap passes. A card never pays for a span its
 * own anchor stands inside (its building's sky, its district's ground).
 * Hard faults dominate; soft costs pick among clear slots. Soft stays
 * under 100 so any hard fault always loses. */

const SPAN_HALF = 18
const BEACON_UP = 24
const SPAN_PAD = 3
/** Half-thickness of a priced plinth rim band: the glowing edge reads as
 * cover, the dark platform interior reads as empty ground. */
const RIM_HALF = 5
const COVER_DIVISOR = 60
/** A straight vertical leader reads best: price the horizontal shelf. */
const SHELF_DIVISOR = 50

export interface CoverSpan {
  key: string
  x0: number
  y0: number
  x1: number
  y1: number
}

export function hits(a: Rect, b: Rect, sep: number): boolean {
  return a.x < b.x + b.w + sep && b.x < a.x + a.w + sep && a.y < b.y + b.h + sep && b.y < a.y + a.h + sep
}

export function dropCrosses(x: number, top: number, bottom: number, r: Rect): boolean {
  if (bottom - top < 4 || x <= r.x + 2 || x >= r.x + r.w - 2) return false
  return top < r.y + r.h - 2 && bottom > r.y + 2
}

export function coverArea(trial: Rect, span: CoverSpan): number {
  const w = Math.min(trial.x + trial.w, span.x1) - Math.max(trial.x, span.x0)
  const h = Math.min(trial.y + trial.h, span.y1) - Math.max(trial.y, span.y0)
  return w > 0 && h > 0 ? w * h : 0
}

/** Padded silhouettes of every part, plus every district's plinth rim as
 * four thin edge bands (the ring line reads as cover; the dark platform
 * interior reads as empty ground) — from the anchor map, not just the
 * laid-out items, so district cards in the top view still keep off the
 * buildings and platform rims. Synthetic test anchors without one fall
 * back to the old anchor-to-foot span. */
export function buildCoverSpans(items: AtlasCalloutItem[], settled: AnchorMap): CoverSpan[] {
  const spans: CoverSpan[] = []
  const waitingOf = new Map(items.map((item) => [item.key, item.kind === 'part' && item.waiting]))
  const rimEdge = (key: string, ax0: number, ay0: number, ax1: number, ay1: number): void => {
    spans.push({
      key,
      x0: Math.min(ax0, ax1) - RIM_HALF,
      x1: Math.max(ax0, ax1) + RIM_HALF,
      y0: Math.min(ay0, ay1) - RIM_HALF,
      y1: Math.max(ay0, ay1) + RIM_HALF
    })
  }
  for (const [key, a] of settled) {
    const isPart = key.startsWith('part:')
    const isDistrict = key.startsWith('district:')
    if (!isPart && !isDistrict) continue
    if (isDistrict && a.plinth !== undefined) {
      const p = a.plinth
      /* Four rim edges, not the filled platform. */
      rimEdge(`${key}#rim-n`, p.x0, p.y0, p.x1, p.y0)
      rimEdge(`${key}#rim-s`, p.x0, p.y1, p.x1, p.y1)
      rimEdge(`${key}#rim-w`, p.x0, p.y0, p.x0, p.y1)
      rimEdge(`${key}#rim-e`, p.x1, p.y0, p.x1, p.y1)
      continue
    }
    const sil = a.silhouette
    if (sil !== undefined) {
      spans.push({
        key,
        x0: sil.x0 - SPAN_PAD,
        x1: sil.x1 + SPAN_PAD,
        y0: sil.y0 - SPAN_PAD,
        y1: sil.y1 + SPAN_PAD
      })
      continue
    }
    if (!isPart || !waitingOf.has(key)) continue
    const waiting = waitingOf.get(key) === true
    spans.push({
      key,
      x0: Math.min(a.x, a.groundX) - SPAN_HALF,
      x1: Math.max(a.x, a.groundX) + SPAN_HALF,
      y0: Math.min(a.y, a.groundY) - (waiting ? BEACON_UP : 0),
      y1: Math.max(a.y, a.groundY)
    })
  }
  return spans
}

/** Raw cover area of one trial box. A card never pays for its own span —
 * sitting over its own building's sky is allowed — including its own
 * district's rim edges. */
export function coverOf(trial: Rect, spans: CoverSpan[], selfKey: string): number {
  let total = 0
  for (const span of spans) {
    if (span.key === selfKey || span.key.startsWith(`${selfKey}#`)) continue
    total += coverArea(trial, span)
  }
  return total
}

export function trouble(
  trial: Rect,
  ax: number,
  ay: number,
  solids: Rect[],
  drops: Drop[],
  spans: CoverSpan[],
  selfKey: string,
  maxRun: number = MAX_RUN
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
  if (seg.toX - seg.fromX > maxRun + 0.5) hard += 10000
  soft += coverOf(trial, spans, selfKey) / COVER_DIVISOR
  soft += (seg.toX - seg.fromX) / SHELF_DIVISOR
  soft += Math.max(0, ay - (trial.y + trial.h) - MAX_LEADER) / 20
  soft += Math.abs(ax - (trial.x + trial.w / 2)) / 1000
  return { hard, total: hard + soft }
}
