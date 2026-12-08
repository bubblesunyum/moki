import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { NotionQueryDataSourceResult } from '../../../../../../../packages/protocol/src/index'
import { RpcProvider } from '../../rpc/provider'
import { AtlasLens } from './AtlasLens'
import { ATLAS_FIXTURES } from './atlasFixtures'

const PRODUCT_ID = '41e27adf-afd7-81d4-ace0-e8b8ff9e9110'
const VOUCHING_ID = '41e27adf-afd7-818b-b90e-dffb6fed36c2'
const SUPPORT_ID = '41e27adf-afd7-815d-b261-fcb1def55c4a'
const BUILD_ID = '41e27adf-afd7-8110-8614-f74cc0e04e1f'
const SCOPE_ID = '41e27adf-afd7-81dd-98bd-c1251fb604ec'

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

/* Callouts are the only controls: the scene's picking is WebGL-only. */
function clickCallout(key: string): void {
  fireEvent.click(screen.getByTestId(`atlas-callout-${key}-button`))
}

describe('AtlasLens', () => {
  it('shows 5 district callouts with decision counts and one totals line', () => {
    renderLens()
    for (const name of [
      'Strategy',
      'Product',
      'Engineering',
      'Community and partners',
      'Legal and operations'
    ]) {
      expect(screen.getByTestId(`atlas-callout-district:${name}-button`).textContent).toContain(name)
    }
    expect(
      screen.getByTestId('atlas-callout-district:Product-button').textContent
    ).toContain('2 decisions')
    expect(
      screen.getByTestId('atlas-callout-district:Strategy-button').textContent
    ).toContain('1 decision')
    expect(
      screen.getByTestId('atlas-callout-district:Community and partners-button').textContent
    ).not.toMatch(/decision|done|not started/)
    /* Mixed districts read through pips alone: two parts, no status word. */
    expect(
      screen
        .getByTestId('atlas-callout-district:Community and partners-button')
        .querySelectorAll('.moki-atlas-pip')
    ).toHaveLength(2)
    /* No part callouts on top. */
    expect(screen.queryByTestId(`atlas-callout-part:${VOUCHING_ID}-button`)).toBeNull()
    /* HUD totals across the whole map. */
    const totals = screen.getByTestId('atlas-hud-totals')
    expect(totals.textContent).toContain('4 decisions waiting')
    expect(totals.textContent).toContain('8 parts moved this week')
    expect(totals.textContent).toContain('1 not started')
  })

  it('clicking a district callout unfolds its part callouts; Escape flies back out', async () => {
    renderLens()
    clickCallout('district:Product')
    expect(screen.getByTestId('atlas-hud').textContent).toContain('Product')
    expect(screen.getByTestId(`atlas-callout-part:${VOUCHING_ID}-button`)).toBeDefined()
    expect(screen.getByTestId(`atlas-callout-part:${PRODUCT_ID}-button`).textContent).toContain(
      '65 screens across 9 flows'
    )
    /* Other districts' parts stay unlabeled. */
    expect(screen.queryByTestId(`atlas-callout-part:${BUILD_ID}-button`)).toBeNull()
    /* District-scoped totals. */
    expect(screen.getByTestId('atlas-hud-totals').textContent).toContain('2 decisions waiting')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId(`atlas-callout-part:${VOUCHING_ID}-button`)).toBeNull()
    })
    expect(screen.getByTestId('atlas-callout-district:Product-button')).toBeDefined()
  })

  it('part callout opens the panel; Escape walks part → district → city', async () => {
    okBridge()
    renderLens()
    await screen.findByTestId('atlas-callout-district:Product-button')
    clickCallout('district:Product')
    clickCallout(`part:${VOUCHING_ID}`)
    const dialog = await screen.findByTestId('atlas-panel-card')
    expect(dialog.getAttribute('aria-label')).toBe('Vouching and check-out')
    expect(dialog.textContent).toContain('Waiting on decisions')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-panel-card')).toBeNull()
    })
    /* Back in the district, not on the table. */
    expect(screen.getByTestId(`atlas-callout-part:${VOUCHING_ID}-button`)).toBeDefined()
    expect(screen.getByTestId('atlas-hud').textContent).toContain('Product')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId(`atlas-callout-part:${VOUCHING_ID}-button`)).toBeNull()
    })
    expect(screen.getByTestId('atlas-callout-district:Product-button')).toBeDefined()
  })

  it('shrinks unrelated parts to pips while one part is open', async () => {
    okBridge()
    renderLens()
    await screen.findByTestId('atlas-callout-district:Product-button')
    clickCallout('district:Product')
    clickCallout(`part:${VOUCHING_ID}`)
    await screen.findByTestId('atlas-panel-card')
    /* The open part and its relations keep full callouts. */
    expect(screen.getByTestId(`atlas-callout-part:${VOUCHING_ID}-button`).textContent).toContain(
      'Vouching and check-out'
    )
    expect(screen.getByTestId(`atlas-callout-part:${PRODUCT_ID}-button`).textContent).toContain(
      'Product flows'
    )
    /* Everything else in the district is a 6px pip with the name on
     * the button for hover and focus. */
    const pip = screen.getByTestId(`atlas-callout-part:${SUPPORT_ID}-button`)
    expect(pip.getAttribute('aria-label')).toBe('Support stats')
    expect(pip.className).toContain('moki-atlas-callout-pip')
  })

  it('dependency rows fly to parts in other districts', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasDetail=${BUILD_ID}`)
    renderLens()
    await screen.findByTestId('atlas-panel-card')
    expect(screen.getByTestId('atlas-hud').textContent).toContain('Engineering')
    fireEvent.click(screen.getByTestId(`atlas-panel-waits-row-${SCOPE_ID}`))
    await waitFor(() => {
      expect(screen.getByTestId('atlas-panel-card').getAttribute('aria-label')).toBe('Scope and date')
    })
    expect(screen.getByTestId('atlas-hud').textContent).toContain('Strategy')
  })

  it('hovering a callout lights its chain and dims the rest', async () => {
    okBridge()
    renderLens()
    await screen.findByTestId('atlas-callout-district:Product-button')
    clickCallout('district:Product')
    const product = screen.getByTestId(`atlas-callout-part:${PRODUCT_ID}-button`)
    fireEvent.mouseEnter(product)
    await waitFor(() => {
      expect(screen.getByTestId(`atlas-callout-part:${VOUCHING_ID}`).className).toContain('is-chain')
    })
    expect(screen.getByTestId(`atlas-callout-part:${SUPPORT_ID}`).className).toContain('is-chain')
    fireEvent.mouseLeave(product)
    await waitFor(() => {
      expect(screen.getByTestId(`atlas-callout-part:${VOUCHING_ID}`).className).not.toContain(
        'is-chain'
      )
    })
  })

  it('hovering a district callout lights the whole district', () => {
    renderLens()
    fireEvent.mouseEnter(screen.getByTestId('atlas-callout-district:Product-button'))
    expect(screen.getByTestId('atlas-callout-district:Product').className).toContain('is-chain')
    expect(screen.getByTestId('atlas-callout-district:Strategy').className).toContain('is-dim')
  })

  it('opens the row url in Notion from the panel', async () => {
    const { openExternal } = setBridge((method) => {
      if (method === 'notion.queryDataSource') {
        const result: NotionQueryDataSourceResult = { status: 'ok', rows: ATLAS_FIXTURES }
        return Promise.resolve(result)
      }
      return Promise.reject(new Error(`unexpected method ${method}`))
    })
    renderLens()
    await screen.findByTestId('atlas-callout-district:Product-button')
    clickCallout('district:Product')
    clickCallout(`part:${VOUCHING_ID}`)
    await screen.findByTestId('atlas-panel-card')
    fireEvent.click(screen.getByRole('button', { name: 'Open in Notion' }))
    expect(openExternal).toHaveBeenCalledWith(
      'https://app.notion.com/41e27adfafd7818bb90edffb6fed36c2'
    )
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
    await screen.findByTestId('atlas-callout-district:Product-button')
    expect(screen.getByTestId('atlas-hud-totals').textContent).toContain('edit times unavailable')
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
    expect(screen.queryByTestId('atlas-callouts')).toBeNull()
  })

  it('shows one line when the helper is unreachable', async () => {
    setBridge(() => Promise.reject(new Error('down')))
    renderLens()
    expect(await screen.findByLabelText('Atlas is unreachable')).toBeDefined()
    expect(screen.queryByTestId('atlas-callouts')).toBeNull()
  })

  it('stays quiet while loading', () => {
    setBridge(() => new Promise<unknown>(() => {}))
    renderLens()
    expect(screen.getByLabelText('Loading Atlas')).toBeDefined()
    expect(screen.queryByTestId('atlas-callouts')).toBeNull()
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
      expect(screen.getByTestId('atlas-hud').textContent).toContain('Product')
    })
    expect(screen.getByTestId(`atlas-callout-part:${PRODUCT_ID}-button`)).toBeDefined()
  })

  it('opens one part at rest with mokiAtlasDetail', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasDetail=${PRODUCT_ID}`)
    renderLens()
    const dialog = await screen.findByTestId('atlas-panel-card')
    expect(dialog.getAttribute('aria-label')).toBe('Product flows')
    /* The panel rests over its district. */
    expect(screen.getByTestId('atlas-hud').textContent).toContain('Product')
  })

  it('lights one chain at rest with mokiAtlasHover', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasHover=${PRODUCT_ID}`)
    renderLens()
    await waitFor(() => {
      expect(screen.getByTestId('atlas-callout-district:Product').className).not.toContain('is-dim')
    })
    expect(screen.getByTestId('atlas-callout-district:Strategy').className).toContain('is-dim')
  })

  it('warns and stays shut for unknown capture ids', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      okBridge()
      window.history.replaceState({}, '', '/?mokiAtlasArea=nope&mokiAtlasDetail=nope')
      renderLens()
      await screen.findByTestId('atlas-callout-district:Product-button')
      await waitFor(() => {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('mokiAtlasArea'))
      })
      expect(screen.queryByTestId('atlas-panel-card')).toBeNull()
      expect(screen.getByTestId('atlas-hud').textContent).not.toContain('nope')
    } finally {
      warn.mockRestore()
    }
  })

  it('changing area clears the open part', async () => {
    okBridge()
    window.history.replaceState({}, '', `/?mokiAtlasDetail=${VOUCHING_ID}`)
    renderLens()
    await screen.findByTestId('atlas-panel-card')
    expect(screen.getByTestId('atlas-hud').textContent).toContain('Product')
    /* Breadcrumb back leaves the district and the part behind. */
    fireEvent.click(screen.getByRole('button', { name: 'GREATER beta' }))
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-panel-card')).toBeNull()
    })
    expect(screen.getByTestId('atlas-callout-district:Product-button')).toBeDefined()
    expect(screen.getByTestId('atlas-hud').textContent).not.toContain('Product')
  })

  it('falling back to the city when a refetch drops the open area', async () => {
    let rows = ATLAS_FIXTURES
    setBridge((method) => {
      if (method === 'notion.queryDataSource') {
        const result: NotionQueryDataSourceResult = { status: 'ok', rows }
        return Promise.resolve(result)
      }
      return Promise.reject(new Error(`unexpected method ${method}`))
    })
    renderLens()
    await screen.findByTestId('atlas-callout-district:Product-button')
    clickCallout('district:Product')
    clickCallout(`part:${VOUCHING_ID}`)
    await screen.findByTestId('atlas-panel-card')
    /* The source loses the whole Product area; the lens returns to the
     * city instead of an empty, dimmed district. */
    rows = ATLAS_FIXTURES.filter((row) => row.properties.Area !== 'Product')
    fireEvent(window, new Event('focus'))
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-panel-card')).toBeNull()
    })
    await waitFor(() => {
      expect(screen.getByTestId('atlas-callout-district:Strategy-button')).toBeDefined()
    })
    expect(screen.getByTestId('atlas-hud').textContent).not.toContain('Product')
  })

  it('clears hover on every navigation', async () => {
    okBridge()
    renderLens()
    await screen.findByTestId('atlas-callout-district:Product-button')
    /* Hover lights the district; clicking it must not keep the dim. */
    fireEvent.mouseEnter(screen.getByTestId('atlas-callout-district:Product-button'))
    expect(screen.getByTestId('atlas-callout-district:Strategy').className).toContain('is-dim')
    clickCallout('district:Product')
    expect(screen.getByTestId(`atlas-callout-part:${VOUCHING_ID}`).className).not.toContain('is-dim')
    /* Opening a part and escaping returns focus to its callout; the
     * returned focus must not re-light the chain. */
    clickCallout(`part:${VOUCHING_ID}`)
    await screen.findByTestId('atlas-panel-card')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('atlas-panel-card')).toBeNull()
    })
    expect(screen.getByTestId(`atlas-callout-part:${SUPPORT_ID}`).className).not.toContain('is-dim')
    expect(screen.getByTestId(`atlas-callout-part:${VOUCHING_ID}`).className).not.toContain('is-chain')
  })

  it('shows a quiet empty state with zero parts', async () => {
    setBridge((method) => {
      if (method === 'notion.queryDataSource') {
        const result: NotionQueryDataSourceResult = { status: 'ok', rows: [] }
        return Promise.resolve(result)
      }
      return Promise.reject(new Error(`unexpected method ${method}`))
    })
    renderLens()
    expect(await screen.findByLabelText('Atlas has no parts')).toBeDefined()
    expect(screen.queryByTestId('atlas-callouts')).toBeNull()
  })
})
