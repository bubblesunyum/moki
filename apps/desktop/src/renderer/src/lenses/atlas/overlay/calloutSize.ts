import type { AtlasCalloutItem } from './calloutTypes'
import { createTextMeasurer, type TextMeasurer } from './textMeasure'

/* Measured boxes: names set the width, so "Community and partners" and
 * "Redemption and rewards" never truncate. The glance line caps at ~220px
 * and ellipsises by design. Layout paints these exact dimensions onto the
 * box (single source of truth), so leaders always meet the box edge. Pips
 * are a fixed 6px dot on their anchor. */

export const PIP_SIZE = 6

export function calloutSize(
  item: AtlasCalloutItem,
  measure: TextMeasurer = createTextMeasurer()
): { w: number; h: number } {
  if (item.kind === 'pip') return { w: PIP_SIZE, h: PIP_SIZE }
  if (item.kind === 'district') {
    const nameW = measure.width(item.name, 'districtName')
    const statusW =
      item.decisionCount > 0
        ? measure.width(
            `${item.decisionCount} decision${item.decisionCount === 1 ? '' : 's'}`,
            'decisions'
          )
        : item.parts.length > 0 &&
            item.parts.every((part) => part.bucket === 'done')
          ? measure.width('done', 'stateWord')
          : item.parts.length > 0 &&
              item.parts.every((part) => part.bucket === 'notStarted')
            ? measure.width('not started', 'stateWord')
            : 0
    const subW = item.parts.length * 10 + (statusW > 0 ? 8 + statusW : 0)
    return { w: Math.ceil(Math.max(nameW, subW)) + 24, h: 56 }
  }
  const nameW = measure.width(item.title, 'partName')
  const glanceW =
    item.glance === '' ? 0 : Math.min(measure.width(item.glance, 'glance'), 220)
  return { w: Math.ceil(Math.max(nameW, glanceW)) + 36, h: item.glance === '' ? 40 : 58 }
}
