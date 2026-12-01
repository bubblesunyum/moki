import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { NotionQueryDataSourceResult } from '../../../../../../../packages/protocol/src/index'
import { RpcProvider } from '../../rpc/provider'
import { AtlasLens, fitScale } from './AtlasLens'
import { ATLAS_FIXTURES } from './atlasFixtures'

const PRODUCT_ID = '41e27adf-afd7-81d4-ace0-e8b8ff9e9110'
const VOUCHING_ID = '41e27adf-afd7-818b-b90e-dffb6fed36c2'
const SUPPORT_ID = '41e27adf-afd7-815d-b261-fcb1def55c4a'
const LAUNCH_OPS_ID = '41e27adf-afd7-81a1-8b50-d4a91e0b0bc1'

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

describe('AtlasLens', () => {
  it('renders one tile per row plus Launch with no bridge', () => {
    renderLens()
    const tiles = document.querySelectorAll('[data-testid^="atlas-tile-"]')
    expect(tiles).toHaveLength(13)
    expect(screen.getByTestId('atlas-launch')).toBeDefined()
    expect(screen.getByTestId('atlas-launch').textContent).toContain('Beta launch')
    /* Tile face: name, status colour, Glance, next, owner initial. */
    const product = screen.getByTestId(
      'atlas-tile-41e27adf-afd7-81d4-ace0-e8b8ff9e9110'
    )
    expect(product.textContent).toContain('Product flows')
    expect(product.textContent).toContain('65 screens across 9 flows')
    expect(product.textContent).toContain('Draw the check-out flow')
    expect(product.textContent).toContain('B')
    /* Status reads from the whole tile's tint, keyed by bucket. */
    expect(product.className).toContain('moki-atlas-tile--nearly')
  })

  it('marks not-started rows hollow and blocked rows dimmed', () => {
    renderLens()
    const launchOps = screen.getByTestId(`atlas-tile-${LAUNCH_OPS_ID}`)
    expect(launchOps.className).toContain('moki-atlas-tile--notStarted')
    expect(launchOps.className).toContain('moki-atlas-tile--blocked')
    /* Roots can move today: bright. */
    const vouching = screen.getByTestId('atlas-tile-41e27adf-afd7-818b-b90e-dffb6fed36c2')
    expect(vouching.className).not.toContain('moki-atlas-tile--blocked')
  })

  it('draws the critical path thicker and sinks into Launch', () => {
    renderLens()
    const critical = document.querySelectorAll('.moki-atlas-edge--critical')
    /* Vouching → Product flows → Engineering build → Launch ops → launch. */
    expect(critical).toHaveLength(4)
    /* Only the critical path earns a line into Launch. */
    const launchEdges = document.querySelectorAll('[data-edge$=">__launch"]')
    expect(launchEdges).toHaveLength(1)
    expect(launchEdges[0].getAttribute('data-edge')).toBe(
      '41e27adf-afd7-81a1-8b50-d4a91e0b0bc1>__launch'
    )
  })

  it('hover lights the dependency chain and fades the rest', () => {
    renderLens()
    const product = screen.getByTestId('atlas-tile-41e27adf-afd7-81d4-ace0-e8b8ff9e9110')
    fireEvent.mouseEnter(product)
    expect(screen.getByTestId('atlas-view').className).toContain('has-hover')
    /* Product flows depends on Vouching and Support stats — both light up. */
    expect(
      screen.getByTestId('atlas-tile-41e27adf-afd7-818b-b90e-dffb6fed36c2').className
    ).toContain('is-chain')
    expect(
      screen.getByTestId('atlas-tile-41e27adf-afd7-815d-b261-fcb1def55c4a').className
    ).toContain('is-chain')
    /* Unrelated tiles fade. */
    expect(
      screen.getByTestId('atlas-tile-41e27adf-afd7-8152-846f-d3a20a1af371').className
    ).not.toContain('is-chain')
    fireEvent.mouseLeave(product)
    expect(screen.getByTestId('atlas-view').className).not.toContain('has-hover')
  })

  it('click zooms into the detail; Escape zooms back out', async () => {
    okBridge()
    renderLens()
    const product = await screen.findByTestId('atlas-tile-41e27adf-afd7-81d4-ace0-e8b8ff9e9110')
    fireEvent.click(product)
    const dialog = await screen.findByTestId('atlas-detail-card')
    expect(dialog.getAttribute('aria-label')).toBe('Product flows')
    expect(dialog.textContent).toContain('Nearly ready')
    expect(dialog.textContent).toContain('bubbles, Aish')
    expect(dialog.textContent).toContain('65 screens across 9 flows')
    expect(dialog.textContent).toContain('Draw the check-out flow')
    expect(dialog.textContent).toContain('About 65 screens across 9 flows')
    expect(dialog.textContent).toContain('The after-visit check-out flow')
    expect(dialog.textContent).toContain('Figma beta v3')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    })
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
    const product = await screen.findByTestId('atlas-tile-41e27adf-afd7-81d4-ace0-e8b8ff9e9110')
    fireEvent.click(product)
    await screen.findByTestId('atlas-detail-card')
    fireEvent.click(screen.getByRole('button', { name: 'Open in Notion' }))
    expect(openExternal).toHaveBeenCalledWith(
      'https://app.notion.com/41e27adfafd781d4ace0e8b8ff9e9110'
    )
  })

  it('clicking outside or Back closes the detail', async () => {
    okBridge()
    renderLens()
    const product = await screen.findByTestId('atlas-tile-41e27adf-afd7-81d4-ace0-e8b8ff9e9110')
    fireEvent.click(product)
    await screen.findByTestId('atlas-detail-card')
    fireEvent.mouseDown(screen.getByTestId('atlas-detail'))
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    })
    fireEvent.click(product)
    await screen.findByTestId('atlas-detail-card')
    fireEvent.click(screen.getByRole('button', { name: 'Back to map' }))
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    })
  })

  it('tiles are keyboard-focusable and Enter zooms', async () => {
    okBridge()
    renderLens()
    const product = await screen.findByTestId('atlas-tile-41e27adf-afd7-81d4-ace0-e8b8ff9e9110')
    expect(product.tagName).toBe('BUTTON')
    product.focus()
    expect(document.activeElement).toBe(product)
    fireEvent.click(product)
    await screen.findByTestId('atlas-detail-card')
  })

  it('shows one line with no tiles when Notion is signed out', async () => {
    setBridge((method) => {
      if (method === 'notion.queryDataSource') {
        const result: NotionQueryDataSourceResult = { status: 'signed_out', rows: [] }
        return Promise.resolve(result)
      }
      return Promise.reject(new Error(`unexpected method ${method}`))
    })
    renderLens()
    expect(await screen.findByLabelText('Atlas needs Notion sign-in')).toBeDefined()
    expect(document.querySelectorAll('[data-testid^="atlas-tile-"]')).toHaveLength(0)
  })

  it('shows one line when the helper is unreachable', async () => {
    setBridge(() => Promise.reject(new Error('down')))
    renderLens()
    expect(await screen.findByLabelText('Atlas is unreachable')).toBeDefined()
    expect(document.querySelectorAll('[data-testid^="atlas-tile-"]')).toHaveLength(0)
  })

  it('stays quiet while loading', () => {
    setBridge(() => new Promise<unknown>(() => {}))
    renderLens()
    expect(screen.getByLabelText('Loading Atlas')).toBeDefined()
    expect(document.querySelectorAll('[data-testid^="atlas-tile-"]')).toHaveLength(0)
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

  it('wraps names and one-liners instead of truncating them', () => {
    const css = readFileSync(
      join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/atlas/AtlasLens.css'),
      'utf8'
    )
    /* One shared clamp rule covers name, glance and next. */
    const clampRules = css.match(/-webkit-line-clamp:\s*2/g) ?? []
    expect(clampRules).toHaveLength(1)
    /* The launch label alone may ellipsize — it is one short config
     * string, not row text. */
    const nowrapRules = css.match(/white-space:\s*nowrap/g) ?? []
    expect(nowrapRules).toHaveLength(1)
    const ellipsisRules = css.match(/text-overflow:\s*ellipsis/g) ?? []
    expect(ellipsisRules).toHaveLength(1)
  })

  it('gives arrowheads to normal, critical and hover edges', () => {
    renderLens()
    const svg = screen.getByTestId('atlas-edges')
    for (const id of ['atlas-arrow', 'atlas-arrow-critical', 'atlas-arrow-hot']) {
      expect(svg.querySelector(`marker#${id}`)).not.toBeNull()
    }
  })

  it('keeps critical and hover edges visually distinct', () => {
    const css = readFileSync(
      join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/atlas/AtlasLens.css'),
      'utf8'
    )
    const critical = css.match(/\.moki-atlas-edge--critical\s*\{([^}]*)\}/)?.[1] ?? ''
    const hot = css.match(/\.moki-atlas-edge--hot\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(critical).toMatch(/stroke-width:\s*3/)
    expect(hot).toMatch(/stroke-width:\s*2\.5/)
    /* Different hues, different markers. */
    const strokeOf = (rule: string): string | null =>
      rule.match(/stroke:\s*([^;]+);/)?.[1].trim() ?? null
    expect(strokeOf(critical)).not.toBe(strokeOf(hot))
    expect(critical).toContain('url(#atlas-arrow-critical)')
    expect(hot).toContain('url(#atlas-arrow-hot)')
  })

  it('keeps off-chain critical edges legible while hovering', () => {
    const css = readFileSync(
      join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/atlas/AtlasLens.css'),
      'utf8'
    )
    const hoverCritical =
      /\.moki-atlas-view\.has-hover\s+\.moki-atlas-edge--critical/
    const notHot = /:not\(\.moki-atlas-edge--hot\)\s*\{([^}]*)\}/
    const pattern = new RegExp(hoverCritical.source + notHot.source)
    const floor = css.match(pattern)?.[1]
    expect(floor).toBeDefined()
    const opacity = floor?.match(/opacity:\s*([0-9.]+)/)?.[1]
    expect(Number(opacity)).toBeGreaterThanOrEqual(0.5)
  })

  it('opens one tile at rest with mokiAtlasDetail', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasDetail=${PRODUCT_ID}`)
    renderLens()
    const dialog = await screen.findByTestId('atlas-detail-card')
    expect(dialog.getAttribute('aria-label')).toBe('Product flows')
  })

  it('lights one chain at rest with mokiAtlasHover', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasHover=${PRODUCT_ID}`)
    renderLens()
    await screen.findByTestId(`atlas-tile-${PRODUCT_ID}`)
    expect(screen.getByTestId('atlas-view').className).toContain('has-hover')
    expect(screen.getByTestId(`atlas-tile-${VOUCHING_ID}`).className).toContain('is-chain')
    expect(screen.getByTestId(`atlas-tile-${SUPPORT_ID}`).className).toContain('is-chain')
  })

  it('warns and stays closed for an unknown capture id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      okBridge()
      window.history.replaceState({}, '', '/?mokiAtlasDetail=nope')
      renderLens()
      await screen.findByTestId(`atlas-tile-${PRODUCT_ID}`)
      await waitFor(() => {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('mokiAtlasDetail'))
      })
      expect(screen.queryByTestId('atlas-detail-card')).toBeNull()
    } finally {
      warn.mockRestore()
    }
  })
})

describe('fitScale', () => {
  it('shrinks to fit, grows to the cap, never below zero area', () => {
    /* Zero box (unmeasured): identity. */
    expect(fitScale({ w: 0, h: 0 }, 1200, 680)).toBe(1)
    /* Narrow window: shrink. */
    expect(fitScale({ w: 600, h: 800 }, 1200, 680)).toBeCloseTo(0.5)
    /* Wide window: grow, capped at the max. */
    expect(fitScale({ w: 3600, h: 2040 }, 1200, 680)).toBe(1.5)
    expect(fitScale({ w: 1320, h: 748 }, 1200, 680)).toBeCloseTo(1.1)
  })
})
