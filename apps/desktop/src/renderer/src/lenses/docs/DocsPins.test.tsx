import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { DocItem } from '../../../../../../../packages/protocol/src/index'
import { RpcProvider } from '../../rpc/provider'
import { DOC_FIXTURES, DOC_SOURCES } from './fixtures'
import { docsCacheKey } from './docsCache'
import {
  PENDING_OPEN_KEY,
  SIDEBAR_PINS_KEY,
  sidebarPinStore,
  TOP_PINS_KEY,
  topPinStore
} from './docsPins'
import { DocsLens } from './DocsLens'

const pinsCss = readFileSync(
  join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/docs/docsPins.css'),
  'utf8'
)

afterEach(() => {
  cleanup()
  delete (window as unknown as { moki?: unknown }).moki
  window.localStorage.removeItem('moki.docs.lastDoc')
  window.localStorage.removeItem(PENDING_OPEN_KEY)
  for (const source of DOC_SOURCES) window.localStorage.removeItem(docsCacheKey(source))
  // Pin singletons are module state: reset in-memory and persisted pins
  // alike so no test inherits another test's pins.
  sidebarPinStore.resetForTests()
  topPinStore.resetForTests()
  window.history.replaceState({}, '', '/')
})

function renderLens(): void {
  render(
    <RpcProvider>
      <DocsLens />
    </RpcProvider>
  )
}

function openAll(): void {
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
}

function rowMenu(id: string): void {
  fireEvent.contextMenu(screen.getByTestId(`docs-row-${id}`))
}

function tileMenu(id: string): void {
  fireEvent.contextMenu(screen.getByTestId(`docs-tile-${id}`))
}

function sidebarSnapshot(): unknown[] {
  return JSON.parse(window.localStorage.getItem(SIDEBAR_PINS_KEY) ?? '[]') as unknown[]
}

function frameSrc(): string | null {
  return screen.getByTestId('docs-preview-frame').getAttribute('src')
}

describe('DocsLens top pins', () => {
  it('pins a doc to the All grid from the row menu without moving the preview or closing the popover', () => {
    renderLens()
    openAll()
    expect(screen.queryByTestId('docs-top-grid')).toBeNull()
    const before = frameSrc()
    const target = DOC_FIXTURES.notion[1]

    rowMenu(target.id)
    expect(screen.getByRole('menuitem', { name: 'Pin to top' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Pin to sidebar' })).toBeDefined()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to top' }))

    // The tile renders mark above filename; the popover stays open.
    const tile = screen.getByTestId(`docs-tile-${target.id}`)
    expect(screen.getByTestId('docs-top-grid')).toBeDefined()
    expect(screen.getByTestId('docs-tab-all')).toBeDefined()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(tile.querySelector('.moki-docs-tile-mark')).not.toBeNull()
    expect(tile.textContent).toContain(target.title)
    // Pinning is not picking: the preview never moves.
    expect(frameSrc()).toBe(before)
    // The row stays below the grid.
    expect(screen.getByTestId(`docs-row-${target.id}`)).toBeDefined()
  })

  it('carries pins into their source grid and drops them from both on unpin', () => {
    renderLens()
    openAll()
    const notionDoc = DOC_FIXTURES.notion[0]
    const driveDoc = DOC_FIXTURES.drive[0]
    rowMenu(notionDoc.id)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to top' }))
    rowMenu(driveDoc.id)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to top' }))

    expect(document.querySelectorAll('[data-testid^="docs-tile-"]')).toHaveLength(2)

    // Each source grid carries only its own pins.
    fireEvent.click(screen.getByRole('button', { name: 'Notion' }))
    expect(screen.getByTestId(`docs-tile-${notionDoc.id}`)).toBeDefined()
    expect(screen.queryByTestId(`docs-tile-${driveDoc.id}`)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Drive' }))
    expect(screen.getByTestId(`docs-tile-${driveDoc.id}`)).toBeDefined()
    expect(screen.queryByTestId(`docs-tile-${notionDoc.id}`)).toBeNull()

    // The row menu flips to Unpin; unpinning removes both grids' tiles.
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    rowMenu(notionDoc.id)
    expect(screen.getByRole('menuitem', { name: 'Unpin from top' })).toBeDefined()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin from top' }))
    expect(screen.queryByTestId(`docs-tile-${notionDoc.id}`)).toBeNull()
    expect(screen.getByTestId(`docs-tile-${driveDoc.id}`)).toBeDefined()
    rowMenu(driveDoc.id)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin from top' }))
    // Empty: no header, no gap — the grid renders nothing at all.
    expect(screen.queryByTestId('docs-top-grid')).toBeNull()
    expect(document.querySelectorAll('[data-testid^="docs-tile-"]')).toHaveLength(0)
  })

  it('keeps a vanished doc tile from its snapshot and still opens it', () => {
    const ghost: DocItem = {
      id: 'ghost-doc-1',
      title: 'Ghost doc',
      source: 'notion',
      updatedAt: new Date(0).toISOString(),
      openUrl: 'https://www.notion.so/ghost-doc-1'
    }
    window.localStorage.setItem(TOP_PINS_KEY, JSON.stringify([ghost]))
    topPinStore.reload()
    renderLens()
    openAll()
    const tile = screen.getByTestId('docs-tile-ghost-doc-1')
    expect(tile.textContent).toContain('Ghost doc')
    // No live row — the tile renders alone, rows below start as usual.
    expect(screen.queryByTestId('docs-row-ghost-doc-1')).toBeNull()
    fireEvent.click(tile)
    expect(frameSrc()).toBe('https://www.notion.so/ghost-doc-1')
  })

  it('lights the picked tile with the two-class idiom', () => {
    renderLens()
    openAll()
    const target = DOC_FIXTURES.drive[2]
    rowMenu(target.id)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to top' }))
    // Picking the row closes the popover; reopen it to read the lit tile.
    fireEvent.click(screen.getByTestId(`docs-row-${target.id}`))
    openAll()
    const tile = screen.getByTestId(`docs-tile-${target.id}`)
    expect(tile.classList.contains('moki-docs-tile')).toBe(true)
    expect(tile.classList.contains('selected-lit')).toBe(true)
    expect(tile.getAttribute('aria-current')).toBe('true')
  })

  it('keeps the two-class lit override for tiles beating the tile base', () => {
    const rule = pinsCss.match(/\.moki-docs-tile\.selected-lit\s*\{([^}]*)\}/)
    expect(rule).not.toBeNull()
    for (const token of ['--moki-selection-fill', '--moki-selection-edge', '--moki-selection-shadow']) {
      expect(rule?.[1]).toContain(`var(${token})`)
    }
    const base = pinsCss.match(/\.moki-docs-tile\s*\{([^}]*)\}/)
    expect(base?.[1]).toMatch(/border:\s*1px solid transparent/)
  })

  it('offers Unpin (and Pin to sidebar when not pinned there) on a tile', () => {
    renderLens()
    openAll()
    const target = DOC_FIXTURES.notion[2]
    rowMenu(target.id)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to top' }))

    tileMenu(target.id)
    expect(screen.getByRole('menuitem', { name: 'Unpin from top' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Pin to sidebar' })).toBeDefined()
    // Pinning to the sidebar from the tile keeps the tile and the popover.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to sidebar' }))
    expect(sidebarSnapshot()).toHaveLength(1)
    expect(screen.getByTestId(`docs-tile-${target.id}`)).toBeDefined()
    expect(screen.getByTestId('docs-tab-all')).toBeDefined()

    // Already sidebar-pinned: the tile menu drops the sidebar item.
    tileMenu(target.id)
    expect(screen.getByRole('menuitem', { name: 'Unpin from top' })).toBeDefined()
    expect(screen.queryByRole('menuitem', { name: 'Pin to sidebar' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin from top' }))
    expect(screen.queryByTestId(`docs-tile-${target.id}`)).toBeNull()
    expect(screen.getByTestId('docs-tab-all')).toBeDefined()
  })

  it('refreshes a stale pin snapshot from the loaded lists', () => {
    const live = DOC_FIXTURES.notion[0]
    window.localStorage.setItem(
      TOP_PINS_KEY,
      JSON.stringify([{ ...live, title: 'Stale title', icon: null }])
    )
    topPinStore.reload()
    renderLens()
    openAll()
    expect(screen.getByTestId(`docs-tile-${live.id}`).textContent).toContain(live.title)
    const stored = JSON.parse(window.localStorage.getItem(TOP_PINS_KEY) ?? '[]') as DocItem[]
    expect(stored).toHaveLength(1)
    expect(stored[0].title).toBe(live.title)
  })
})

describe('DocsLens sidebar pins', () => {
  it('writes a snapshot to the sidebar pins and flips the row menu honest state', () => {
    renderLens()
    openAll()
    const target = DOC_FIXTURES.notion[0]
    rowMenu(target.id)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to sidebar' }))

    const stored = sidebarSnapshot() as DocItem[]
    expect(stored).toHaveLength(1)
    expect(stored[0]).toEqual(
      expect.objectContaining({
        id: target.id,
        title: target.title,
        source: target.source,
        openUrl: target.openUrl,
        icon: target.icon
      })
    )
    // Pinning is not picking: the popover stays open, the preview unmoved.
    expect(screen.getByTestId('docs-tab-all')).toBeDefined()

    rowMenu(target.id)
    expect(screen.getByRole('menuitem', { name: 'Unpin from sidebar' })).toBeDefined()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin from sidebar' }))
    expect(sidebarSnapshot()).toEqual([])
  })
})
