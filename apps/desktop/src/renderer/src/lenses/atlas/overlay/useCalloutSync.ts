import { useEffect, useRef } from 'react'
import type { AnchorFeed, AnchorMap, StageSize } from '../scene/contract'
import { clampToStage } from './calloutSlots'
import { leaderPathFor } from './calloutLeader'
import type { AtlasCalloutItem, CalloutOffset, ReservedRect } from './calloutTypes'

/* Move every node and leader from one anchor map: live boxes clamp to
 * the stage, leaders redraw box edge → elbow → anchor with the dot on the
 * anchor. Shared by frame ticks and layout-affecting renders. A callout
 * lives while any of its silhouette shows: the box clamps to the edge and
 * the leader runs to the visible part of the building. It hides only when
 * the building is gone, or when the clamp pushes the box onto the HUD,
 * key or panel. */

type LeaderRefs = { path: SVGPathElement | null; dot: SVGCircleElement | null }

export function syncCalloutNodes(
  items: AtlasCalloutItem[],
  placements: Map<string, CalloutOffset>,
  size: StageSize,
  anchors: AnchorMap,
  nodes: Map<string, HTMLDivElement>,
  leaders: Map<string, LeaderRefs>,
  reserved: ReservedRect[] = []
): void {
  const W = size.w
  const H = size.h
  const round1 = (n: number): number => Math.round(n * 10) / 10
  for (const item of items) {
    const node = nodes.get(item.key)
    const leader = leaders.get(item.key)
    const live = anchors.get(item.key)
    const offset = placements.get(item.key)
    /* Silhouette anchors stay while any of the building shows; legacy
     * point anchors (tests) still need the anchor itself on stage. */
    const sil = live?.silhouette
    const pointOnStage =
      live !== undefined && live.x >= 0 && live.x <= W && live.y >= 0 && live.y <= H
    const onStage =
      live !== undefined && live.visible && (sil !== undefined ? true : pointOnStage)
    /* Integer positions: type stays sharp the moment motion rests. */
    const rawX = Math.round((live?.x ?? 0) + (offset?.dx ?? 0))
    const rawY = Math.round((live?.y ?? 0) + (offset?.dy ?? 0))
    const w = offset?.w ?? 0
    const h = offset?.h ?? 0
    const { x, y } = clampToStage(rawX, rawY, w, h, W, H)
    /* Layout already keeps resting boxes off the HUD, key and panel; only
     * a box the stage edge pushed back can land on them. */
    const underChrome =
      (x !== rawX || y !== rawY) &&
      reserved.some((rect) => x < rect.x + rect.w && rect.x < x + w && y < rect.y + rect.h && rect.y < y + h)
    if (
      node === undefined ||
      leader === undefined ||
      live === undefined ||
      offset === undefined ||
      !onStage ||
      underChrome
    ) {
      if (node !== undefined) {
        node.style.opacity = '0'
        node.style.pointerEvents = 'none'
      }
      if (leader?.path) leader.path.style.display = 'none'
      if (leader?.dot) leader.dot.style.display = 'none'
      continue
    }
    node.style.opacity = ''
    node.style.pointerEvents = ''
    node.style.transform = `translate3d(${x}px, ${y}px, 0)`
    /* Leader lands on the visible part of the building: the anchor
     * clamped into the silhouette's on-stage stretch. */
    const ex =
      sil !== undefined
        ? Math.min(Math.max(live.x, Math.max(0, sil.x0)), Math.min(W, sil.x1))
        : Math.min(Math.max(live.x, 0), W)
    const ey =
      sil !== undefined
        ? Math.min(Math.max(live.y, Math.max(0, sil.y0)), Math.min(H, sil.y1))
        : Math.min(Math.max(live.y, 0), H)
    const d = leaderPathFor(x, y, offset.w, offset.h, ex, ey)
    if (leader.path) {
      if (d === null) leader.path.style.display = 'none'
      else {
        leader.path.style.display = ''
        leader.path.setAttribute('d', d)
      }
    }
    if (leader.dot) {
      leader.dot.style.display = ''
      leader.dot.setAttribute('cx', String(round1(ex)))
      leader.dot.setAttribute('cy', String(round1(ey)))
    }
  }
}

export function useCalloutSync(
  items: AtlasCalloutItem[],
  placements: Map<string, CalloutOffset>,
  size: StageSize,
  feed: AnchorFeed,
  nodes: Map<string, HTMLDivElement>,
  leaders: Map<string, LeaderRefs>,
  reserved: ReservedRect[]
): void {
  const itemsRef = useRef(items)
  itemsRef.current = items
  const placementsRef = useRef(placements)
  placementsRef.current = placements
  const sizeRef = useRef(size)
  sizeRef.current = size
  const reservedRef = useRef(reserved)
  reservedRef.current = reserved
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  const leadersRef = useRef(leaders)
  leadersRef.current = leaders

  /* Frame ticks move nodes in place, never through React state. */
  useEffect(() => {
    const sync = (anchors: AnchorMap): void => {
      syncCalloutNodes(
        itemsRef.current,
        placementsRef.current,
        sizeRef.current,
        anchors,
        nodesRef.current,
        leadersRef.current,
        reservedRef.current
      )
    }
    sync(feed.current())
    return feed.subscribe(sync)
  }, [feed])

  /* Re-sync after any layout-affecting render: frame ticks may pause
   * (hidden windows never run rAF), so boxes and leaders must also
   * follow the latest layout without one. */
  useEffect(() => {
    syncCalloutNodes(items, placements, size, feed.current(), nodes, leaders, reserved)
  }, [feed, items, placements, size, nodes, leaders, reserved])
}
