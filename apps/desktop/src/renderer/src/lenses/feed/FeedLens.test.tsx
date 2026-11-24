import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AccountsListResult,
  MailListThreadsResult,
  ThreadDetail,
  ThreadSummary
} from '../../../../../../../packages/protocol/src/index'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RpcProvider } from '../../rpc/provider'
import { HistoryChrome } from '../../shell/testHistoryChrome'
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
const peekCss = readFileSync(join(process.cwd(), 'apps/desktop/src/renderer/src/ui/Peek.css'), 'utf8')
const dayCss = readFileSync(
  join(process.cwd(), 'apps/desktop/src/renderer/src/lenses/day/DayLens.css'),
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

function renderFeedWithChrome(): void {
  render(
    <RpcProvider>
      <ShellProvider>
        <HistoryChrome screen="feed" />
        <FeedLens />
      </ShellProvider>
    </RpcProvider>
  )
}

describe('FeedLens', () => {
  it('requests psymail/feed and renders every thread in content-seeded sections', async () => {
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

    // Every thread renders exactly once across the sections.
    for (const id of ['t1', 't2', 't3', 't4', 't5']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`Sender ${id}`) }).length).toBe(1)
    }

    // At most one compact strip per cycle — the tail never decays into rows.
    // Strips carry indexed testids (feed-compact-row-N) so the id stays
    // unique per render; the regex counts them all.
    expect(screen.queryAllByTestId(/feed-compact-row-/).length).toBeLessThanOrEqual(1)

    // Unread titles read ink, read titles muted.
    expect(screen.getByText('Subject t1').classList.contains('tone-ink')).toBe(true)
    expect(screen.getByText('Subject t2').classList.contains('tone-muted')).toBe(true)

    // Unread threads carry the avatar dot; read threads do not.
    const unreadButton = screen.getByRole('button', { name: /Sender t1/ })
    expect(unreadButton.querySelector('.moki-avatar-indicator')).not.toBeNull()
    const readButton = screen.getByRole('button', { name: /Sender t2/ })
    expect(readButton.querySelector('.moki-avatar-indicator')).toBeNull()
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

  it('surfaces unreachable accounts as a toolbar status popover with a retry', async () => {
    mockBridge([thread('t1')], { unreachable: ['work@example.com'] })
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    // The grid carries no banner row; the diagnosis lives behind the icon.
    expect(screen.queryByRole('note')).toBeNull()
    const status = screen.getByRole('button', { name: 'Feed status: 1 unreachable' })
    expect(status.getAttribute('aria-haspopup')).toBe('dialog')

    // The icon opens a dialog naming the account and the meaning; its
    // Retry button refetches the feed and account queries and closes it.
    fireEvent.click(status)
    const dialog = await screen.findByRole('dialog', { name: 'Feed status: 1 unreachable' })
    expect(within(dialog).getByText(/work@example.com/)).toBeDefined()
    expect(within(dialog).getByText(/connection problem/i)).toBeDefined()
    const callsBefore = seenLabels.length
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
    await waitFor(() => {
      expect(seenLabels.length).toBeGreaterThan(callsBefore)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('treats a pure expired-sign-in status as information, not a retry', async () => {
    mockBridge([thread('t1')], { authExpired: ['b@example.com'] })
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    const status = screen.getByRole('button', { name: 'Feed status: 1 sign-in expired' })
    fireEvent.click(status)
    const dialog = await screen.findByRole('dialog', { name: 'Feed status: 1 sign-in expired' })
    expect(within(dialog).getByText(/open Psymail/i)).toBeDefined()
    // Retry cannot restore a sign-in: no promise of one in the dialog.
    expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('dismisses the status popover on Escape and returns focus to the icon', async () => {
    mockBridge([thread('t1')], { unreachable: ['work@example.com'] })
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Feed status: 1 unreachable' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Feed status: 1 unreachable' })
    )
  })

  it('never reopens the popover on its own after a retry heals the account', async () => {
    // Mutable pages: page 1 starts unreachable, heals on the retry's
    // refetch, and a later page (the Unread tab's load-more) fails a
    // different account. The popover must not pop back open at its stale
    // position when the new status arrives — only a click opens it.
    let firstPageUnreachable: string[] = ['a@example.com']
    const detailById = new Map(
      [thread('t1'), thread('t2')].map((t) => [`${t.account}/${t.id}`, threadDetail(t)])
    )
    seenLabels.length = 0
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
            const cursor = params?.cursor
            const result: MailListThreadsResult =
              cursor === undefined
                ? {
                    threads: [thread('t1')],
                    unreachable: firstPageUnreachable,
                    authExpired: [],
                    next: { 'bubbles@example.com': 'page-2' }
                  }
                : { threads: [thread('t2')], unreachable: ['b@example.com'], authExpired: [] }
            return Promise.resolve(result)
          }
          if (method === 'mail.getThread') {
            const key = `${(params as { account: string; id: string }).account}/${(params as { account: string; id: string }).id}`
            return Promise.resolve(
              detailById.get(key) ?? { id: 'x', account: 'y', subject: '', messages: [] }
            )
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
    fireEvent.click(screen.getByRole('button', { name: 'Feed status: 1 unreachable' }))
    const dialog = await screen.findByRole('dialog')

    // The retry heals page 1: the status (and the popover with it) goes
    // away on its own.
    firstPageUnreachable = []
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Feed status: 1 unreachable' })).toBeNull()
    })

    // A later page fails a different account. The icon comes back — the
    // popover must not come back with it.
    fireEvent.click(screen.getByRole('radio', { name: 'Unread' }))
    const nextIcon = await screen.findByRole('button', { name: 'Feed status: 1 unreachable' })
    expect(screen.queryByRole('dialog')).toBeNull()

    // The new icon opens a fresh popover naming the new account.
    fireEvent.click(nextIcon)
    const reopened = await screen.findByRole('dialog')
    expect(within(reopened).getByText(/b@example\.com/)).toBeDefined()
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
    expect(screen.getByText('Subject t1')).toBeDefined()

    // Esc closes it too.
    fireEvent.click(screen.getByRole('button', { name: /Sender t1/ }))
    await screen.findByRole('dialog')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Subject t1')).toBeDefined()
  })

  it('the window chrome dismisses the peek on Back and has nowhere forward', async () => {
    mockBridge([thread('t1')])
    renderFeedWithChrome()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    const back = screen.getByRole('button', { name: 'History back' }) as HTMLButtonElement
    const forward = screen.getByRole('button', { name: 'History forward' }) as HTMLButtonElement
    expect(back.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /Sender t1/ }))
    expect(await screen.findByRole('dialog')).toBeDefined()
    expect(back.disabled).toBe(false)
    expect(forward.disabled).toBe(true)

    fireEvent.click(back)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(back.disabled).toBe(true)
  })

  it('opens the peek top-anchored in the shared card', async () => {
    mockBridge([thread('t1', { unread: true })])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /Sender t1/ }))

    const dialog = await screen.findByRole('dialog')
    // Top anchor: the thread starts at its first line, never pinned bottom.
    expect(within(dialog).getByTestId('thread-pane').classList.contains('moki-thread--top')).toBe(true)
  })

  it('dismisses on Esc and restores the opener, never on an inside press', async () => {
    mockBridge([thread('t1', { unread: true })])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    const opener = screen.getByRole('button', { name: /Sender t1/ })
    opener.focus()
    fireEvent.click(opener)
    const dialog = await screen.findByRole('dialog')
    // A press inside the card is not a backdrop dismiss.
    fireEvent.mouseDown(dialog)
    expect(screen.queryByRole('dialog')).not.toBeNull()
    // Esc dismisses and focus lands back on the opener.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('the shared geometry and filter-free contract live in ui/Peek.css, not the lenses', () => {
    // jsdom lays nothing out, so the shared geometry (one content-column
    // card, 100% of the column inside a 24px inset, capped at 1160x860) and
    // the no-filter-over-a-scroller contract are read from ui/Peek.css
    // text, not pixels — three guards, each earning its place.
    expect(peekCss).toMatch(/\.moki-peek-card\s*\{[^}]*width:\s*100%/)
    expect(peekCss).toMatch(/\.moki-peek-card\s*\{[^}]*height:\s*100%/)
    expect(peekCss).toMatch(/\.moki-peek-card\s*\{[^}]*max-width:\s*1160px/)
    expect(peekCss).toMatch(/\.moki-peek-card\s*\{[^}]*max-height:\s*860px/)
    const peekRules = peekCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(peekRules).not.toMatch(/backdrop-filter|filter\s*:|translateZ|@media\s*\(max-width/)
    expect(`${feedCss}\n${dayCss}`).not.toMatch(/\.moki-(feed-)?peek-(backdrop|card)\b/)
  })

  it('passes stretched card height down to the cover (card → hit → cover)', () => {
    // Static source assertions, same pattern as the stylesheet test: a flex
    // column stretches children on the cross axis only, so the hit must
    // grow for the flex-[1_0_0] cover to consume a stretched card's
    // leftover — otherwise the slack pools as dead glass below the text.
    expect(feedCss).toMatch(/\.moki-feed-card--large\s*\{[^}]*display:\s*flex/)
    expect(feedCss).toMatch(
      /\.moki-feed-card--large\s+\.moki-feed-hit\s*\{[^}]*flex:\s*1 1 auto/
    )
    expect(feedCss).toMatch(
      /\.moki-feed-card--side\s+\.moki-feed-hit\s*\{[^}]*flex:\s*1 1 auto/
    )
    expect(feedCss).toMatch(/\.moki-feed-side\s*>\s*\.moki-feed-card\s*\{[^}]*flex:\s*1 1 0/)
  })

  it('clamps the description at two lines without reserving a fixed box', async () => {
    // Figma 348:4955 sizes the description to its own content; two lines is
    // the ceiling, not the floor. Static asserts again (jsdom lays nothing
    // out): the clamp caps long real snippets, and any height/min-height
    // on the rule would hand a one-line description an empty second line.
    mockBridge([thread('t1')])
    renderFeed()

    const snippet = await screen.findByText('Snippet t1')
    expect(snippet.className).toContain('moki-feed-snippet')
    expect(feedCss).toMatch(/\.moki-feed-snippet\s*\{[^}]*-webkit-line-clamp:\s*2/)
    const rule = feedCss.match(/\.moki-feed-snippet\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).not.toMatch(/height\s*:/)
  })

  it('floats the toolbar over a full-bleed scroll, padded off the top edge', () => {
    // The scroll is a flat scrolling view, so it runs to the window's
    // edges; the toolbar is chrome floating over it and carries the 12px
    // top inset itself. The content clears 12 + the 36px bar + 12px gap.
    expect(feedCss).toMatch(/\.moki-feed-toolbar\s*\{[^}]*position:\s*absolute/)
    expect(feedCss).toMatch(/\.moki-feed-toolbar\s*\{[^}]*top:\s*var\(--moki-space-12\)/)
    expect(feedCss).toMatch(/\.moki-feed-content\s*\{[^}]*padding-top:\s*60px/)
    // Scroll-into-view has to clear the same 12 + 36 + 12 the content does,
    // or a capture of a below-fold row photographs it touching the bar.
    expect(feedCss).toMatch(/\.moki-feed-scroll\s*\{[^}]*scroll-padding-top:\s*60px/)
    expect(feedCss).toMatch(/\.moki-feed-content\s*\{[^}]*max-width:\s*1080px/)
  })

  it('fetches extra feed pages on load when the capture knob asks for them', async () => {
    window.history.replaceState({}, '', '/?mokiFeedPages=2')
    mockPagedBridge([[thread('t1')], [thread('t2')]])
    renderFeed()

    // Page two arrives on load without a tab switch — the knob feeds the
    // below-the-fold states (the compact strip) a capture then scrolls to.
    expect(await screen.findByText('Subject t2')).toBeDefined()
  })

  it('opens the status popover at rest when the capture knob asks for it', async () => {
    window.history.replaceState({}, '', '/?mokiFeedStatus=work@example.com')
    mockBridge([thread('t1')])
    renderFeed()

    // The knob fakes the account unreachable and opens the popover on
    // mount, so a capture pins the surface without scripting a click.
    const dialog = await screen.findByRole('dialog', { name: 'Feed status: 1 unreachable' })
    expect(within(dialog).getByText(/work@example.com/)).toBeDefined()
  })

  it('opens the peek at rest when the capture knob names a thread', async () => {
    window.history.replaceState({}, '', '/?mokiFeedPeek=t1')
    mockBridge([thread('t1', { unread: true })])
    renderFeed()

    // The knob opens exactly like a card click once the id resolves.
    const dialog = await screen.findByRole('dialog', { name: /Thread preview/ })
    await waitFor(() => {
      expect(within(dialog).getByTestId('thread-subject').textContent).toContain('Subject t1')
    })

    // Closing stays closed — the knob fires once, never reopens.
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a user-opened peek spends the capture knob so a later page never pops one', async () => {
    // The knob names an id on a later page: the user opens and closes
    // their own peek before that page lands, and the arrival must not pop
    // an unprompted peek over the grid.
    window.history.replaceState({}, '', '/?mokiFeedPeek=t2')
    mockPagedBridge([[thread('t1')], [thread('t2', { unread: true })]])
    renderFeed()

    expect(await screen.findByText('Subject t1')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /Sender t1/ }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    // The later page lands (Unread still matches the knob's id) — no peek.
    fireEvent.click(screen.getByRole('radio', { name: 'Unread' }))
    expect(await screen.findByText('Subject t2')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('warns and stays shut for an unknown capture peek id, never a blank pane', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      window.history.replaceState({}, '', '/?mokiFeedPeek=nope')
      mockBridge([thread('t1')])
      renderFeed()

      expect(await screen.findByText('Subject t1')).toBeDefined()
      expect(screen.queryByRole('dialog')).toBeNull()
      await waitFor(() => {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('mokiFeedPeek'))
      })
      // Still no peek after the warning settled — the grid stands alone.
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      warn.mockRestore()
    }
  })

  it('shows email images over the gradient when the body carries one', async () => {
    const photo = 'https://example.com/photo.jpg'
    const htmlThreads = [thread('t1')]
    const detailById = new Map(
      htmlThreads.map((t) => [
        `${t.account}/${t.id}`,
        {
          id: t.id,
          account: t.account,
          subject: t.subject,
          messages: [
            {
              id: 'm1',
              from: t.from,
              to: [],
              cc: [],
              date: t.date,
              html: `<p>Hello</p><img src="${photo}">`,
              text: null,
              isFromMe: false
            }
          ]
        }
      ])
    )
    // Probe every candidate as a real photo so the hook picks it.
    const RealImage = globalThis.Image
    class ProbeImage {
      naturalWidth = 400
      naturalHeight = 300
      referrerPolicy = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', ProbeImage as unknown as typeof Image)
    Object.defineProperty(window, 'moki', {
      value: {
        call: (method: string) => {
          if (method === 'accounts.list') {
            const result: AccountsListResult = {
              accounts: [{ address: 'bubbles@example.com', name: 'Bubbles', status: 'ok' }],
              psymailImport: 'done'
            }
            return Promise.resolve(result)
          }
          if (method === 'mail.listThreads') {
            const result: MailListThreadsResult = { threads: htmlThreads, unreachable: [], authExpired: [] }
            return Promise.resolve(result)
          }
          if (method === 'mail.getThread') {
            return Promise.resolve(detailById.get('bubbles@example.com/t1'))
          }
          return Promise.reject(new Error('unexpected method'))
        },
        on: () => () => {},
        openExternal: () => Promise.resolve()
      },
      configurable: true
    })
    try {
      renderFeed()
      expect(await screen.findByText('Subject t1')).toBeDefined()
      await waitFor(() => {
        const img = document.querySelector('.moki-feed-well-img') as HTMLImageElement | null
        expect(img?.getAttribute('src')).toBe(photo)
      })
    } finally {
      vi.unstubAllGlobals()
      if (RealImage !== undefined) globalThis.Image = RealImage
    }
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
