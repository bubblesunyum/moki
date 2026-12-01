import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type {
  AccountsListResult,
  MailListThreadsResult,
  ThreadDetail,
  ThreadSummary
} from '../../../../../../packages/protocol/src/index'
import { LENSES } from '../lenses/registry'
import { RpcProvider } from '../rpc'
import { Shell } from './Shell'
import { ShellProvider } from './ShellProvider'

function mockMoki(): void {
  Object.defineProperty(window, 'moki', {
    value: {
      call: () => Promise.resolve({ ok: true, version: 'test' }),
      on: () => () => {},
      openExternal: () => {}
    },
    configurable: true
  })
}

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

function mailThread(id: string, hour: number): ThreadSummary {
  return {
    id,
    account: 'bubbles@example.com',
    from: { name: `Sender ${id}`, address: `${id}@example.com` },
    subject: `Subject ${id}`,
    snippet: `Snippet ${id}`,
    date: new Date(2026, 10, 20, hour).toISOString(),
    unread: false,
    messageCount: 1,
    pinned: false,
    labelIds: ['INBOX']
  }
}

function mailDetail(summary: ThreadSummary): ThreadDetail {
  return {
    id: summary.id,
    account: summary.account,
    subject: summary.subject,
    messages: [
      {
        id: `m-${summary.id}`,
        from: summary.from,
        to: [],
        cc: [],
        date: summary.date,
        text: summary.snippet,
        isFromMe: false
      }
    ]
  }
}

/* The real inbox shape the Messages lens asks for: enough for the two-pane
 * view to open, select and re-fetch threads while the chrome drives history. */
function mockMailBridge(threads: ThreadSummary[]): void {
  const details = new Map(threads.map((thread) => [`${thread.account}/${thread.id}`, mailDetail(thread)]))
  Object.defineProperty(window, 'moki', {
    value: {
      call: (method: string, params?: { account?: string; id?: string }) => {
        if (method === 'accounts.list') {
          const result: AccountsListResult = {
            accounts: [{ address: 'bubbles@example.com', name: 'Bubbles', status: 'ok' }],
            psymailImport: 'done'
          }
          return Promise.resolve(result)
        }
        if (method === 'mail.listThreads') {
          const result: MailListThreadsResult = { threads, unreachable: [], authExpired: [] }
          return Promise.resolve(result)
        }
        if (method === 'mail.getThread') {
          return Promise.resolve(
            details.get(`${params?.account}/${params?.id}`) ?? {
              id: 'x',
              account: 'y',
              subject: '',
              messages: []
            }
          )
        }
        return Promise.resolve({ ok: true })
      },
      on: () => () => {},
      openExternal: () => {}
    },
    configurable: true
  })
}

async function expectThreadPane(subject: string): Promise<void> {
  const pane = screen.getByTestId('messages-thread-pane')
  await waitFor(() => {
    expect(within(pane).getByTestId('thread-subject').textContent).toContain(subject)
  })
}

beforeEach(() => {
  localStorage.clear()
  mockMoki()
})

afterEach(() => {
  cleanup()
})

describe('Shell', () => {
  it('opens on Messages', () => {
    renderShell()
    const messages = within(lensNav()).getByRole('button', { name: 'Messages' })
    expect(messages.getAttribute('aria-current')).toBe('page')
    expect(messages.classList.contains('selected-lit')).toBe(true)
    expect(screen.getByTestId('messages-list-pane')).toBeDefined()
    expect(screen.getByTestId('messages-thread-pane')).toBeDefined()
  })

  /* title → expected pane testids; null means the `${title} is coming` placeholder.
   * Explicit overrides plus the title-derived default for the mail-bundle lenses. */
  const PANES_BY_TITLE: Record<string, readonly string[]> = {
    Messages: ['messages-list-pane', 'messages-thread-pane'],
    Day: ['day-lens'],
    Atlas: ['atlas-lens'],
    Docs: ['docs-preview-pane', 'docs-nav-all']
  }
  it.each(
    LENSES.map((lens) => {
      const override = PANES_BY_TITLE[lens.title]
      if (override !== undefined) {
        return { title: lens.title, panes: override }
      }
      if (lens.title === 'Commerce' || lens.title === 'Notifications') {
        const id = lens.title.toLowerCase()
        return { title: lens.title, panes: [`${id}-list-pane`, `${id}-thread-pane`] as const }
      }
      /* Feed is the editorial grid now (mok-d52), not the bundle two-pane. */
      if (lens.title === 'Feed') {
        return { title: lens.title, panes: ['feed-lens', 'feed-toolbar'] as const }
      }
      return { title: lens.title, panes: null }
    })
  )('switches to $title and highlights it', ({ title, panes }) => {
    renderShell()
    const row = within(lensNav()).getByRole('button', { name: title })
    fireEvent.click(row)

    expect(row.getAttribute('aria-current')).toBe('page')
    expect(row.classList.contains('selected-lit')).toBe(true)

    if (panes === null) {
      expect(within(screen.getByTestId('shell-content')).getByText(`${title} is coming`)).toBeDefined()
    } else {
      for (const testId of panes) expect(screen.getByTestId(testId)).toBeDefined()
    }
  })

  it('clears the previous highlight when switching lenses', () => {
    renderShell()
    fireEvent.click(within(lensNav()).getByRole('button', { name: 'Day' }))
    expect(
      within(lensNav()).getByRole('button', { name: 'Messages' }).getAttribute('aria-current')
    ).toBeNull()
  })

  it('collapses the sidebar and inspector with the toggles', () => {
    renderShell()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(document.querySelector('.moki-sidebar--collapsed')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse inspector' }))
    expect(document.querySelector('.moki-inspector--collapsed')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Expand inspector' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(document.querySelector('.moki-sidebar--collapsed')).toBeNull()
  })

  it('keeps a drag region in both sidebar states', () => {
    renderShell()
    expect(document.querySelector('[data-testid="sidebar-drag"]')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(document.querySelector('[data-testid="sidebar-drag"]')).not.toBeNull()
  })

  it('renders Back/Forward disabled until navigation exists', () => {
    renderShell()
    for (const name of ['Back', 'Forward'] as const) {
      const button = screen.getByRole('button', { name }) as HTMLButtonElement
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.disabled).toBe(true)
    }
  })

  it('walks the active lens history without ever switching lenses', async () => {
    mockMailBridge([mailThread('t1', 12), mailThread('t2', 11)])
    renderShell()

    // The newest thread opens the pane; clicking t2 records a step.
    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /Sender t2/ }))
    await expectThreadPane('Subject t2')

    const back = (): HTMLButtonElement =>
      screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement
    const forward = (): HTMLButtonElement =>
      screen.getByRole('button', { name: 'Forward' }) as HTMLButtonElement
    expect(back().disabled).toBe(false)
    expect(forward().disabled).toBe(true)

    fireEvent.click(back())
    await expectThreadPane('Subject t1')
    expect(forward().disabled).toBe(false)

    fireEvent.click(forward())
    await expectThreadPane('Subject t2')

    // Another screen has its own (empty) stack; switching there disables the
    // buttons but never happens because of Back itself.
    fireEvent.click(within(lensNav()).getByRole('button', { name: 'Tasks' }))
    expect(back().disabled).toBe(true)
    expect(forward().disabled).toBe(true)

    // Return to Messages: its stack is exactly where it was, and Back walks
    // it while staying on Messages.
    fireEvent.click(within(lensNav()).getByRole('button', { name: 'Messages' }))
    expect(back().disabled).toBe(false)
    fireEvent.click(back())
    await expectThreadPane('Subject t1')
    expect(
      within(lensNav()).getByRole('button', { name: 'Messages' }).getAttribute('aria-current')
    ).toBe('page')
  })

  it('persists toggle state to localStorage', () => {
    renderShell()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Collapse inspector' }))
    expect(localStorage.getItem('moki.shell.sidebarOpen')).toBe('false')
    expect(localStorage.getItem('moki.shell.inspectorOpen')).toBe('false')

    cleanup()
    renderShell()
    expect(document.querySelector('.moki-sidebar--collapsed')).not.toBeNull()
    expect(document.querySelector('.moki-inspector--collapsed')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(localStorage.getItem('moki.shell.sidebarOpen')).toBe('true')
  })

  it('opens the dev Primitives page from the sidebar entry and Cmd+Shift+P', () => {
    renderShell()
    fireEvent.click(screen.getByRole('button', { name: 'Primitives' }))
    expect(within(screen.getByTestId('shell-content')).getByText('Primitives')).toBeDefined()

    fireEvent.keyDown(window, { key: 'P', metaKey: true, shiftKey: true })
    expect(screen.getByTestId('messages-list-pane')).toBeDefined()
  })
})
