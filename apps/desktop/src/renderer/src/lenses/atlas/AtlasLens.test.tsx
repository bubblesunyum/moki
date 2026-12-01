import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { NotionQueryDataSourceResult } from '../../../../../../../packages/protocol/src/index'
import { RpcProvider } from '../../rpc/provider'
import { AtlasLens } from './AtlasLens'
import { ATLAS_FIXTURES } from './atlasFixtures'
import { districtPositions, fitCamera, zoomCamera } from './atlasAreas'

const PRODUCT_ID = '41e27adf-afd7-81d4-ace0-e8b8ff9e9110'
const VOUCHING_ID = '41e27adf-afd7-818b-b90e-dffb6fed36c2'
const BUILD_ID = '41e27adf-afd7-8110-8614-f74cc0e04e1f'

afterEach(() => {
  cleanup()
  delete (window as unknown as { moki?: unknown }).moki
  window.history.replaceState({}, '', '/')
})

function setBridge(
  respond: (method: string, params?: { dataSourceId?: string }) => Promise<unknown>
): { openExternal: ReturnType<typeof vi.fn> } {
  const openExternal = vi.fn().mockResolvedValue(undefined)
  ;(window as unknown as { moki: unknown }).moki = {
    call: (method: string, params?: { dataSourceId?: string }) => respond(method, params),
    on: () => () => {},
    openExternal
  }
  return { openExternal }
}

function renderLens(): void {
  render(
    <RpcProvider>
      <AtlasLens />
    </RpcProvider>
  )
}

function okBridge(): void {
  const result: NotionQueryDataSourceResult = { status: 'ok', rows: ATLAS_FIXTURES }
  setBridge((method) => {
    if (method === 'notion.queryDataSource') return Promise.resolve(result)
    return Promise.reject(new Error(`unexpected method ${method}`))
  })
}

/* The floating labels are buttons inside a positioned wrapper. */
function clickLabel(testid: string): void {
  fireEvent.click(within(screen.getByTestId(testid)).getByRole('button'))
}

describe('AtlasLens', () => {
  it('shows 5 districts with floating decision badges and no part names', () => {
    renderLens()
    expect(document.querySelectorAll('[data-testid^="atlas-district-"]')).toHaveLength(5)
    expect(document.querySelectorAll('[data-testid^="atlas-building-"]')).toHaveLength(13)
    /* Labels float above the board, one per district. */
    for (const [slug, name] of [
      ['strategy', 'Strategy'],
      ['product', 'Product'],
      ['engineering', 'Engineering'],
      ['community-and-partners', 'Community and partners'],
      ['legal-and-operations', 'Legal and operations']
    ] as const) {
      expect(screen.getByTestId(`atlas-label-${slug}`).textContent).toContain(name)
    }
    /* Decision badges: Product 2, Strategy 1, Engineering 1, others hidden. */
    expect(screen.getByTestId('atlas-label-product-badge').textContent).toBe('2')
    expect(screen.getByTestId('atlas-label-strategy-badge').textContent).toBe('1')
    expect(screen.getByTestId('atlas-label-engineering-badge').textContent).toBe('1')
    expect(screen.queryByTestId('atlas-label-community-and-partners-badge')).toBeNull()
    expect(screen.queryByTestId('atlas-label-legal-and-operations-badge')).toBeNull()
    /* Top level reads districts plus one status line each — no parts. */
    expect(screen.getByTestId('atlas-label-product').textContent).toContain('2 decisions')
    expect(screen.getByTestId('atlas-label-strategy').textContent).toContain('1 decision')
    expect(screen.getByTestId('atlas-label-community-and-partners').textContent).toContain('on track')
    expect(screen.getByTestId('atlas-label-legal-and-operations').textContent).toContain('not started')
    expect(screen.queryByText('Product flows')).toBeNull()
    expect(screen.queryByText('Vouching and check-out')).toBeNull()
  })

  it('draws district roads with traffic and wider critical roads', () => {
    renderLens()
    const svg = screen.getByTestId('atlas-roads')
    expect(svg.tagName).toBe('svg')
    /* Seven aggregated district pairs, dependency → dependent. */
    expect(document.querySelector('[data-edge="Strategy>Product"]')).not.toBeNull()
    expect(document.querySelector('[data-edge="Product>Engineering"]')).not.toBeNull()
    /* The critical chain's road steps run wider. */
    const critical = [...document.querySelectorAll('.city-road.is-critical')].map((road) =>
      road.getAttribute('data-edge')
    )
    expect(critical).toEqual(['Engineering>Legal and operations', 'Product>Engineering'])
    /* Busy roads carry five particles; the quiet corner trickles. */
    expect(document.querySelectorAll('[data-road="Strategy>Product"]').length).toBe(5)
    expect(document.querySelectorAll('[data-road="Strategy>Legal and operations"]').length).toBe(2)
  })

  it('clicking a district unfolds its buildings with labels; Escape flies back out', async () => {
    renderLens()
    clickLabel('atlas-label-product')
    expect(screen.getByTestId('atlas-crumb').textContent).toContain('Product')
    /* One floating dossier per building. */
    expect(screen.getByTestId(`atlas-label-part-${VOUCHING_ID}`).textContent).toContain(
      'Vouching and check-out'
    )
    expect(screen.getByTestId(`atlas-label-part-${PRODUCT_ID}`).textContent).toContain(
      '65 screens across 9 flows'
    )
    /* Other districts' buildings stay unlabeled. */
    expect(screen.queryByTestId(`atlas-label-part-${BUILD_ID}`)).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId(`atlas-label-part-${VOUCHING_ID}`)).toBeNull()
    })
    expect(document.querySelectorAll('[data-testid^="atlas-district-"]')).toHaveLength(5)
  })

  it('building click opens the detail; Escape returns to the district', async () => {
    okBridge()
    renderLens()
    await screen.findByTestId('atlas-label-product')
    clickLabel('atlas-label-product')
    fireEvent.click(screen.getByTestId(`atlas-building-${VOUCHING_ID}`))
    const dialog = await screen.findByTestId('atlas-detail-card')
    expect(dialog.getAttribute('aria-label')).toBe('Vouching and check-out')
    expect(dialog.textContent).toContain('Waiting on decisions')
    expect(dialog.textContent).toContain('No final call on Nov 20')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    })
    /* Back in the district, not on the table. */
    expect(screen.getByTestId('atlas-label-part-41e27adf-afd7-818b-b90e-dffb6fed36c2')).toBeDefined()
    expect(screen.getByTestId('atlas-crumb').textContent).toContain('Product')
  })

  it('hovering a building lights its dependency chain', () => {
    renderLens()
    clickLabel('atlas-label-product')
    const product = screen.getByTestId(`atlas-building-${PRODUCT_ID}`)
    fireEvent.mouseEnter(product)
    expect(screen.getByTestId('atlas-view').className).toContain('has-hover')
    /* Chain lights; unrelated buildings in the same district dim. */
    expect(screen.getByTestId(`atlas-building-${PRODUCT_ID}`).className).toContain('is-chain')
    fireEvent.mouseLeave(product)
    expect(screen.getByTestId('atlas-view').className).not.toContain('has-hover')
  })

  it('opens the row url in Notion from the detail', async () => {
    const { openExternal } = setBridge((method) => {
      if (method === 'notion.queryDataSource') {
        const result: NotionQueryDataSourceResult = { status: 'ok', rows: ATLAS_FIXTURES }
        return Promise.resolve(result)
      }
      return Promise.reject(new Error(`unexpected method ${method}`))
    })
    renderLens()
    await screen.findByTestId('atlas-label-product')
    clickLabel('atlas-label-product')
    fireEvent.click(screen.getByTestId(`atlas-building-${VOUCHING_ID}`))
    await screen.findByTestId('atlas-detail-card')
    fireEvent.click(screen.getByRole('button', { name: 'Open in Notion' }))
    expect(openExternal).toHaveBeenCalledWith(
      'https://app.notion.com/41e27adfafd7818bb90edffb6fed36c2'
    )
  })

  it('clicking outside or Back closes the detail', async () => {
    okBridge()
    renderLens()
    await screen.findByTestId('atlas-label-product')
    clickLabel('atlas-label-product')
    fireEvent.click(screen.getByTestId(`atlas-building-${VOUCHING_ID}`))
    await screen.findByTestId('atlas-detail-card')
    fireEvent.mouseDown(screen.getByTestId('atlas-detail'))
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    })
    fireEvent.click(screen.getByTestId(`atlas-building-${VOUCHING_ID}`))
    await screen.findByTestId('atlas-detail-card')
    fireEvent.click(screen.getByRole('button', { name: 'Back to map' }))
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    })
  })

  it('districts and buildings are keyboard-focusable', () => {
    renderLens()
    const product = screen.getByTestId('atlas-district-product')
    expect(product.tagName).toBe('BUTTON')
    product.focus()
    expect(document.activeElement).toBe(product)
    fireEvent.click(product)
    const vouching = screen.getByTestId(`atlas-building-${VOUCHING_ID}`)
    expect(vouching.tagName).toBe('BUTTON')
  })

  it('warns and trickles when no row carries activity', async () => {
    const rows = ATLAS_FIXTURES.map(({ lastEditedTime: _dropped, ...row }) => row)
    setBridge((method) => {
      if (method === 'notion.queryDataSource') {
        const result: NotionQueryDataSourceResult = { status: 'ok', rows }
        return Promise.resolve(result)
      }
      return Promise.reject(new Error(`unexpected method ${method}`))
    })
    renderLens()
    await screen.findByTestId('atlas-district-product')
    expect(screen.getByText('activity unknown')).toBeDefined()
    /* Every road runs the slow default trickle: one particle each. */
    expect(document.querySelectorAll('[data-road="Strategy>Product"]').length).toBe(1)
  })

  it('shows one line with no districts when Notion is signed out', async () => {
    setBridge((method) => {
      if (method === 'notion.queryDataSource') {
        const result: NotionQueryDataSourceResult = { status: 'signed_out', rows: [] }
        return Promise.resolve(result)
      }
      return Promise.reject(new Error(`unexpected method ${method}`))
    })
    renderLens()
    expect(await screen.findByLabelText('Atlas needs Notion sign-in')).toBeDefined()
    expect(document.querySelectorAll('[data-testid^="atlas-district-"]')).toHaveLength(0)
  })

  it('shows one line when the helper is unreachable', async () => {
    setBridge(() => Promise.reject(new Error('down')))
    renderLens()
    expect(await screen.findByLabelText('Atlas is unreachable')).toBeDefined()
    expect(document.querySelectorAll('[data-testid^="atlas-district-"]')).toHaveLength(0)
  })

  it('stays quiet while loading', () => {
    setBridge(() => new Promise<unknown>(() => {}))
    renderLens()
    expect(screen.getByLabelText('Loading Atlas')).toBeDefined()
    expect(document.querySelectorAll('[data-testid^="atlas-district-"]')).toHaveLength(0)
  })

  it('keeps its styles token-bound: no raw hex, rgba or font-size in the lens CSS', () => {
    const css = readFileSync(
      join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/atlas/AtlasLens.css'),
      'utf8'
    )
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/rgba\(/)
    expect(css).not.toMatch(/font-size/)
  })

  it('opens one district at rest with mokiAtlasArea', async () => {
    okBridge()
    window.history.replaceState({}, '', '/?mokiAtlasArea=Product')
    renderLens()
    await waitFor(() => {
      expect(screen.getByTestId('atlas-crumb').textContent).toContain('Product')
    })
    expect(screen.getByTestId(`atlas-label-part-${PRODUCT_ID}`)).toBeDefined()
  })

  it('opens one part at rest with mokiAtlasDetail', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasDetail=${PRODUCT_ID}`)
    renderLens()
    const dialog = await screen.findByTestId('atlas-detail-card')
    expect(dialog.getAttribute('aria-label')).toBe('Product flows')
    /* The detail rests over its district. */
    expect(screen.getByTestId('atlas-crumb').textContent).toContain('Product')
  })

  it('lights one chain at rest with mokiAtlasHover', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasHover=${PRODUCT_ID}`)
    renderLens()
    await waitFor(() => {
      expect(screen.getByTestId('atlas-label-product').className).toContain('is-chain')
    })
  })

  it('warns and stays shut for unknown capture ids', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      okBridge()
      window.history.replaceState({}, '', '/?mokiAtlasArea=nope&mokiAtlasDetail=nope')
      renderLens()
      await screen.findByTestId('atlas-district-product')
      await waitFor(() => {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('mokiAtlasArea'))
      })
      expect(screen.queryByTestId('atlas-crumb')).toBeNull()
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    } finally {
      warn.mockRestore()
    }
  })

  function expectPlaneTransform(actual: string | undefined, tx: number, ty: number, s: number): void {
    /* cssstyle serializes to 5 decimals — compare the numbers, not the string. */
    const match = /rotateX\((.+)deg\) translate\((.+)%, (.+)%\) scale\((.+)\)/.exec(actual ?? '')
    expect(match).not.toBeNull()
    const [, deg, atx, aty, as] = match as unknown as string[]
    expect(Number(deg)).toBeCloseTo(54, 5)
    expect(Number(atx)).toBeCloseTo(tx, 5)
    expect(Number(aty)).toBeCloseTo(ty, 5)
    expect(Number(as)).toBeCloseTo(s, 5)
  }

  it('renders the top-view fit camera on the plane so labels agree with the board', () => {
    renderLens()
    const names = [
      'Strategy',
      'Product',
      'Engineering',
      'Community and partners',
      'Legal and operations'
    ]
    const camera = fitCamera(districtPositions(names))
    const plane = document.querySelector('.moki-atlas-plane') as HTMLElement | null
    expectPlaneTransform(plane?.style.transform, camera.tx, camera.ty, camera.s)
  })

  it('flies the plane to the zoom camera when a district opens', () => {
    renderLens()
    clickLabel('atlas-label-product')
    const positions = districtPositions([
      'Strategy',
      'Product',
      'Engineering',
      'Community and partners',
      'Legal and operations'
    ])
    const camera = zoomCamera(positions.get('Product') as { x: number; y: number })
    const plane = document.querySelector('.moki-atlas-plane') as HTMLElement | null
    expectPlaneTransform(plane?.style.transform, camera.tx, camera.ty, camera.s)
  })
})
