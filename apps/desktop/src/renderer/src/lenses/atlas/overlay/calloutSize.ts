import type { AtlasBucket } from '../atlasModel'
import type { AtlasCalloutItem } from './calloutTypes'
import { createTextMeasurer, type TextMeasurer } from './textMeasure'

/* Measured boxes: names set the width, so "Community and partners" and
 * "Redemption and rewards" never truncate. The glance line caps at ~220px
 * and ellipsises by design. Layout paints these exact dimensions onto the
 * box (single source of truth), so leaders always meet the box edge. Pips
 * are a fixed 6px dot on their anchor. */

export const PIP_SIZE = 6
export const DISTRICT_SINGLE_H = 36
const DISTRICT_DOUBLE_H = 56

/** The district's status word, if it earns one: decisions first, then the
 * unanimous states. Shared by sizing and rendering so they always agree. */
export function districtStatusWord(
  parts: Array<{ bucket: AtlasBucket }>,
  decisionCount: number
): string | null {
  if (decisionCount === 1) return '1 decision'
  if (decisionCount > 1) return `${decisionCount} decisions`
  if (parts.length > 0 && parts.every((part) => part.bucket === 'done')) return 'done'
  if (parts.length > 0 && parts.every((part) => part.bucket === 'notStarted')) return 'not started'
  return null
}

/** Pips row width: 6px dots with 4px gaps. */
export function pipsWidth(count: number): number {
  return count <= 0 ? 0 : count * 6 + (count - 1) * 4
}

export function calloutSize(
  item: AtlasCalloutItem,
  measure: TextMeasurer = createTextMeasurer()
): { w: number; h: number } {
  if (item.kind === 'pip') return { w: PIP_SIZE, h: PIP_SIZE }
  if (item.kind === 'district') {
    const nameW = measure.width(item.name, 'districtName')
    const word = districtStatusWord(item.parts, item.decisionCount)
    /* Wordless districts shrink to one line — dots beside the title, sized
     * from the inside out — instead of an empty second line. */
    if (word === null) {
      return { w: Math.ceil(nameW + 8 + pipsWidth(item.parts.length)) + 24, h: DISTRICT_SINGLE_H }
    }
    const statusW = measure.width(word, item.decisionCount > 0 ? 'decisions' : 'stateWord')
    const subW = item.parts.length * 10 + 8 + statusW
    return { w: Math.ceil(Math.max(nameW, subW)) + 24, h: DISTRICT_DOUBLE_H }
  }
  const nameW = measure.width(item.title, 'partName')
  const glanceW =
    item.glance === '' ? 0 : Math.min(measure.width(item.glance, 'glance'), 220)
  return { w: Math.ceil(Math.max(nameW, glanceW)) + 36, h: item.glance === '' ? 40 : 58 }
}
