/* Slot generation: where a box may sit for its anchor. Stacked rows
 * above the anchor, then one hugging row with its bottom near the anchor
 * for when chrome fills the space upstairs. The hugging row keeps a
 * small gap so the box never touches its own building's outline. Pips
 * sit centred on their anchor. */

export const ATLAS_CALLOUT_MARGIN = 16
export const LEADER_GAP = 26
export const HUGGING_GAP = 6
export const BOX_SEP = 12
export const MAX_RUN = 120
export const MAX_LEADER = 140
const ROWS = 5
const SHIFTS = [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1]

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Drop {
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

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export function slots(
  ax: number,
  ay: number,
  w: number,
  h: number,
  W: number,
  H: number,
  maxRun: number = MAX_RUN,
  shifts: number[] = SHIFTS
): Rect[] {
  const maxX = Math.max(ATLAS_CALLOUT_MARGIN, W - w - ATLAS_CALLOUT_MARGIN)
  const maxY = Math.max(ATLAS_CALLOUT_MARGIN, H - h - ATLAS_CALLOUT_MARGIN)
  const xLo = Math.max(ATLAS_CALLOUT_MARGIN, ax - maxRun - w)
  const xHi = Math.min(maxX, ax + maxRun)
  const out: Rect[] = []
  const rows: number[] = []
  for (let row = 0; row <= ROWS; row += 1) rows.push(ay - LEADER_GAP - h - row * (h + BOX_SEP))
  rows.push(ay - h - HUGGING_GAP)
  for (const y of rows) {
    for (const s of shifts) {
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

export function pipRect(ax: number, ay: number, w: number, h: number, W: number, H: number): Rect {
  return {
    x: clamp(ax - w / 2, ATLAS_CALLOUT_MARGIN, Math.max(ATLAS_CALLOUT_MARGIN, W - w - ATLAS_CALLOUT_MARGIN)),
    y: clamp(ay - h / 2, ATLAS_CALLOUT_MARGIN, Math.max(ATLAS_CALLOUT_MARGIN, H - h - ATLAS_CALLOUT_MARGIN)),
    w,
    h
  }
}
