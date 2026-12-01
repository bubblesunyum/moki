import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { buildAtlasTiles } from './atlasModel'
import { buildAtlasAreas, districtPositions } from './atlasAreas'
import { GREATER_BETA } from './sources'
import { ATLAS_FIXTURES } from './atlasFixtures'
import { AtlasCity, CityRoads, buildingSlots, roomySlabSize, type RoadSpec } from './AtlasCity'
import { districtForm } from './atlasAreas'

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'matchMedia')
})

function graphOf(): ReturnType<typeof buildAtlasAreas> {
  return buildAtlasAreas(ATLAS_FIXTURES, buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA), GREATER_BETA)
}

function mockMatchMedia(matches: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: () => ({
      matches,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      onchange: null
    })
  })
}

const BUSY_ROAD: RoadSpec = {
  key: 'Product>Engineering',
  d: 'M26 28 Q40 30 50 46',
  critical: false,
  hot: false,
  dashed: false,
  traffic: 'busy'
}

describe('open district slab', () => {
  const table = { w: 1200, h: 750 }

  it('sizes the slab from the roomy layout, not the fixed CSS box', () => {
    const graph = graphOf()
    const product = graph.areas.find((area) => area.name === 'Product')
    expect(product).toBeDefined()
    const slots = buildingSlots(districtForm('Product'), product?.tiles ?? [], true)
    const slab = roomySlabSize(slots, table.w, table.h)
    /* The roomy file spans ±10.5% plus footprints — wider than the 168px
     * cluster box, so the fixed box would spill. */
    expect(slab.width).toBeGreaterThan(168)
    for (const slot of slots) {
      const halfW = (Math.abs(slot.dx) / 100) * table.w + slot.w / 2
      const halfH = (Math.abs(slot.dy) / 100) * table.h + slot.d / 2
      expect(halfW * 2).toBeLessThanOrEqual(slab.width)
      expect(halfH * 2).toBeLessThanOrEqual(slab.height)
    }
  })

  it('keeps every zoomed building base on the open slab', () => {
    const graph = graphOf()
    const product = graph.areas.find((area) => area.name === 'Product')
    expect(product).toBeDefined()
    const positions = districtPositions(graph.areas.map((area) => area.name))
    const noop = (): void => undefined
    const { container } = render(
      <AtlasCity
        graph={graph}
        positions={positions}
        tableSize={table}
        activeName="Product"
        chain={null}
        chainAreas={null}
        activityKnown
        onOpenDistrict={noop}
        onSelectTile={noop}
        onHoverTile={noop}
      />
    )
    const district = container.querySelector('[data-testid="atlas-district-product"]')
    expect(district).not.toBeNull()
    const slab = district?.querySelector('.city-slab') as HTMLElement | null
    const slabW = Number.parseFloat(slab?.style.width ?? '')
    const slabH = Number.parseFloat(slab?.style.height ?? '')
    expect(Number.isFinite(slabW)).toBe(true)
    expect(Number.isFinite(slabH)).toBe(true)
    /* Slab and buildings share the plane's % space: compare centres in px. */
    const centre = positions.get('Product') as { x: number; y: number }
    const cx = (centre.x / 100) * table.w
    const cy = (centre.y / 100) * table.h
    const buildings = [...container.querySelectorAll('[data-testid^="atlas-building-"]')].filter(
      (building) => {
        const testid = building.getAttribute('data-testid') ?? ''
        return product?.tiles.some((tile) => testid === `atlas-building-${tile.id}`) ?? false
      }
    )
    expect(buildings.length).toBe(product?.tiles.length ?? 0)
    for (const building of buildings) {
      const el = building as HTMLElement
      const bx = (Number.parseFloat(el.style.left) / 100) * table.w
      const by = (Number.parseFloat(el.style.top) / 100) * table.h
      const w = Number.parseFloat(el.style.getPropertyValue('--w'))
      const d = Number.parseFloat(el.style.getPropertyValue('--d'))
      expect(Math.abs(bx - cx) + w / 2).toBeLessThanOrEqual(slabW / 2)
      expect(Math.abs(by - cy) + d / 2).toBeLessThanOrEqual(slabH / 2)
    }
    /* Shut districts keep their fixed CSS boxes (no inline size). */
    const shut = container.querySelector(
      '[data-testid="atlas-district-engineering"] .city-slab'
    ) as HTMLElement | null
    expect(shut?.style.width).toBe('')
  })
})

describe('CityRoads reduced motion', () => {
  it('animates particles along the road by default', () => {
    const { container } = render(<CityRoads roads={[BUSY_ROAD]} />)
    expect(container.querySelectorAll('animateMotion')).toHaveLength(5)
    expect(container.querySelectorAll('[data-dots]')).toHaveLength(0)
  })

  it('renders static dots and no animateMotion under prefers-reduced-motion', () => {
    mockMatchMedia(true)
    const { container } = render(<CityRoads roads={[BUSY_ROAD]} />)
    expect(container.querySelectorAll('animateMotion')).toHaveLength(0)
    expect(container.querySelectorAll('.city-particle')).toHaveLength(0)
    const dots = container.querySelectorAll('[data-dots="Product>Engineering"]')
    expect(dots).toHaveLength(1)
    expect(dots[0].getAttribute('d')).toBe(BUSY_ROAD.d)
  })

  it('still roads stay quiet either way', () => {
    const still: RoadSpec = { ...BUSY_ROAD, traffic: 'still' }
    const plain = render(<CityRoads roads={[still]} />)
    expect(plain.container.querySelectorAll('animateMotion')).toHaveLength(0)
    expect(plain.container.querySelectorAll('[data-dots]')).toHaveLength(0)
    plain.unmount()
    mockMatchMedia(true)
    const reduced = render(<CityRoads roads={[still]} />)
    expect(reduced.container.querySelectorAll('animateMotion')).toHaveLength(0)
    expect(reduced.container.querySelectorAll('[data-dots]')).toHaveLength(0)
  })
})
