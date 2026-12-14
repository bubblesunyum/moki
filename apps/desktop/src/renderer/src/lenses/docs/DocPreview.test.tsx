import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { DocItem } from '../../../../../../../packages/protocol/src/index'
import { DOC_FIXTURES, DOC_SOURCES } from './fixtures'
import { docsCacheKey } from './docsCache'
import { DocPreview } from './DocPreview'

afterEach(() => {
  cleanup()
  delete (window as unknown as { moki?: unknown }).moki
  window.localStorage.removeItem('moki.docs.lastDoc')
  window.localStorage.removeItem('moki.docs.sidebarPins')
  window.localStorage.removeItem('moki.docs.topPins')
  window.localStorage.removeItem('moki.docs.pendingOpen')
  // Seeded recents (docsCache) persist across mounts by design — clear
  // between tests so no test inherits another test's live rows.
  for (const source of DOC_SOURCES) window.localStorage.removeItem(docsCacheKey(source))
})

function guestOrigins(): (string | null)[] {
  return [...document.querySelectorAll('[data-guest-origin]')].map((el) => el.getAttribute('data-guest-origin'))
}

/* Distinct-origin docs for pool churn: none warm, so every cross-origin
 * pick mounts fresh and same-origin picks commit cold. */
function poolDoc(n: number): DocItem {
  const base = DOC_FIXTURES.drive[0]
  return { ...base, id: `pool-doc-${n}`, title: `Pool doc ${n}`, openUrl: `https://pool${n}.example.com/doc` }
}

describe('DocPreview guest pool', () => {
  it('mounts one guest with the overlay up until dom-ready', () => {
    render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    expect(guestOrigins()).toHaveLength(1)
    expect(screen.getByTestId('docs-preview-loading')).toBeDefined()
    fireEvent(screen.getByTestId('docs-preview-frame'), new CustomEvent('dom-ready'))
    expect(screen.queryByTestId('docs-preview-loading')).toBeNull()
  })

  it('a cross-origin pick mounts fresh and keeps the old guest attached but hidden', () => {
    const { rerender } = render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const driveFrame = screen.getByTestId('docs-preview-frame')
    fireEvent(driveFrame, new CustomEvent('dom-ready'))
    expect(screen.queryByTestId('docs-preview-loading')).toBeNull()

    rerender(<DocPreview doc={DOC_FIXTURES.notion[2]} />)
    const notionFrame = screen.getByTestId('docs-preview-frame')
    expect(notionFrame).not.toBe(driveFrame)
    expect(notionFrame.getAttribute('src')).toBe(DOC_FIXTURES.notion[2].openUrl)
    // Fresh mount, blank guest: the overlay is up with it, same commit.
    expect(screen.getByTestId('docs-preview-loading')).toBeDefined()
    // The old guest stays attached — hidden, never detached — with its
    // own src frozen, not re-committed out from under itself.
    expect(document.body.contains(driveFrame)).toBe(true)
    expect(screen.getByTestId('docs-preview-frame-hidden')).toBe(driveFrame)
    expect(driveFrame.getAttribute('src')).toBe(DOC_FIXTURES.drive[1].openUrl)
    expect(guestOrigins()).toHaveLength(2)
  })

  it('re-picking a pooled origin reactivates the same element with no reload and no overlay', () => {
    const { rerender } = render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const driveFrame = screen.getByTestId('docs-preview-frame')
    fireEvent(driveFrame, new CustomEvent('dom-ready'))
    rerender(<DocPreview doc={DOC_FIXTURES.notion[2]} />)
    const notionFrame = screen.getByTestId('docs-preview-frame')
    fireEvent(notionFrame, new CustomEvent('dom-ready'))
    expect(screen.queryByTestId('docs-preview-loading')).toBeNull()

    // Back to the drive doc: the pooled guest reactivates — same
    // element, same src, readiness already established, overlay stays
    // down, and nothing new mounts.
    rerender(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    expect(screen.getByTestId('docs-preview-frame')).toBe(driveFrame)
    expect(driveFrame.getAttribute('src')).toBe(DOC_FIXTURES.drive[1].openUrl)
    expect(screen.queryByTestId('docs-preview-loading')).toBeNull()
    expect(guestOrigins()).toHaveLength(2)
    expect(screen.getByTestId('docs-preview-frame-hidden')).toBe(notionFrame)
  })

  it('a same-origin cold pick commits src on its pooled guest with the overlay up', async () => {
    const first = DOC_FIXTURES.drive[0]
    const second = DOC_FIXTURES.drive[1]
    const { rerender } = render(<DocPreview doc={first} />)
    const frame = screen.getByTestId('docs-preview-frame')
    const run = vi.fn().mockResolvedValue(undefined)
    ;(frame as unknown as Record<string, unknown>).executeJavaScript = run
    fireEvent(frame, new CustomEvent('dom-ready'))
    rerender(<DocPreview doc={second} />)
    // Still one guest — Drive never hops — and its src commits cold.
    await waitFor(() => {
      expect(screen.getByTestId('docs-preview-frame').getAttribute('src')).toBe(second.openUrl)
    })
    expect(screen.getByTestId('docs-preview-frame')).toBe(frame)
    expect(guestOrigins()).toHaveLength(1)
    expect(run).not.toHaveBeenCalled()
    expect(screen.getByTestId('docs-preview-loading')).toBeDefined()
    fireEvent(screen.getByTestId('docs-preview-frame'), new CustomEvent('dom-ready'))
    expect(screen.queryByTestId('docs-preview-loading')).toBeNull()
  })

  it('a warm hop keeps one pooled guest with src frozen', async () => {
    const first = DOC_FIXTURES.craft[0]
    const second = DOC_FIXTURES.craft[1]
    const { rerender } = render(<DocPreview doc={first} />)
    const frame = screen.getByTestId('docs-preview-frame')
    const run = vi.fn().mockResolvedValue(undefined)
    ;(frame as unknown as Record<string, unknown>).executeJavaScript = run
    rerender(<DocPreview doc={second} />)
    expect(screen.getByTestId('docs-preview-frame')).toBe(frame)
    expect(frame.getAttribute('src')).toBe(first.openUrl)
    expect(guestOrigins()).toHaveLength(1)
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  })

  it('evicts the LRU tail past 10 guests', () => {
    const { rerender } = render(<DocPreview doc={poolDoc(0)} />)
    for (let n = 1; n <= 10; n += 1) rerender(<DocPreview doc={poolDoc(n)} />)
    expect(guestOrigins()).toHaveLength(10)
    // pool0 — the least-recently-picked origin — unmounted.
    expect(guestOrigins()).not.toContain('https://pool0.example.com')
    expect(guestOrigins()).toContain('https://pool1.example.com')
    expect(guestOrigins()).toContain('https://pool10.example.com')
    expect(screen.getByTestId('docs-preview-frame').getAttribute('src')).toBe(poolDoc(10).openUrl)
  })

  it('reactivation refreshes recency so the revisited guest survives eviction', () => {
    const { rerender } = render(<DocPreview doc={poolDoc(0)} />)
    fireEvent(screen.getByTestId('docs-preview-frame'), new CustomEvent('dom-ready'))
    for (let n = 1; n <= 9; n += 1) {
      rerender(<DocPreview doc={poolDoc(n)} />)
      fireEvent(screen.getByTestId('docs-preview-frame'), new CustomEvent('dom-ready'))
    }
    expect(guestOrigins()).toHaveLength(10)
    // Revisit pool0 (already painted — no overlay), then churn one more
    // origin: pool1 is now the tail and evicts instead of pool0.
    rerender(<DocPreview doc={poolDoc(0)} />)
    expect(screen.queryByTestId('docs-preview-loading')).toBeNull()
    rerender(<DocPreview doc={poolDoc(10)} />)
    expect(guestOrigins()).toHaveLength(10)
    expect(guestOrigins()).toContain('https://pool0.example.com')
    expect(guestOrigins()).not.toContain('https://pool1.example.com')
  })

  it('right-click drives the active guest, never a hidden one', () => {
    const { rerender } = render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const driveFrame = screen.getByTestId('docs-preview-frame')
    fireEvent(driveFrame, new CustomEvent('dom-ready'))
    rerender(<DocPreview doc={DOC_FIXTURES.notion[2]} />)
    const notionFrame = screen.getByTestId('docs-preview-frame')
    fireEvent(notionFrame, new CustomEvent('dom-ready'))
    const driveBack = vi.fn()
    const notionBack = vi.fn()
    ;(driveFrame as unknown as Record<string, unknown>).goBack = driveBack
    ;(notionFrame as unknown as Record<string, unknown>).goBack = notionBack
    fireEvent.contextMenu(screen.getByTestId('docs-preview'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back' }))
    expect(notionBack).toHaveBeenCalledTimes(1)
    expect(driveBack).not.toHaveBeenCalled()
  })

  it('opens the menu on the active guest’s context-menu signal only', () => {
    let contextHandler: ((params: unknown) => void) | null = null
    ;(window as unknown as { moki: unknown }).moki = {
      call: () => Promise.resolve({ ok: true }),
      on: (event: string, cb: (params: unknown) => void) => {
        if (event === 'web.contextMenu') contextHandler = cb
        return () => {}
      },
      openExternal: vi.fn().mockResolvedValue(undefined)
    }
    const { rerender } = render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const driveFrame = screen.getByTestId('docs-preview-frame')
    fireEvent(driveFrame, new CustomEvent('dom-ready'))
    rerender(<DocPreview doc={DOC_FIXTURES.notion[2]} />)
    const notionFrame = screen.getByTestId('docs-preview-frame')
    fireEvent(notionFrame, new CustomEvent('dom-ready'))
    ;(driveFrame as unknown as Record<string, unknown>).getWebContentsId = () => 7
    ;(notionFrame as unknown as Record<string, unknown>).getWebContentsId = () => 42
    // The hidden drive guest's signal is not this pane's own guest.
    act(() => {
      contextHandler?.({ guestId: 7 })
    })
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => {
      contextHandler?.({ guestId: 42 })
    })
    expect(screen.getByRole('menu', { name: 'Preview navigation' })).toBeDefined()
  })

  it('an empty-pane interlude clears the pool and the next pick mounts fresh', () => {
    const { rerender } = render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    fireEvent(screen.getByTestId('docs-preview-frame'), new CustomEvent('dom-ready'))
    rerender(<DocPreview doc={DOC_FIXTURES.notion[2]} />)
    expect(guestOrigins()).toHaveLength(2)
    rerender(<DocPreview doc={null} />)
    expect(screen.getByTestId('docs-preview-empty')).toBeDefined()
    expect(guestOrigins()).toHaveLength(0)
    // No stale src survives: the next pick mounts its own guest.
    rerender(<DocPreview doc={DOC_FIXTURES.notion[2]} />)
    expect(guestOrigins()).toHaveLength(1)
    expect(screen.getByTestId('docs-preview-frame').getAttribute('src')).toBe(DOC_FIXTURES.notion[2].openUrl)
    expect(screen.getByTestId('docs-preview-loading')).toBeDefined()
  })
})

/* Lifecycle reporting (mok-bgc): pooled guests tell main their
 * visibility + tier once painted, so hidden standard guests can freeze. */
describe('DocPreview guest lifecycle', () => {
  function setGuestState(): ReturnType<typeof vi.fn> {
    const guestState = vi.fn().mockResolvedValue(undefined)
    ;(window as unknown as { moki: unknown }).moki = { guestState, on: () => () => {} }
    return guestState
  }

  function pinId(el: Element, id: number): void {
    ;(el as unknown as Record<string, unknown>).getWebContentsId = () => id
  }

  it('the active guest reports visible=true after dom-ready', () => {
    const guestState = setGuestState()
    render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const frame = screen.getByTestId('docs-preview-frame')
    pinId(frame, 11)
    /* Mounted but not yet painted: nothing reports. */
    expect(guestState).not.toHaveBeenCalled()
    fireEvent(frame, new CustomEvent('dom-ready'))
    expect(guestState).toHaveBeenCalledWith({ guestId: 11, visible: true, tier: 'standard' })
  })

  it('a superseded guest reports visible=false and the new active reports true', () => {
    const guestState = setGuestState()
    const { rerender } = render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const driveFrame = screen.getByTestId('docs-preview-frame')
    pinId(driveFrame, 11)
    fireEvent(driveFrame, new CustomEvent('dom-ready'))
    expect(guestState).toHaveBeenCalledWith({ guestId: 11, visible: true, tier: 'standard' })

    rerender(<DocPreview doc={DOC_FIXTURES.notion[2]} />)
    /* The old guest flips to hidden on the switch — before the new
     * guest has even painted. */
    expect(guestState).toHaveBeenCalledWith({ guestId: 11, visible: false, tier: 'standard' })
    const notionFrame = screen.getByTestId('docs-preview-frame')
    expect(notionFrame).not.toBe(driveFrame)
    pinId(notionFrame, 42)
    expect(guestState).not.toHaveBeenCalledWith({ guestId: 42, visible: true, tier: 'standard' })
    fireEvent(notionFrame, new CustomEvent('dom-ready'))
    expect(guestState).toHaveBeenCalledWith({ guestId: 42, visible: true, tier: 'standard' })
  })

  it('reports the live tier for notification origins', () => {
    const guestState = setGuestState()
    const liveDoc: DocItem = {
      ...DOC_FIXTURES.drive[0],
      id: 'live-doc',
      title: 'Live mail',
      openUrl: 'https://mail.google.com/mail/u/0/#inbox/abc'
    }
    render(<DocPreview doc={liveDoc} />)
    const frame = screen.getByTestId('docs-preview-frame')
    pinId(frame, 5)
    fireEvent(frame, new CustomEvent('dom-ready'))
    expect(guestState).toHaveBeenCalledWith({ guestId: 5, visible: true, tier: 'live' })
  })

  it('stays silent with no bridge and without guestState', () => {
    /* No bridge at all — the pool still paints. */
    render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const frame = screen.getByTestId('docs-preview-frame')
    pinId(frame, 11)
    expect(() => {
      fireEvent(frame, new CustomEvent('dom-ready'))
    }).not.toThrow()
    expect(screen.getByTestId('docs-preview-frame')).toBe(frame)
    cleanup()
    /* Older preload: bridge without the method. */
    ;(window as unknown as { moki: unknown }).moki = { openExternal: vi.fn(), on: () => () => {} }
    render(<DocPreview doc={DOC_FIXTURES.drive[1]} />)
    const frame2 = screen.getByTestId('docs-preview-frame')
    pinId(frame2, 11)
    expect(() => {
      fireEvent(frame2, new CustomEvent('dom-ready'))
    }).not.toThrow()
  })
})
