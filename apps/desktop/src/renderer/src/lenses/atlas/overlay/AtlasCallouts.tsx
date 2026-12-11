import { useEffect, useMemo, useRef } from 'react'
import type { AnchorFeed, AnchorMap, StageSize } from '../scene/contract'
import { layoutCallouts } from './calloutLayout'
import { clampToStage } from './calloutSlots'
import { leaderPathFor } from './calloutLeader'
import { createTextMeasurer } from './textMeasure'
import { DistrictCallout } from './DistrictCallout'
import { PartCallout, PipCallout } from './PartCallout'
import { useCalloutSync } from './useCalloutSync'
import { keyboardFocus, useEscaped } from './calloutFocus'
import type { AtlasCalloutItem, ReservedRect } from './calloutTypes'
import './AtlasCallouts.css'

/* Floating callouts over the 3D city: every word sits screen-aligned and
 * head-on, with a one-elbow leader dropping to its anchor. Layout runs
 * over geometry only (kind, key, texts), so hovering never re-lays —
 * presentation (dimmed, chained) flows around it. Every rendered frame
 * after that moves nodes by `translate3d` straight from the live feed,
 * never through React state, with integer positions so type stays sharp
 * at rest. */

/* One shared empty list: a fresh [] per render would re-run the layout. */
const NO_RESERVED: ReservedRect[] = []
const NO_PRESENCE: ReadonlyMap<string, { dimmed?: boolean; chained?: boolean }> = new Map()

export interface AtlasCalloutsProps {
  /** Geometry: kind, key and texts. Stable across hover. */
  items: AtlasCalloutItem[]
  /** Presentation per key: dimmed and chained. Hover changes this only. */
  presence?: ReadonlyMap<string, { dimmed?: boolean; chained?: boolean }>
  /** Where anchors will land for this view: layout reads this once. */
  settled: AnchorMap
  /** Live anchors, published every frame: nodes follow this directly. */
  feed: AnchorFeed
  size: StageSize
  /** Stage regions callouts must stay out of: HUD, key, open panel. */
  reserved?: ReservedRect[]
  onOpen: (item: AtlasCalloutItem) => void
  onHover?: (item: AtlasCalloutItem | null) => void
}

/* One leader per callout in the shared SVG layer: a path plus the anchor
 * dot. First paint draws from the settled anchors; every frame after
 * that rewrites geometry from the live anchor. React only owns the lit
 * state. */
function AtlasLeader({
  dimmed,
  chained,
  d,
  ax,
  ay,
  register,
  unregister
}: {
  dimmed: boolean
  chained: boolean
  d: string | null
  ax: number
  ay: number
  register: (refs: { path: SVGPathElement | null; dot: SVGCircleElement | null }) => void
  unregister: () => void
}): React.JSX.Element {
  const pathRef = useRef<SVGPathElement | null>(null)
  const dotRef = useRef<SVGCircleElement | null>(null)
  useEffect(() => {
    register({ path: pathRef.current, dot: dotRef.current })
    return unregister
  })
  const classes = ['moki-atlas-leader', chained ? 'is-lit' : null, dimmed ? 'is-dim' : null]
    .filter(Boolean)
    .join(' ')
  return (
    <g className={classes}>
      <path
        ref={pathRef}
        className="moki-atlas-leader-line"
        d={d ?? ''}
        style={d === null ? { display: 'none' } : undefined}
      />
      <circle ref={dotRef} className="moki-atlas-leader-dot" r={1.5} cx={ax} cy={ay} />
    </g>
  )
}

export function AtlasCallouts({
  items,
  presence = NO_PRESENCE,
  settled,
  feed,
  size,
  reserved = NO_RESERVED,
  onOpen,
  onHover
}: AtlasCalloutsProps): React.JSX.Element {
  /* Layout over geometry only: new texts, new settled anchors, a new
   * stage size or new reserved regions re-lay. Hover never touches this.
   * Frame ticks below never touch state. */
  const measure = useMemo(() => createTextMeasurer(), [])
  const layout = useMemo(
    () => layoutCallouts(items, settled, size, reserved, measure),
    [items, settled, size, reserved, measure]
  )
  const placements = layout.offsets
  const nodes = useRef(new Map<string, HTMLDivElement>())
  const leaders = useRef(new Map<string, { path: SVGPathElement | null; dot: SVGCircleElement | null }>())
  useCalloutSync(items, placements, size, feed, nodes.current, leaders.current, reserved)

  /* Focus lights the chain from the keyboard only: the panel returns
   * focus to a callout on close, and that must not dim the city. */
  const escaped = useEscaped()
  const focusItem = (item: AtlasCalloutItem, target: Element): void => {
    if (!escaped.current && keyboardFocus(target)) onHover?.(item)
  }

  return (
    <div className="moki-atlas-callouts" data-testid="atlas-callouts" aria-hidden={false}>
      <svg
        className="moki-atlas-leaders"
        data-testid="atlas-leaders"
        width={size.w}
        height={size.h}
        aria-hidden="true"
      >
        {items.map((item) => {
          const show = presence.get(item.key)
          const offset = placements.get(item.key)
          const anchor = settled.get(item.key)
          const boxX = anchor !== undefined && offset !== undefined ? Math.round(anchor.x + offset.dx) : 0
          const boxY = anchor !== undefined && offset !== undefined ? Math.round(anchor.y + offset.dy) : 0
          const setLeader = (refs: { path: SVGPathElement | null; dot: SVGCircleElement | null }): void => {
            leaders.current.set(item.key, refs)
          }
          const clearLeader = (): void => {
            leaders.current.delete(item.key)
          }
          /* First paint draws from the settled anchors; frame ticks keep
           * it attached to the live ones. */
          const settledD =
            anchor !== undefined && offset !== undefined
              ? leaderPathFor(boxX, boxY, offset.w, offset.h, anchor.x, anchor.y)
              : null
          return (
            <AtlasLeader
              key={`leader-${item.key}`}
              dimmed={show?.dimmed ?? item.dimmed ?? false}
              chained={show?.chained ?? item.chained ?? false}
              d={settledD}
              ax={anchor?.x ?? -10}
              ay={anchor?.y ?? -10}
              register={setLeader}
              unregister={clearLeader}
            />
          )
        })}
      </svg>
      {items.map((item) => {
        const show = presence.get(item.key)
        const dimmed = show?.dimmed ?? item.dimmed ?? false
        const chained = show?.chained ?? item.chained ?? false
        const offset = placements.get(item.key)
        const anchor = settled.get(item.key)
        const hidden = anchor === undefined || offset === undefined
        const { x: boxX, y: boxY } =
          anchor !== undefined && offset !== undefined
            ? clampToStage(anchor.x + offset.dx, anchor.y + offset.dy, offset.w, offset.h, size.w, size.h)
            : { x: 0, y: 0 }
        const pip = item.kind === 'pip' || layout.pipKeys.has(item.key)
        const nodeClasses = [
          'moki-atlas-callout',
          dimmed ? 'is-dim' : null,
          chained ? 'is-chain' : null,
          pip ? 'is-pip' : null,
          hidden ? 'is-hidden' : null
        ]
          .filter(Boolean)
          .join(' ')
        const setNode = (el: HTMLDivElement | null): void => {
          if (el === null) {
            nodes.current.delete(item.key)
          } else {
            nodes.current.set(item.key, el)
          }
        }
        const focusVisible = (target: Element): void => focusItem(item, target)
        return (
          <div
            key={item.key}
            ref={setNode}
            className={nodeClasses}
            data-testid={`atlas-callout-${item.key}`}
            style={{ transform: `translate3d(${boxX}px, ${boxY}px, 0)` }}
          >
            {item.kind === 'district' && offset !== undefined ? (
              <DistrictCallout item={item} offset={offset} onOpen={onOpen} onHover={onHover} onFocusVisible={focusVisible} />
            ) : item.kind === 'part' && !pip && offset !== undefined ? (
              <PartCallout item={item} offset={offset} onOpen={onOpen} onHover={onHover} onFocusVisible={focusVisible} />
            ) : offset !== undefined ? (
              <PipCallout item={item} offset={offset} onOpen={onOpen} onHover={onHover} onFocusVisible={focusVisible} />
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
