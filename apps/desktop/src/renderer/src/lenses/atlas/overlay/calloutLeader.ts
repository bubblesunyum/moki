/* Leader geometry, shared by first paint and frame ticks: one
 * continuous line from the box edge to the anchor, with an elbow when
 * the anchor sits outside the box's x-range. Null when the box covers
 * its own anchor (pips never draw a line). */

export function leaderPathFor(
  boxX: number,
  boxY: number,
  w: number,
  h: number,
  ax: number,
  ay: number
): string | null {
  const round1 = (n: number): number => Math.round(n * 10) / 10
  if (ay >= boxY + h) {
    const ex = Math.min(Math.max(ax, boxX), boxX + w)
    return `M${round1(ex)} ${round1(boxY + h)} L${round1(ax)} ${round1(boxY + h)} L${round1(ax)} ${round1(ay)}`
  }
  if (ay <= boxY) {
    const ex = Math.min(Math.max(ax, boxX), boxX + w)
    return `M${round1(ex)} ${round1(boxY)} L${round1(ax)} ${round1(boxY)} L${round1(ax)} ${round1(ay)}`
  }
  if (ax < boxX) return `M${round1(boxX)} ${round1(ay)} L${round1(ax)} ${round1(ay)}`
  if (ax > boxX + w) return `M${round1(boxX + w)} ${round1(ay)} L${round1(ax)} ${round1(ay)}`
  return null
}

/** A placed box's leader as segments: the vertical drop plus the short
 * horizontal shelf along the box edge. The shelf is at most 120px. */
export interface LeaderSegments {
  x: number
  top: number
  bottom: number
  shelfY: number
  fromX: number
  toX: number
}

export function leaderSegmentsFor(
  boxX: number,
  boxY: number,
  w: number,
  h: number,
  ax: number,
  ay: number
): LeaderSegments {
  const shelfY = ay >= boxY + h ? boxY + h : ay <= boxY ? boxY : ay
  const ex = Math.min(Math.max(ax, boxX), boxX + w)
  return {
    x: ax,
    top: Math.min(shelfY, ay),
    bottom: Math.max(shelfY, ay),
    shelfY,
    fromX: Math.min(ex, ax),
    toX: Math.max(ex, ax)
  }
}
