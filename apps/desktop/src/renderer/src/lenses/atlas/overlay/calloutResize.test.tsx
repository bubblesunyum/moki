import { describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach } from 'vitest'
import type { AnchorFeed, AnchorMap, ScreenAnchor } from '../scene/contract'
import { AtlasCallouts } from './AtlasCallouts'
import type { AtlasCalloutItem } from './calloutTypes'

afterEach(cleanup)

function anchor(x: number, y: number): ScreenAnchor {
  return { x, y, groundX: x, groundY: y + 30, visible: true }
}

const ITEMS: AtlasCalloutItem[] = [
  {
    kind: 'district',
    key: 'district:East',
    name: 'East',
    parts: [{ id: 'e1', bucket: 'progress' }],
    decisionCount: 0
  },
  {
    kind: 'district',
    key: 'district:West',
    name: 'West',
    parts: [{ id: 'w1', bucket: 'progress' }],
    decisionCount: 0
  }
]

/* Settled for a 1000x700 stage, live anchors in a 1376x956 stage: the
 * mount race. After the parent rerenders at the real size, every
 * on-stage callout must be visible again. */
describe('resize race', () => {
  it('recovers callouts hidden by a size mismatch', () => {
    const small = new Map<string, ScreenAnchor>([
      ['district:East', anchor(800, 400)],
      ['district:West', anchor(200, 400)]
    ])
    const big = new Map<string, ScreenAnchor>([
      ['district:East', anchor(1100, 500)],
      ['district:West', anchor(300, 500)]
    ])
    let live: AnchorMap = small
    const listeners: Array<(a: AnchorMap) => void> = []
    const feed: AnchorFeed = {
      current: () => live,
      subscribe: (fn) => {
        listeners.push(fn)
        return () => undefined
      }
    }
    const { rerender } = render(
      <AtlasCallouts
        items={ITEMS}
        settled={small}
        feed={feed}
        size={{ w: 1000, h: 700 }}
        onOpen={vi.fn()}
      />
    )
    for (const fn of listeners) fn(live)
    /* Real size arrives: new settled map, new stage size, live anchors
     * already in the real frame. */
    rerender(
      <AtlasCallouts items={ITEMS} settled={big} feed={feed} size={{ w: 1376, h: 956 }} onOpen={vi.fn()} />
    )
    live = big
    for (const fn of listeners) fn(live)
    expect(screen.getByTestId('atlas-callout-district:East').style.opacity).not.toBe('0')
    expect(screen.getByTestId('atlas-callout-district:West').style.opacity).not.toBe('0')
  })
})
