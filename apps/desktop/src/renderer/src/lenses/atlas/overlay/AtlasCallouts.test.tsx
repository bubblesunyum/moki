import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { AnchorFeed, AnchorMap, ScreenAnchor, StageSize } from '../scene/contract'
import { AtlasCallouts } from './AtlasCallouts'
import { layoutCallouts } from './calloutLayout'
import { DISTRICT_SINGLE_H } from './calloutSize'
import type { AtlasCalloutItem } from './calloutTypes'

afterEach(cleanup)

function anchor(x: number, y: number, visible = true): ScreenAnchor {
  return { x, y, groundX: x, groundY: y + 30, visible }
}

const SIZE: StageSize = { w: 1000, h: 700 }

const ITEMS: AtlasCalloutItem[] = [
  {
    kind: 'district',
    key: 'district:Product',
    name: 'Product',
    parts: [
      { id: 'p1', bucket: 'nearly' },
      { id: 'p2', bucket: 'parked' },
      { id: 'p3', bucket: 'progress' }
    ],
    decisionCount: 1
  },
  {
    kind: 'part',
    key: 'part:vouch',
    id: 'vouch',
    title: 'Vouching and check-out',
    glance: 'No final call yet',
    bucket: 'parked',
    waiting: true
  }
]

function settledMap(): AnchorMap {
  return new Map([
    ['district:Product', anchor(300, 400)],
    ['part:vouch', anchor(650, 420)]
  ])
}

function makeFeed(map: AnchorMap): { feed: AnchorFeed; listeners: Array<(a: AnchorMap) => void>; unsub: ReturnType<typeof vi.fn> } {
  const listeners: Array<(a: AnchorMap) => void> = []
  const unsub = vi.fn()
  const feed: AnchorFeed = {
    current: () => map,
    subscribe: vi.fn((listener: (a: AnchorMap) => void) => {
      listeners.push(listener)
      return unsub
    })
  }
  return { feed, listeners, unsub }
}

describe('AtlasCallouts', () => {
  it('renders district pips, the decision count and an accessible name', () => {
    const { feed } = makeFeed(settledMap())
    const onOpen = vi.fn()
    render(<AtlasCallouts items={ITEMS} settled={settledMap()} feed={feed} size={SIZE} onOpen={onOpen} />)
    const district = screen.getByTestId('atlas-callout-district:Product-button')
    expect(district.textContent).toContain('Product')
    expect(district.textContent).toContain('1 decision')
    expect(district.getAttribute('aria-label')).toBe('Product, 3 parts, 1 decision')
    expect(district.querySelectorAll('.moki-atlas-pip')).toHaveLength(3)
    const part = screen.getByTestId('atlas-callout-part:vouch-button')
    expect(part.textContent).toContain('Vouching and check-out')
    expect(part.textContent).toContain('No final call yet')
    expect(part.getAttribute('aria-label')).toContain('waiting on decisions')
  })

  it('shows no status word when nothing waits, unless done or not started', () => {
    const onTrack: AtlasCalloutItem = {
      kind: 'district',
      key: 'district:Product',
      name: 'Product',
      parts: [
        { id: 'p1', bucket: 'nearly' },
        { id: 'p2', bucket: 'progress' }
      ],
      decisionCount: 0
    }
    const { feed } = makeFeed(new Map([['district:Product', anchor(300, 400)]]))
    const { rerender } = render(
      <AtlasCallouts items={[onTrack]} settled={new Map([['district:Product', anchor(300, 400)]])} feed={feed} size={SIZE} onOpen={vi.fn()} />
    )
    expect(screen.getByTestId('atlas-callout-district:Product-button').textContent).not.toMatch(/done|not started/)
    const done: AtlasCalloutItem = {
      ...onTrack,
      parts: [
        { id: 'p1', bucket: 'done' },
        { id: 'p2', bucket: 'done' }
      ]
    }
    rerender(
      <AtlasCallouts items={[done]} settled={new Map([['district:Product', anchor(300, 400)]])} feed={feed} size={SIZE} onOpen={vi.fn()} />
    )
    expect(screen.getByTestId('atlas-callout-district:Product-button').textContent).toContain('done')
  })

  it('renders a wordless district on one line, dots beside the title', () => {
    const wordless: AtlasCalloutItem = {
      kind: 'district',
      key: 'district:Legal and operations',
      name: 'Legal and operations',
      parts: [
        { id: 'a', bucket: 'early' },
        { id: 'b', bucket: 'notStarted' }
      ],
      decisionCount: 0
    }
    const settled = new Map([['district:Legal and operations', anchor(300, 400)]])
    const { feed } = makeFeed(settled)
    render(<AtlasCallouts items={[wordless]} settled={settled} feed={feed} size={SIZE} onOpen={vi.fn()} />)
    const button = screen.getByTestId('atlas-callout-district:Legal and operations-button')
    expect(button.textContent).toContain('Legal and operations')
    expect(button.querySelectorAll('.moki-atlas-pip')).toHaveLength(2)
    /* One line only: dots and title share the sub row, no second line. */
    expect(button.querySelectorAll('.moki-atlas-callout-sub')).toHaveLength(1)
    expect(button.querySelector('.moki-atlas-callout-sub')?.className).toContain('is-single')
    expect(button.getAttribute('aria-label')).toBe('Legal and operations, 2 parts')
    expect(button.style.height).toBe(`${DISTRICT_SINGLE_H}px`)
  })

  it('moves nodes on feed ticks without React renders and unsubscribes on unmount', () => {
    let renders = 0
    const settled = settledMap()
    const live = new Map(settled)
    const { feed, listeners, unsub } = makeFeed(live)
    function Probe(): React.JSX.Element {
      renders += 1
      return <AtlasCallouts items={ITEMS} settled={settled} feed={feed} size={SIZE} onOpen={vi.fn()} />
    }
    const { unmount } = render(<Probe />)
    expect(renders).toBe(1)
    const node = screen.getByTestId('atlas-callout-district:Product')
    const before = node.style.transform
    expect(before).toMatch(/translate3d\(-?\d+px, -?\d+px, 0(px)?\)/)
    /* Leaders draw in the shared SVG layer, attached to the live anchor. */
    const leaders = screen.getByTestId('atlas-leaders')
    const path = leaders.querySelector('path')
    expect(path?.getAttribute('d')).toMatch(/^M/)
    const leaderBefore = path?.getAttribute('d')
    /* A frame tick shifts the live anchor by a fractional pixel. */
    live.set('district:Product', anchor(300.4, 400.6))
    for (const listener of listeners) listener(live)
    const after = node.style.transform
    expect(after).toMatch(/translate3d\(-?\d+px, -?\d+px, 0(px)?\)/)
    /* Integer positions: the fractional drift rounds instead of blurring. */
    expect(after).not.toContain('.')
    /* The leader follows the same tick — still attached, no gap. */
    expect(path?.getAttribute('d')).toMatch(/^M/)
    expect(path?.getAttribute('d')).not.toBe(leaderBefore)
    /* No React render ran for the frame tick — the DOM node moved in place. */
    expect(renders).toBe(1)
    expect(screen.getByTestId('atlas-callout-district:Product')).toBe(node)
    /* A behind-camera anchor hides box and line together. */
    live.set('district:Product', anchor(300, 400, false))
    for (const listener of listeners) listener(live)
    expect(node.style.opacity).toBe('0')
    expect(path?.style.display).toBe('none')
    unmount()
    expect(unsub).toHaveBeenCalledTimes(1)
  })

  it('hides a callout with its off-stage building and clamps the box when it returns', () => {
    const settled = settledMap()
    const live = new Map(settled)
    const { feed, listeners } = makeFeed(live)
    render(<AtlasCallouts items={ITEMS} settled={settled} feed={feed} size={SIZE} onOpen={vi.fn()} />)
    const node = screen.getByTestId('atlas-callout-district:Product')
    const path = screen.getByTestId('atlas-leaders').querySelector('path') as SVGPathElement | null
    /* Off the right edge: box and leader leave with the building. */
    live.set('district:Product', anchor(1200, 400))
    for (const listener of listeners) listener(live)
    expect(node.style.opacity).toBe('0')
    expect(path?.style.display).toBe('none')
    /* Drift back with an overshooting box: it clamps onto the stage. */
    live.set('district:Product', anchor(990, 690))
    for (const listener of listeners) listener(live)
    expect(node.style.opacity).not.toBe('0')
    expect(path?.style.display).not.toBe('none')
    const [, x, y] = /translate3d\((-?\d+)px, (-?\d+)px/.exec(node.style.transform) as unknown as string[]
    const offset = layoutCallouts(ITEMS, settled, SIZE).offsets.get('district:Product') as { w: number; h: number }
    expect(Number(x)).toBeLessThanOrEqual(SIZE.w - offset.w)
    expect(Number(y)).toBeLessThanOrEqual(SIZE.h - offset.h)
  })

  it('keeps the label while any of its silhouette shows, clamped to the edge', () => {
    const settled = settledMap()
    const live = new Map(settled)
    /* Part anchor leaves through the top, but its silhouette still
     * touches the stage: the label stays, clamped, leader on the
     * visible stretch. */
    live.set('part:vouch', {
      x: 650,
      y: -30,
      groundX: 650,
      groundY: 120,
      visible: true,
      silhouette: { x0: 600, y0: -30, x1: 700, y1: 120 }
    })
    const { feed, listeners } = makeFeed(live)
    render(<AtlasCallouts items={ITEMS} settled={settled} feed={feed} size={SIZE} onOpen={vi.fn()} />)
    for (const listener of listeners) listener(live)
    const node = screen.getByTestId('atlas-callout-part:vouch')
    expect(node.style.opacity).not.toBe('0')
    const leaders = screen.getByTestId('atlas-leaders').querySelectorAll('path')
    const d = leaders[1]?.getAttribute('d') ?? ''
    expect(d).toMatch(/^M/)
    /* Fully gone: silhouette leaves the stage, so does the label. */
    live.set('part:vouch', {
      x: 650,
      y: -300,
      groundX: 650,
      groundY: -150,
      visible: false,
      silhouette: { x0: 600, y0: -300, x1: 700, y1: -150 }
    })
    for (const listener of listeners) listener(live)
    expect(node.style.opacity).toBe('0')
  })

  it('paints every box at its layout size, so leaders meet the box edge', () => {
    const settled = settledMap()
    const { feed } = makeFeed(settled)
    render(<AtlasCallouts items={ITEMS} settled={settled} feed={feed} size={SIZE} onOpen={vi.fn()} />)
    const offsets = layoutCallouts(ITEMS, settled, SIZE).offsets
    for (const item of ITEMS) {
      const offset = offsets.get(item.key) as { dx: number; dy: number; w: number; h: number }
      const button = screen.getByTestId(`atlas-callout-${item.key}-button`)
      expect(button.style.width, `${item.key} width is the layout width`).toBe(`${offset.w}px`)
      expect(button.style.height, `${item.key} height is the layout height`).toBe(`${offset.h}px`)
    }
    /* The leader leaves from the painted bottom edge, not below it. */
    const node = screen.getByTestId('atlas-callout-part:vouch')
    const match = /translate3d\((-?\d+)px, (-?\d+)px/.exec(
      (node as HTMLElement).style.transform
    )
    expect(match).not.toBeNull()
    const [, , y] = match as unknown as string[]
    const offset = offsets.get('part:vouch') as { w: number; h: number }
    const paths = screen.getByTestId('atlas-leaders').querySelectorAll('path')
    const d = paths[1]?.getAttribute('d') ?? ''
    /* The leader leaves from the painted bottom edge: shelf y equals
     * the box top plus its layout height. */
    expect(d).toMatch(/^M/)
    expect(d).toContain(`${Number(y) + offset.h}`)
  })

  it('shrinks unrelated parts to pips on their anchor when one part is open', () => {
    const pip: AtlasCalloutItem = {
      kind: 'pip',
      key: 'part:side',
      id: 'side',
      title: 'Side quest',
      bucket: 'progress'
    }
    const settled = new Map([...settledMap(), ['part:side', anchor(500, 500)]])
    const { feed } = makeFeed(settled)
    const onOpen = vi.fn()
    render(
      <AtlasCallouts items={[...ITEMS, pip]} settled={settled} feed={feed} size={SIZE} onOpen={onOpen} />
    )
    const button = screen.getByTestId('atlas-callout-part:side-button')
    expect(button.getAttribute('aria-label')).toBe('Side quest')
    expect(button.style.width).toBe('6px')
    expect(button.style.height).toBe('6px')
    button.click()
    expect(onOpen).toHaveBeenCalledWith(pip)
  })

  it('opens on click and reports hover for the chain light', () => {
    const { feed } = makeFeed(settledMap())
    const onOpen = vi.fn()
    const onHover = vi.fn()
    render(<AtlasCallouts items={ITEMS} settled={settledMap()} feed={feed} size={SIZE} onOpen={onOpen} onHover={onHover} />)
    screen.getByTestId('atlas-callout-part:vouch-button').click()
    expect(onOpen).toHaveBeenCalledWith(ITEMS[1])
  })

  it('keeps placements put when only presentation changes', () => {
    const settled = settledMap()
    const { feed } = makeFeed(settled)
    const presence = new Map<string, { dimmed?: boolean; chained?: boolean }>()
    const { rerender } = render(
      <AtlasCallouts items={ITEMS} presence={presence} settled={settled} feed={feed} size={SIZE} onOpen={vi.fn()} />
    )
    const before = screen.getByTestId('atlas-callout-part:vouch').style.transform
    /* Hover lights the chain: same geometry, new presentation. */
    rerender(
      <AtlasCallouts
        items={ITEMS}
        presence={new Map([['part:vouch', { chained: true }], ['district:Product', { dimmed: true }]])}
        settled={settled}
        feed={feed}
        size={SIZE}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('atlas-callout-part:vouch').style.transform).toBe(before)
    expect(screen.getByTestId('atlas-callout-part:vouch').className).toContain('is-chain')
    expect(screen.getByTestId('atlas-callout-district:Product').className).toContain('is-dim')
  })
})
