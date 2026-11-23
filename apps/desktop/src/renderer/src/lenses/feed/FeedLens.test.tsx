import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AccountsListResult,
  MailListThreadsResult,
  ThreadDetail,
  ThreadSummary
} from '../../../../../../../packages/protocol/src/index'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RpcProvider } from '../../rpc/provider'
import { ShellProvider } from '../../shell/ShellProvider'
import { FeedLens } from './FeedLens'

const feedCss = readFileSync(
  join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/feed/FeedLens.css'),
  'utf8'
)
const feedTsx = readFileSync(
  join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/feed/FeedLens.tsx'),
  'utf8'
)

afterEach(() => {
  cleanup()
  delete (window as unknown as { moki?: unknown }).moki
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
})

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
})

function thread(
  id: string,
  opts: { unread?: boolean; pinned?: boolean; subject?: string; name?: string } = {}
): ThreadSummary {
  return {
    id,
    account: 'bubbles@example.com',
    from: { name: opts.name ?? `Sender ${id}`, address: `${id}@example.com` },
    subject: opts.subject ?? `Subject ${id}`,
    snippet: `Snippet ${id}`,
    date: new Date(Date.now() - 30 * 60_000).toISOString(),
    unread: opts.unread ?? false,
    messageCount: 1,
    pinned: opts.pinned ?? false,
    labelIds: ['psymail/feed']
  }
}

function threadDetail(summary: ThreadSummary): ThreadDetail {
  return {
    id: summary.id,
    account: summary.account,
    subject: summary.subject,
    messages: [
      {
        id: 'm1',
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

const seenLabels: unknown[] = []

function mockBridge(threads: ThreadSummary[], extra?: Partial<MailListThreadsResult>): void {
  seenLabels.length = 0
  const detailById = new Map(threads.map((t) => [`${t.account}/${t.id}`, threadDetail(t)]))
  Object.defineProperty(window, 'moki', {
    value: {
      call: (method: string, params?: { label?: unknown; cursor?: unknown }) => {
        if (method === 'accounts.list') {
          const result: AccountsListResult = {
            accounts: [{ address: 'bubbles@example.com', name: 'Bubbles', status: 'ok' }],
            psymailImport: 'done'
          }
          return Promise.resolve(result)
        }
        if (method === 'mail.listThreads') {
          seenLabels.push(params?.label)
          const result: MailListThreadsResult = {
            threads,
            unreachable: [],
            authExpired: [],
            ...extra
          }
          return Promise.resolve(result)
        }
        if (method === 'mail.getThread') {
          const key = `${(params as { account: string; id: string }).account}/${(params as { account: string; id: string }).id}`
          return Promise.resolve(detailById.get(key) ?? { id: 'x', account: 'y', subject: '', messages: [] })
        }
        return Promise.reject(new Error(`unexpected method ${method}`))
      },
      on: () => () => {},
      openExternal: () => Promise.resolve()
    },
    configurable: true
  })
}

/* Cursor-paged bridge: page N+1 arrives only after fetchNextPage, like the
 * helper's per-account cursors. The last page carries no `next`. */
function mockPagedBridge(pages: ThreadSummary[][]): void {
  mockBridge([])
  const detailById = new Map(pages.flat().map((t) => [`${t.account}/${t.id}`, threadDetail(t)]))
  Object.defineProperty(window, 'moki', {
    value: {
      call: (method: string, params?: { label?: unknown; cursor?: unknown }) => {
        if (method === 'accounts.list') {
          const result: AccountsListResult = {
            accounts: [{ address: 'bubbles@example.com', name: 'Bubbles', status: 'ok' }],
            psymailImport: 'done'
          }
          return Promise.resolve(result)
        }
        if (method === 'mail.listThreads') {
          seenLabels.push(params?.label)
          const index = params?.cursor === undefined ? 0 : 1
          const threads = pages[index] ?? []
          const result: MailListThreadsResult = {
            threads,
            unreachable: [],
            authExpired: [],
            ...(index + 1 < pages.length ? { next: { 'bubbles@example.com': String(index + 1) } } : {})
          }
          return Promise.resolve(result)
        }
        if (method === 'mail.getThread') {
          const key = `${(params as { account: string; id: string }).account}/${(params as { account: string; id: string }).id}`
          return Promise.resolve(detailById.get(key) ?? { id: 'x', account: 'y', subject: '', messages: [] })
        }
        return Promise.reject(new Error(`unexpected method ${method}`))
      },
      on: () => () => {},
      openExternal: () => Promise.resolve()
    },
    configurable: true
  })
}

function renderFeed(): void {
  render(
    <RpcProvider>
      <ShellProvider>
        <FeedLens />
      </ShellProvider>
    </RpcProvider>
  )
}

describe('FeedLens', () => {
  it('requests psymail/feed and lays out featured, side and more slots', async () => {
    mockBridge([
      thread('t1', { unread: true }),
      thread('t2'),
      thread('t3'),
      thread('t4'),
      thread('t5')
    ])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    expect(seenLabels).toContain('psymail/feed')

    // Slot mapping: first thread featured, next two side, the rest compact.
    const featured = screen.getByTestId('feed-featured')
    expect(within(featured).getByText('Subject t1')).toBeDefined()
    // The snippet shows only on the featured card.
    expect(within(featured).getByText('Snippet t1')).toBeDefined()
    expect(screen.queryByText('Snippet t2')).toBeNull()

    const side = screen.getByTestId('feed-side')
    expect(within(side).getByRole('button', { name: /Sender t2/ })).toBeDefined()
    expect(within(side).getByRole('button', { name: /Sender t3/ })).toBeDefined()
    expect(within(side).queryByRole('button', { name: /Sender t1/ })).toBeNull()
    expect(within(side).queryByRole('button', { name: /Sender t4/ })).toBeNull()

    const more = screen.getByTestId('feed-more')
    expect(within(more).getByRole('button', { name: /Sender t4/ })).toBeDefined()
    expect(within(more).getByRole('button', { name: /Sender t5/ })).toBeDefined()
    expect(within(more).queryByRole('button', { name: /Sender t1/ })).toBeNull()

    // Unread titles read ink, read titles muted.
    expect(within(featured).getByText('Subject t1').classList.contains('tone-ink')).toBe(true)
    expect(within(side).getByText('Subject t2').classList.contains('tone-muted')).toBe(true)
  })

  it('reads an empty subject as "(no subject)" like psymail', async () => {
    mockBridge([thread('t1', { subject: '   ' })])
    renderFeed()

    expect(await screen.findByText('(no subject)')).toBeDefined()
  })

  it('names the problem instead of clear when accounts fail with nothing loaded', async () => {
    mockBridge([], { unreachable: ['a@example.com'], authExpired: ['b@example.com'] })
    renderFeed()

    expect(await screen.findByText('1 sign-in expired · 1 unreachable')).toBeDefined()
    expect(screen.queryByText('Feed is clear')).toBeNull()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined()
  })

  it('filters All/Unread/Saved client-side, Saved matching pinned threads', async () => {
    mockBridge([
      thread('t1', { unread: true }),
      thread('t2', { pinned: true }),
      thread('t3'),
      thread('t4', { unread: true, pinned: true })
    ])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    expect(screen.getByText('Subject t2')).toBeDefined()

    const group = screen.getByRole('radiogroup', { name: 'Feed filter' })
    expect(group).toBeDefined()
    expect(screen.getByRole('radio', { name: 'Saved' }).textContent).toBe('Saved')

    fireEvent.click(screen.getByRole('radio', { name: 'Unread' }))
    expect(screen.getByText('Subject t1')).toBeDefined()
    expect(screen.getByText('Subject t4')).toBeDefined()
    expect(screen.queryByText('Subject t2')).toBeNull()
    expect(screen.queryByText('Subject t3')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'Saved' }))
    expect(screen.getByText('Subject t2')).toBeDefined()
    expect(screen.getByText('Subject t4')).toBeDefined()
    expect(screen.queryByText('Subject t1')).toBeNull()
    expect(screen.queryByText('Subject t3')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    expect(screen.getByText('Subject t3')).toBeDefined()
  })

  it.each([
    { tab: 'Unread', pages: [[thread('t1')], [thread('t2', { unread: true })]], row: 'Subject t2' },
    { tab: 'Saved', pages: [[thread('t1')], [thread('t2', { pinned: true })]], row: 'Subject t2' }
  ])('$tab advances paging while the filter leaves nothing', async ({ tab, pages, row }) => {
    mockPagedBridge(pages)
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('radio', { name: tab }))

    expect((await screen.findAllByText(row)).length).toBeGreaterThan(0)
    expect(screen.queryByText('Subject t1')).toBeNull()
  })

  it('opens the thread in a peek overlay and closes it with the button and Esc', async () => {
    mockBridge([thread('t1', { unread: true })])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /Sender t1/ }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    await waitFor(() => {
      expect(within(dialog).getByTestId('thread-subject').textContent).toContain('Subject t1')
    })

    // Closing returns to the grid.
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByTestId('feed-featured')).toBeDefined()

    // Esc closes it too.
    fireEvent.click(screen.getByRole('button', { name: /Sender t1/ }))
    await screen.findByRole('dialog')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByTestId('feed-featured')).toBeDefined()
  })

  it('parks on the retry state instead of re-advancing when the next page persistently fails', async () => {
    let listCalls = 0
    const first = [thread('t1')]
    const detailById = new Map(first.map((t) => [`${t.account}/${t.id}`, threadDetail(t)]))
    Object.defineProperty(window, 'moki', {
      value: {
        call: (method: string, params?: { label?: unknown; cursor?: unknown; account?: string; id?: string }) => {
          if (method === 'accounts.list') {
            const result: AccountsListResult = {
              accounts: [{ address: 'bubbles@example.com', name: 'Bubbles', status: 'ok' }],
              psymailImport: 'done'
            }
            return Promise.resolve(result)
          }
          if (method === 'mail.listThreads') {
            listCalls += 1
            if (params?.cursor === undefined) {
              const result: MailListThreadsResult = {
                threads: first,
                unreachable: [],
                authExpired: [],
                next: { 'bubbles@example.com': '1' }
              }
              return Promise.resolve(result)
            }
            return Promise.reject(new Error('page down'))
          }
          if (method === 'mail.getThread') {
            const key = `${params?.account}/${params?.id}`
            return Promise.resolve(detailById.get(key) ?? { id: 'x', account: 'y', subject: '', messages: [] })
          }
          return Promise.reject(new Error(`unexpected method ${method}`))
        },
        on: () => () => {},
        openExternal: () => Promise.resolve()
      },
      configurable: true
    })
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('radio', { name: 'Unread' }))

    // The filter leaves nothing, the advance rejects, and the lens must park
    // on the retry state instead of firing fetchNextPage forever.
    expect(await screen.findByText("Couldn't load more stories", {}, { timeout: 5000 })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined()
    const parked = listCalls
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(listCalls).toBe(parked)
  })

  it('returns focus to the opener when the peek closes', async () => {
    mockBridge([thread('t1', { unread: true })])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    const opener = screen.getByRole('button', { name: /Sender t1/ })
    opener.focus()
    fireEvent.click(opener)
    await screen.findByRole('dialog')

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('marks the background inert while the peek is open', async () => {
    mockBridge([thread('t1')])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    const toolbar = screen.getByTestId('feed-toolbar')
    const scroll = screen.getByTestId('feed-scroll')
    expect(toolbar.hasAttribute('inert')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /Sender t1/ }))
    await screen.findByRole('dialog')
    expect(toolbar.hasAttribute('inert')).toBe(true)
    expect(scroll.hasAttribute('inert')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toolbar.hasAttribute('inert')).toBe(false)
    expect(scroll.hasAttribute('inert')).toBe(false)
  })

  it('shows a quiet empty state when the filter leaves nothing', async () => {
    mockBridge([thread('t1')])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('radio', { name: 'Unread' }))

    expect(await screen.findByText('Feed is clear')).toBeDefined()
  })

  it('keeps an inert search and wires the inspector toggle', async () => {
    mockBridge([thread('t1')])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()

    const search = screen.getByRole('button', { name: 'Search feed' })
    expect(search.getAttribute('aria-disabled')).toBe('true')

    expect(window.localStorage.getItem('moki.shell.inspectorOpen')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle inspector' }))
    expect(window.localStorage.getItem('moki.shell.inspectorOpen')).toBe('false')
  })

  it('keeps its styles token-bound with a two-class selected override', () => {
    expect(feedCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    const rule = feedCss.match(/\.moki-feed-toolbar\s+\.moki-segment\.selected-lit\s*\{([^}]*)\}/)
    expect(rule).not.toBeNull()
    for (const token of ['--moki-selection-fill', '--moki-selection-edge', '--moki-selection-shadow']) {
      expect(rule?.[1]).toContain(`var(${token})`)
    }
  })

  it('owns its layout and never borrows the inbox two-pane', () => {
    expect(feedTsx).not.toContain('InboxLayout.css')
    expect(feedTsx).not.toMatch(/import.*BundleLens/)
  })
})
