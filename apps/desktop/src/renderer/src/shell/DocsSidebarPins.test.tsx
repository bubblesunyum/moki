import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { DocItem } from '../../../../../../packages/protocol/src/index'
import { RpcProvider } from '../rpc'
import { DOC_FIXTURES } from '../lenses/docs/fixtures'
import {
  PENDING_OPEN_KEY,
  requestDocOpen,
  SIDEBAR_PINS_KEY,
  sidebarPinStore,
  topPinStore
} from '../lenses/docs/docsPins'
import { Shell } from './Shell'
import { ShellProvider } from './ShellProvider'

const sidebarCss = readFileSync(
  join(process.cwd(), 'apps/desktop/src/renderer/src/shell/Sidebar.css'),
  'utf8'
)

function renderShell(): void {
  render(
    <RpcProvider>
      <ShellProvider>
        <Shell />
      </ShellProvider>
    </RpcProvider>
  )
}

function lensNav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Lenses' })
}

function openAllDocs(): void {
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
}

function pinFromRowMenu(target: DocItem): void {
  fireEvent.contextMenu(screen.getByTestId(`docs-row-${target.id}`))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to sidebar' }))
}

function frameSrc(): string | null {
  return screen.getByTestId('docs-preview-frame').getAttribute('src')
}

beforeEach(() => {
  window.localStorage.clear()
  sidebarPinStore.resetForTests()
  topPinStore.resetForTests()
  window.localStorage.setItem('moki.shell.activeLens', 'docs')
  window.history.replaceState({}, '', '/')
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { moki?: unknown }).moki
  sidebarPinStore.resetForTests()
  topPinStore.resetForTests()
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
})

describe('DocsSidebarPins', () => {
  it('pins a doc from the row menu and shows it under the Docs row', () => {
    renderShell()
    openAllDocs()
    const target = DOC_FIXTURES.notion[1]
    pinFromRowMenu(target)

    const pin = screen.getByTestId(`docs-sidebar-pin-${target.id}`)
    const pins = screen.getByTestId('docs-sidebar-pins')
    expect(pins).toBeDefined()
    // Pops out from underneath the Docs button: the immediate next sibling.
    const docsRow = within(lensNav()).getByRole('button', { name: 'Docs' })
    expect(docsRow.nextElementSibling).toBe(pins)
    // One line: the doc's mark plus title.
    expect(pin.textContent).toContain(target.title)
    expect(pin.querySelector('.moki-doc-mark')).not.toBeNull()
    // The drag strip is untouched — pins never move into it.
    expect(screen.getByTestId('sidebar-drag')).toBeDefined()
    expect(pins.closest('[data-testid="sidebar-drag"]')).toBeNull()
  })

  it('shows pins only while docs is the active lens', () => {
    renderShell()
    openAllDocs()
    const target = DOC_FIXTURES.notion[1]
    pinFromRowMenu(target)
    expect(screen.getByTestId(`docs-sidebar-pin-${target.id}`)).toBeDefined()

    fireEvent.click(within(lensNav()).getByRole('button', { name: 'Messages' }))
    expect(screen.queryByTestId('docs-sidebar-pins')).toBeNull()

    fireEvent.click(within(lensNav()).getByRole('button', { name: 'Docs' }))
    expect(screen.getByTestId(`docs-sidebar-pin-${target.id}`)).toBeDefined()
  })

  it('opens the doc in the preview when its pin is clicked', () => {
    renderShell()
    openAllDocs()
    const target = DOC_FIXTURES.notion[1]
    pinFromRowMenu(target)

    fireEvent.click(screen.getByTestId(`docs-sidebar-pin-${target.id}`))
    expect(frameSrc()).toBe(target.openUrl)

    // The open pin lights with the two-class idiom.
    const pin = screen.getByTestId(`docs-sidebar-pin-${target.id}`)
    expect(pin.classList.contains('moki-docs-sidebar-pin')).toBe(true)
    expect(pin.classList.contains('selected-lit')).toBe(true)
  })

  it('opens a pin from another lens, surviving the lens remount', () => {
    renderShell()
    openAllDocs()
    const target = DOC_FIXTURES.drive[2]
    pinFromRowMenu(target)

    // Another lens: the docs lens unmounts, pins leave the sidebar.
    fireEvent.click(within(lensNav()).getByRole('button', { name: 'Day' }))
    expect(screen.queryByTestId('docs-sidebar-pins')).toBeNull()

    // The pin button's own two lines: stage the pending open, then switch
    // lenses like its selectLens call does.
    requestDocOpen(target.id)
    fireEvent.click(within(lensNav()).getByRole('button', { name: 'Docs' }))

    // The remounted lens picks the pending id up and previews it.
    expect(frameSrc()).toBe(target.openUrl)
    expect(window.localStorage.getItem(PENDING_OPEN_KEY)).toBeNull()
    // The Docs popover is not forced open by a pin open.
    expect(screen.queryByTestId('docs-popover')).toBeNull()
  })

  it('unpins from the pin right-click menu', () => {
    renderShell()
    openAllDocs()
    const target = DOC_FIXTURES.notion[1]
    pinFromRowMenu(target)

    fireEvent.contextMenu(screen.getByTestId(`docs-sidebar-pin-${target.id}`))
    expect(screen.getByRole('menuitem', { name: 'Unpin from sidebar' })).toBeDefined()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin from sidebar' }))

    expect(screen.queryByTestId(`docs-sidebar-pin-${target.id}`)).toBeNull()
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_PINS_KEY) ?? 'null')).toEqual([])
  })

  it('keeps pins across a reload', () => {
    const live = DOC_FIXTURES.drive[0]
    window.localStorage.setItem(SIDEBAR_PINS_KEY, JSON.stringify([live]))
    sidebarPinStore.reload()
    renderShell()
    const pin = screen.getByTestId(`docs-sidebar-pin-${live.id}`)
    expect(pin.textContent).toContain(live.title)
  })

  it('shows no pins on the collapsed rail', () => {
    renderShell()
    openAllDocs()
    pinFromRowMenu(DOC_FIXTURES.notion[1])
    expect(screen.getByTestId('docs-sidebar-pins')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(document.querySelector('.moki-sidebar--collapsed')).not.toBeNull()
    expect(screen.queryByTestId('docs-sidebar-pins')).toBeNull()
    expect(screen.getByTestId('sidebar-drag')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(screen.getByTestId('docs-sidebar-pins')).toBeDefined()
  })

  it('refreshes a stale pin title and mark from the loaded lists', () => {
    const live = DOC_FIXTURES.notion[0]
    window.localStorage.setItem(
      SIDEBAR_PINS_KEY,
      JSON.stringify([{ ...live, title: 'Stale title', icon: null }])
    )
    sidebarPinStore.reload()
    renderShell()
    const pin = screen.getByTestId(`docs-sidebar-pin-${live.id}`)
    expect(pin.textContent).toContain(live.title)
    expect(pin.querySelector('.moki-doc-mark-emoji')?.textContent).toBe(live.icon)
  })

  it('keeps the two-class lit override and the inset pop-out for sidebar pins', () => {
    const rule = sidebarCss.match(/\.moki-docs-sidebar-pin\.selected-lit\s*\{([^}]*)\}/)
    expect(rule).not.toBeNull()
    for (const token of ['--moki-selection-fill', '--moki-selection-edge', '--moki-selection-shadow']) {
      expect(rule?.[1]).toContain(`var(${token})`)
    }
    const base = sidebarCss.match(/\.moki-docs-sidebar-pin\s*\{([^}]*)\}/)
    expect(base?.[1]).toMatch(/border:\s*1px solid transparent/)
    // One indent step beyond the lens rows' own inset.
    const pins = sidebarCss.match(/\.moki-docs-sidebar-pins\s*\{([^}]*)\}/)
    expect(pins?.[1]).toMatch(/padding-left:\s*var\(--moki-space-12\)/)
  })
})
