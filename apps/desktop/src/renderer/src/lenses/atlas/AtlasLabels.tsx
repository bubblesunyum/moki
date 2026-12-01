import { Text } from '../../ui'
import type { AtlasArea, AtlasAreaGraph, AtlasPoint } from './atlasAreas'
import { districtForm } from './atlasAreas'
import { buildingSlots, type BuildingSlot } from './AtlasCity'

/* Floating labels: every piece of text hovers above the tilted board,
 * screen-aligned and head-on, with a thin leader dropping straight down
 * to the exact board point it names. Anchors are projected through the
 * same perspective + rotateX math the plane uses (scale first, then
 * translate, both about the centre), so labels stay attached as the
 * camera moves and glide on the same 600ms ease. Lifts are reference
 * pixels at a 900px table height, scaled to the real table. */

export const ATLAS_TILT_DEG = 54
export const ATLAS_PERSP = 1100

export interface AtlasCamera {
  /** Plane translate in % (already scaled: tx = -s * (focusX - 50)). */
  tx: number
  ty: number
  /** Plane scale. */
  s: number
}

/* The exact transform list the plane renders for a camera: scale first,
 * then translate, both about the centre, then the tilt. AtlasLens sets
 * this inline for every camera (top fit and zoomed flight) so the board
 * and the label projection below always agree. */
export function planeTransform(camera: AtlasCamera): string {
  return `rotateX(${ATLAS_TILT_DEG}deg) translate(${camera.tx}%, ${camera.ty}%) scale(${camera.s})`
}

export interface AtlasLabelItem {
  key: string
  testid: string
  /** Board anchor in plane %. */
  x: number
  y: number
  title: string
  sub?: string
  /** Decision count chip; hidden when 0/undefined. */
  badge?: number
  /** Wide dossiers wrap instead of forcing one line. */
  wrap?: boolean
  /** Reference pixels the chip floats above its anchor. */
  lift?: number
  dimmed?: boolean
  chained?: boolean
  ariaLabel?: string
  onClick?: () => void
}

export function projectBoardPoint(
  x: number,
  y: number,
  w: number,
  h: number,
  camera: AtlasCamera
): { x: number; y: number } {
  const radians = (ATLAS_TILT_DEG * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const scaledX = (x / 100) * w - w / 2
  const scaledY = (y / 100) * h - h / 2
  const movedX = scaledX * camera.s + (camera.tx / 100) * w
  const movedY = scaledY * camera.s + (camera.ty / 100) * h
  const depth = movedY * sin
  const factor = ATLAS_PERSP / Math.max(1, ATLAS_PERSP - depth)
  return { x: w / 2 + movedX * factor, y: h / 2 + movedY * cos * factor }
}

type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number
]

function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Array(16).fill(0) as Mat4
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      out[row * 4 + col] =
        a[row * 4] * b[col] +
        a[row * 4 + 1] * b[4 + col] +
        a[row * 4 + 2] * b[8 + col] +
        a[row * 4 + 3] * b[12 + col]
    }
  }
  return out
}

/* Reference projection through the exact CSS transform list the plane
 * renders (`rotateX(54deg) translate(tx%, ty%) scale(s)`, transform-origin
 * centre, parent perspective 1100px), composed as generic 4x4 matrices:
 * M = T(origin) · Rx · T · S · T(-origin). CSS applies the list right to
 * left, so scale lands first, then the translate, both about the centre —
 * the unit test projects the same board points through this and through
 * projectBoardPoint, so any order/origin drift between the CSS string and
 * the fast path fails loudly. */
export function cssProjectBoardPoint(
  x: number,
  y: number,
  w: number,
  h: number,
  camera: AtlasCamera
): { x: number; y: number } {
  const radians = (ATLAS_TILT_DEG * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const ox = w / 2
  const oy = h / 2
  const unorigin: Mat4 = [1, 0, 0, -ox, 0, 1, 0, -oy, 0, 0, 1, 0, 0, 0, 0, 1]
  const scale: Mat4 = [camera.s, 0, 0, 0, 0, camera.s, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const shift: Mat4 = [
    1, 0, 0, (camera.tx / 100) * w,
    0, 1, 0, (camera.ty / 100) * h,
    0, 0, 1, 0,
    0, 0, 0, 1
  ]
  const tilt: Mat4 = [1, 0, 0, 0, 0, cos, -sin, 0, 0, sin, cos, 0, 0, 0, 0, 1]
  const reorigin: Mat4 = [1, 0, 0, ox, 0, 1, 0, oy, 0, 0, 1, 0, 0, 0, 0, 1]
  const m = mat4Mul(reorigin, mat4Mul(tilt, mat4Mul(shift, mat4Mul(scale, unorigin))))
  const px = (x / 100) * w
  const py = (y / 100) * h
  const X = m[0] * px + m[1] * py + m[3]
  const Y = m[4] * px + m[5] * py + m[7]
  const Z = m[8] * px + m[9] * py + m[11]
  const factor = ATLAS_PERSP / Math.max(1, ATLAS_PERSP - Z)
  return { x: ox + (X - ox) * factor, y: oy + (Y - oy) * factor }
}

interface LaidLabel {
  item: AtlasLabelItem
  x: number
  y: number
  lift: number
  w: number
  h: number
}

function estimateBox(item: AtlasLabelItem): { w: number; h: number } {
  const rows = (item.badge !== undefined && item.badge > 0 ? 1 : 0) + 1 + (item.sub !== undefined ? 1 : 0)
  const chars = Math.max(item.title.length, item.sub?.length ?? 0)
  return {
    w: item.wrap ? 200 : Math.min(270, 44 + chars * 6.8),
    h: item.wrap ? rows * 20 + 34 : rows * 19 + 16
  }
}

/* Nudge chips up so none overlap and no leader passes behind or through
 * another chip: chips are ordered by building x with staggered heights,
 * then each chip is lifted above any other leader's top that would cross
 * it. Lifts only grow, so the loop settles (or hits the pass cap and keeps
 * the best effort). Leaders stay vertical, still landing on anchors. */
export function layoutLabels(
  items: AtlasLabelItem[],
  size: { w: number; h: number },
  camera: AtlasCamera
): LaidLabel[] {
  const laid = items.map((item) => {
    const point = projectBoardPoint(item.x, item.y, size.w, size.h, camera)
    const box = estimateBox(item)
    return { item, x: point.x, y: point.y, lift: item.lift ?? 14, w: box.w, h: box.h }
  })
  /* Deterministic stagger by building x: neighbours start at distinct
   * heights so vertical leaders rarely share a band with another chip. */
  const byX = [...laid].sort((a, b) => a.x - b.x || a.y - b.y)
  for (const [rank, entry] of byX.entries()) {
    entry.lift += rank * 6
  }
  const GAP = 10
  const LEADER_GAP = 8
  const pushApart = (): boolean => {
    let changed = false
    laid.sort((a, b) => a.y - a.lift - a.h - (b.y - b.lift - b.h))
    for (let i = 1; i < laid.length; i += 1) {
      const prev = laid[i - 1]
      const current = laid[i]
      /* Only chips sharing a horizontal band can collide — distant
       * neighbours keep their own heights and leaders. */
      const prevLeft = prev.x - prev.w / 2
      const prevRight = prev.x + prev.w / 2
      const currentLeft = current.x - current.w / 2
      const currentRight = current.x + current.w / 2
      if (currentLeft >= prevRight || prevLeft >= currentRight) continue
      const prevBottom = prev.y - prev.lift
      const top = current.y - current.lift - current.h
      if (top < prevBottom + GAP) {
        /* Land the chip exactly GAP above the previous chip's top — a
         * fixed placement, so one sweep settles regardless of overlap. */
        const prevTop = prev.y - prev.lift - prev.h
        const currentBottom = current.y - current.lift
        const delta = currentBottom + GAP - prevTop
        if (delta > 0) {
          current.lift += delta
          changed = true
        }
      }
    }
    return changed
  }
  for (let pass = 0; pass < 25; pass += 1) {
    let changed = pushApart()
    for (const target of laid) {
      const targetTop = target.y - target.lift - target.h
      const targetBottom = target.y - target.lift
      const left = target.x - target.w / 2 - 2
      const right = target.x + target.w / 2 + 2
      for (const other of laid) {
        if (other === target) continue
        if (other.x < left || other.x > right) continue
        const leaderTop = other.y - other.lift
        const leaderBottom = other.y
        if (leaderTop < targetBottom + LEADER_GAP && leaderBottom > targetTop - LEADER_GAP) {
          const need = target.y - leaderTop + LEADER_GAP
          if (need > target.lift) {
            target.lift = need
            changed = true
          }
        }
      }
    }
    if (!changed) break
  }
  /* Chips never overlap: the leader pass may have stacked two chips, so
   * settle overlaps last (leader clearance stays best-effort). */
  pushApart()
  return laid
}

export function AtlasLabels({
  items,
  size,
  camera
}: {
  items: AtlasLabelItem[]
  size: { w: number; h: number }
  camera: AtlasCamera
}): React.JSX.Element {
  const laid = layoutLabels(items, size, camera)
  return (
    <div className="atlas-labels" aria-hidden={items.every((item) => item.onClick === undefined)}>
      {laid.map(({ item, x, y, lift }) => {
        const classes = [
          'atlas-label',
          item.dimmed ? 'is-dim' : null,
          item.chained ? 'is-chain' : null
        ]
          .filter(Boolean)
          .join(' ')
        const chipClasses = ['atlas-chip', item.wrap ? 'atlas-chip--wrap' : null]
          .filter(Boolean)
          .join(' ')
        const chip = (
          <>
            {item.badge !== undefined && item.badge > 0 && (
              <span className="atlas-badge" data-testid={`${item.testid}-badge`}>
                {item.badge}
              </span>
            )}
            <Text variant="control-selected" as="span" className="atlas-label-title">
              {item.title}
            </Text>
            {item.sub !== undefined && (
              <Text variant="small" as="span" tone="muted" className="atlas-label-sub">
                {item.sub}
              </Text>
            )}
          </>
        )
        return (
          <div
            key={item.key}
            className={classes}
            style={
              {
                left: `${x}px`,
                top: `${y}px`,
                ['--lift' as string]: `${lift}px`
              } as React.CSSProperties
            }
            data-testid={item.testid}
          >
            {item.onClick === undefined ? (
              <span className={chipClasses}>{chip}</span>
            ) : (
              <button
                type="button"
                className={`${chipClasses} is-clickable`}
                onClick={item.onClick}
                aria-label={item.ariaLabel ?? item.title}
              >
                {chip}
              </button>
            )}
            <span className="atlas-leader" />
          </div>
        )
      })}
    </div>
  )
}

/* How high a district's buildings reach above its centre, in table
 * pixels: the topmost offset (tilt-compressed) plus the tallest box, at
 * the given camera scale. */
export function districtTopClearance(
  slots: BuildingSlot[],
  tableH: number,
  s: number
): number {
  const up = Math.max(0, ...slots.map((slot) => -slot.dy))
  const tall = Math.max(0, ...slots.map((slot) => slot.h))
  return Math.round(((up / 100) * tableH * 0.59 + tall * 0.85) * s + 20 * s)
}

/* Label content: district chips on the table (decision badge + name +
 * status), short per-building dossiers when zoomed in (name + Glance).
 * Anchors are board-% points — the overlay projects them to the screen. */
export function districtLabelItems(
  graph: AtlasAreaGraph,
  positions: Map<string, AtlasPoint>,
  active: AtlasArea | null,
  chain: Set<string> | null,
  chainAreas: Set<string> | null,
  geom: { s: number; tableH: number },
  onOpenDistrict: (name: string) => void,
  onSelectTile: (id: string) => void
): AtlasLabelItem[] {
  if (active === null) {
    return graph.areas.map((area) => {
      const pos = positions.get(area.name) ?? { x: 50, y: 50 }
      const slots = buildingSlots(districtForm(area.name), area.tiles)
      return {
        key: area.name,
        testid: `atlas-label-${area.slug}`,
        x: pos.x,
        y: pos.y,
        title: area.name,
        sub: area.statusWord,
        badge: area.decisionCount,
        lift: districtTopClearance(slots, geom.tableH, geom.s) + 46,
        chained: chainAreas?.has(area.name) ?? false,
        ariaLabel: `${area.name}, ${area.statusWord}`,
        onClick: () => onOpenDistrict(area.name)
      }
    })
  }
  const centre = positions.get(active.name) ?? { x: 50, y: 50 }
  const slots = buildingSlots(districtForm(active.name), active.tiles, true)
  return slots.map((slot) => {
    const chained = chain?.has(slot.tile.id) ?? false
    return {
      key: slot.tile.id,
      testid: `atlas-label-part-${slot.tile.id}`,
      x: centre.x + slot.dx,
      y: centre.y + slot.dy,
      title: slot.tile.title,
      sub: slot.tile.glance === '' ? undefined : slot.tile.glance,
      wrap: true,
      lift: districtTopClearance([slot], geom.tableH, geom.s) + 30,
      chained,
      dimmed: chain !== null && !chained,
      ariaLabel: slot.tile.title,
      onClick: () => onSelectTile(slot.tile.id)
    }
  })
}
