import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { HistoryChrome } from '../../../shell/testHistoryChrome'
import { initialPeekUrl, WebViewWidget } from './WebViewWidget'
import { WebPeek } from './WebPeek'
import { SHELL_CONTENT_CLASS } from '../../../ui'
import { hostOf, isSecureUrl, normalizeAddress, WEBVIEW_HOME_DEFAULT } from './webviewShared'

function emit(el: Element, type: string, url: string, extra?: Record<string, unknown>): void {
  /* Through fireEvent so React flushes the state update before we assert. */
  fireEvent(el, Object.assign(new Event(type), { url }, extra))
}

function setMockBridge(): { openExternal: ReturnType<typeof vi.fn> } {
  const openExternal = vi.fn().mockResolvedValue(undefined)
  popupHandlers.length = 0
  ;(window as unknown as { moki: unknown }).moki = {
    openExternal,
    on: (event: string, cb: (...args: never[]) => void) => {
      if (event === 'web.popup') popupHandlers.push(cb as (params: unknown) => void)
      return () => {}
    }
  }
  return { openExternal }
}

/* Popups arrive over `web.popup` (main denied the native window). */
const popupHandlers: Array<(params: unknown) => void> = []

function firePopup(url: string): void {
  act(() => {
    for (const cb of popupHandlers) cb({ url })
  })
}

function firePopupRaw(params: unknown): void {
  act(() => {
    for (const cb of popupHandlers) cb(params)
  })
}

function clearMockBridge(): void {
  popupHandlers.length = 0
  delete (window as unknown as { moki?: unknown }).moki
}

afterEach(() => {
  cleanup()
  clearMockBridge()
  window.history.replaceState({}, '', '/')
})

beforeEach(() => window.localStorage.clear())

describe('hostOf', () => {
  it('returns the hostname and never an empty string', () => {
    expect(hostOf('https://accounts.example.com/o/oauth2/auth?x=1')).toBe('accounts.example.com')
    expect(hostOf('not a url')).toBe('not a url')
  })
})

describe('initialPeekUrl', () => {
  it('opens validated ?mokiPeek= addresses and rejects the rest', () => {
    window.history.replaceState({}, '', '/?mokiPeek=https://auth.example.com/login')
    expect(initialPeekUrl()).toBe('https://auth.example.com/login')
    window.history.replaceState({}, '', '/?mokiPeek=javascript:alert(1)')
    expect(initialPeekUrl()).toBeNull()
    window.history.replaceState({}, '', '/')
    expect(initialPeekUrl()).toBeNull()
  })
})

function PeekWithChrome(): React.JSX.Element {
  const [open, setOpen] = useState(true)
  return (
    <>
      <HistoryChrome screen="day" />
      {open ? (
        <WebPeek
          url="https://example.com/start"
          onClose={() => setOpen(false)}
          onExpand={() => {}}
        />
      ) : null}
    </>
  )
}

describe('WebPeek', () => {
  it('the window chrome walks the guest history and dismisses at its base', () => {
    render(<PeekWithChrome />)
    const frame = screen.getByTestId('web-peek-frame') as HTMLElement & {
      canGoBack?: () => boolean
      canGoForward?: () => boolean
      goBack?: () => void
      goForward?: () => void
    }
    const goBack = vi.fn()
    const goForward = vi.fn()
    frame.canGoBack = () => true
    frame.canGoForward = () => true
    frame.goBack = goBack
    frame.goForward = goForward
    fireEvent(frame, new Event('dom-ready'))

    const back = screen.getByRole('button', { name: 'History back' }) as HTMLButtonElement
    const forward = screen.getByRole('button', { name: 'History forward' }) as HTMLButtonElement
    expect(back.disabled).toBe(false)
    expect(forward.disabled).toBe(false)

    // With guest history the chrome walks the page, never closing the peek.
    fireEvent.click(back)
    expect(goBack).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('web-peek')).not.toBeNull()
    fireEvent.click(forward)
    expect(goForward).toHaveBeenCalledTimes(1)

    // At the guest's base, Back dismisses the peek.
    frame.canGoBack = () => false
    fireEvent(frame, new Event('dom-ready'))
    fireEvent.click(back)
    expect(screen.queryByTestId('web-peek')).toBeNull()
  })

  it('dismisses through the shared Peek with one Esc path and one backdrop path', () => {
    // Behaviour, not source text: Esc and a backdrop press each dismiss
    // exactly once — the ⌘O listener here must never double as Esc.
    const onEsc = vi.fn()
    render(<WebPeek url="https://example.com/a" onClose={onEsc} onExpand={() => {}} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onEsc).toHaveBeenCalledTimes(1)
    cleanup()
    const onBackdrop = vi.fn()
    render(<WebPeek url="https://example.com/a" onClose={onBackdrop} onExpand={() => {}} />)
    fireEvent.mouseDown(screen.getByTestId('web-peek').parentElement as HTMLElement)
    expect(onBackdrop).toHaveBeenCalledTimes(1)
  })

  it('renders the dialog with the host and a sandboxed frame', () => {
    render(<WebPeek url="https://accounts.example.com/o/auth" onClose={() => {}} onExpand={() => {}} />)
    expect(screen.getByTestId('web-peek')).toBeDefined()
    expect(screen.getByRole('dialog', { name: 'Preview of accounts.example.com' })).toBeDefined()
    const frame = screen.getByTestId('web-peek-frame')
    expect(frame.getAttribute('src')).toBe('https://accounts.example.com/o/auth')
    expect(frame.getAttribute('partition')).toBe('persist:moki-websites')
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('allowpopups')).toBe('')
  })

  it('closes on Escape', () => {
    let closed = false
    render(<WebPeek url="https://example.com" onClose={() => { closed = true }} onExpand={() => {}} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(closed).toBe(true)
  })

  it('expands with ⌘O and follows validated in-peek redirects', () => {
    let expanded: string | null = null
    render(
      <WebPeek
        url="https://auth.example.com/start"
        onClose={() => {}}
        onExpand={(url) => { expanded = url }}
      />
    )
    emit(screen.getByTestId('web-peek-frame'), 'did-navigate', 'https://auth.example.com/finish')
    expect(screen.getByRole('dialog', { name: 'Preview of auth.example.com' })).toBeDefined()
    fireEvent.keyDown(window, { key: 'o', metaKey: true })
    expect(expanded).toBe('https://auth.example.com/finish')
  })

  it('ignores in-peek navigations to unsafe schemes', () => {
    render(<WebPeek url="https://auth.example.com/start" onClose={() => {}} onExpand={() => {}} />)
    emit(screen.getByTestId('web-peek-frame'), 'did-navigate', 'javascript:alert(1)')
    expect(screen.getByRole('dialog', { name: 'Preview of auth.example.com' })).toBeDefined()
  })

  it('reports visible=true with tier once the guest is ready', () => {
    const guestState = vi.fn().mockResolvedValue(undefined)
    ;(window as unknown as { moki: unknown }).moki = { guestState, on: () => () => {} }
    render(<WebPeek url="https://example.com/a" onClose={() => {}} onExpand={() => {}} />)
    const frame = screen.getByTestId('web-peek-frame') as HTMLElement & {
      getWebContentsId?: () => number
    }
    frame.getWebContentsId = () => 9
    expect(guestState).not.toHaveBeenCalled()
    fireEvent(frame, new Event('dom-ready'))
    expect(guestState).toHaveBeenCalledWith({ guestId: 9, visible: true, tier: 'standard' })
  })
})

describe('WebViewWidget peek', () => {
  it('opens a Peek on popup requests instead of leaving the app', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('https://accounts.example.com/o/auth')
    expect(screen.getByTestId('web-peek')).toBeDefined()
    expect(screen.getByRole('dialog', { name: 'Preview of accounts.example.com' })).toBeDefined()
    /* The tile home is untouched while the peek is open. */
    expect(screen.getByTestId('day-webview-frame').getAttribute('src')).toBe(WEBVIEW_HOME_DEFAULT)
  })

  it('blocks unsafe popup schemes quietly', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('javascript:alert(1)')
    expect(screen.queryByTestId('web-peek')).toBeNull()
  })

  it('ignores param-less popup notifications without throwing', () => {
    setMockBridge()
    render(<WebViewWidget />)
    expect(() => {
      firePopupRaw(undefined)
      firePopupRaw(null)
      firePopupRaw({})
      firePopupRaw({ url: 42 })
    }).not.toThrow()
    expect(screen.queryByTestId('web-peek')).toBeNull()
  })

  it('dismisses on backdrop left-click, X and Escape — never right-click', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('https://example.com/auth')
    /* The testid rides the card now — the dim surround is its parent. */
    const backdrop = (): HTMLElement => screen.getByTestId('web-peek').parentElement as HTMLElement
    /* Right button on the dim surround is not a dismiss. */
    fireEvent.mouseDown(backdrop(), { button: 2 })
    expect(screen.queryByTestId('web-peek')).not.toBeNull()
    fireEvent.mouseDown(backdrop())
    expect(screen.queryByTestId('web-peek')).toBeNull()

    firePopup('https://example.com/auth')
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByTestId('web-peek')).toBeNull()

    firePopup('https://example.com/auth')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('web-peek')).toBeNull()
  })

  it('a press inside the card is not a backdrop dismiss', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('https://example.com/auth')
    const dialog = screen.getByRole('dialog')
    /* The target is the card, not the backdrop — stays open. */
    fireEvent.mouseDown(dialog)
    expect(screen.queryByTestId('web-peek')).not.toBeNull()
    fireEvent.mouseDown(screen.getByTestId('web-peek').parentElement as HTMLElement)
    expect(screen.queryByTestId('web-peek')).toBeNull()
  })

  it('keeps Peek right-clicks out of the tile toggle', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('https://example.com/a')
    /* Portal events bubble through the React tree: the Peek stops its
     * own right-clicks so the tile never sees them. */
    fireEvent.contextMenu(screen.getByTestId('web-peek'))
    expect(screen.queryByTestId('web-peek')).not.toBeNull()
    expect(screen.queryByLabelText('Web address')).toBeNull()
  })

  it('expand promotes the peeked page into the tile', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('https://example.com/signed-in')
    fireEvent.click(screen.getByRole('button', { name: 'Open in tile' }))
    expect(screen.queryByTestId('web-peek')).toBeNull()
    expect(screen.getByTestId('day-webview-frame').getAttribute('src')).toBe('https://example.com/signed-in')
    expect(JSON.parse(window.localStorage.getItem('moki.day.webview.home') ?? 'null')).toBe(
      'https://example.com/signed-in'
    )
  })

  it('opens from ?mokiPeek= for captures', () => {
    window.history.replaceState({}, '', '/?mokiPeek=https://auth.example.com/login')
    render(<WebViewWidget />)
    expect(screen.getByRole('dialog', { name: 'Preview of auth.example.com' })).toBeDefined()
  })

  it('keeps the shared allowlist intact', () => {
    expect(normalizeAddress('example.com/inbox')).toBe('https://example.com/inbox')
    expect(normalizeAddress('file:///etc/passwd')).toBeNull()
    expect(isSecureUrl('https://example.com')).toBe(true)
    expect(isSecureUrl('http://example.com')).toBe(false)
  })

  it('shows no lock for plain http previews', () => {
    render(<WebPeek url="http://paywall.example/login" onClose={() => {}} onExpand={() => {}} />)
    /* The portal lands on body, not in the render container. */
    const peek = document.body.querySelector('[data-testid="web-peek"]')
    expect(peek?.querySelector('.moki-peek-host')?.textContent).toContain('paywall.example')
    /* The lock glyph only renders for https. */
    expect(peek?.innerHTML).not.toContain('lucide-lock')
    cleanup()
    render(<WebPeek url="https://paywall.example/login" onClose={() => {}} onExpand={() => {}} />)
    expect(document.body.querySelector('[data-testid="web-peek"]')?.innerHTML).toContain('lucide-lock')
  })

  it('portals into the shell content area when present at mount', () => {
    document.body.innerHTML = `<main class="${SHELL_CONTENT_CLASS}"></main>`
    try {
      render(<WebPeek url="https://example.com/a" onClose={() => {}} onExpand={() => {}} />)
      expect(document.querySelector(`.${SHELL_CONTENT_CLASS} [data-testid="web-peek"]`)).not.toBeNull()
    } finally {
      document.body.innerHTML = ''
    }
  })

  it('keeps a stable portal target once mounted (no guest-destroying flip)', () => {
    const { rerender } = render(<WebPeek url="https://example.com/a" onClose={() => {}} onExpand={() => {}} />)
    expect(document.body.querySelector('[data-testid="web-peek"]')).not.toBeNull()
    /* Shell mounts late (first-paint capture path): the peek must stay
     * where it mounted instead of moving and destroying the guest. */
    const shell = document.createElement('main')
    shell.setAttribute('class', SHELL_CONTENT_CLASS)
    document.body.appendChild(shell)
    try {
      rerender(<WebPeek url="https://example.com/a" onClose={() => {}} onExpand={() => {}} />)
      expect(document.body.querySelector('[data-testid="web-peek"]')).not.toBeNull()
      expect(shell.querySelector('[data-testid="web-peek"]')).toBeNull()
    } finally {
      shell.remove()
    }
  })

  it('a second popup retitles and re-targets Expand instead of going stale', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('https://first.example/a')
    expect(screen.getByRole('dialog', { name: 'Preview of first.example' })).toBeDefined()
    firePopup('https://second.example/b')
    expect(screen.getByRole('dialog', { name: 'Preview of second.example' })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Open in tile' }))
    expect(screen.queryByTestId('web-peek')).toBeNull()
    expect(screen.getByTestId('day-webview-frame').getAttribute('src')).toBe('https://second.example/b')
  })

  it('nested popups swap the peek content and credentialed URLs never load', () => {
    setMockBridge()
    render(<WebViewWidget />)
    firePopup('https://auth.example.com/start')
    expect(screen.getByRole('dialog', { name: 'Preview of auth.example.com' })).toBeDefined()
    /* A popup from inside the peek replaces the content — no peek-in-peek. */
    firePopup('https://app.example.com/next')
    expect(screen.getByRole('dialog', { name: 'Preview of app.example.com' })).toBeDefined()
    firePopup('https://user:secret@evil.example/x')
    expect(screen.getByRole('dialog', { name: 'Preview of app.example.com' })).toBeDefined()
    expect(screen.queryByTestId('web-peek')).not.toBeNull()
  })

  it('tracks hash navigations into Expand', () => {
    let expanded: string | null = null
    render(
      <WebPeek
        url="https://app.example.com/#/login"
        onClose={() => {}}
        onExpand={(url) => { expanded = url }}
      />
    )
    const frame = screen.getByTestId('web-peek-frame')
    emit(frame, 'did-navigate-in-page', 'https://app.example.com/#/dashboard', { isMainFrame: true })
    fireEvent.click(screen.getByRole('button', { name: 'Open in tile' }))
    expect(expanded).toBe('https://app.example.com/#/dashboard')
    cleanup()
    render(
      <WebPeek url="https://app.example.com/#/login" onClose={() => {}} onExpand={() => { expanded = 'touched' }} />
    )
    const frame2 = screen.getByTestId('web-peek-frame')
    emit(frame2, 'did-navigate-in-page', 'https://evil.example/#/x', { isMainFrame: false })
    fireEvent.click(screen.getByRole('button', { name: 'Open in tile' }))
    expect(expanded).toBe('touched')
  })

  it('traps Tab inside the card and returns focus to the tile on dismiss', () => {
    setMockBridge()
    render(<WebViewWidget />)
    fireEvent.contextMenu(screen.getByTestId('day-webview'))
    const input = screen.getByLabelText('Web address') as HTMLInputElement
    input.focus()
    firePopup('https://example.com/a')
    expect(document.activeElement?.getAttribute('role')).toBe('dialog')
    /* Shift+Tab from anywhere outside wraps to the last control. */
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close preview')
    /* Tab from the last control wraps to the first. */
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Back')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('web-peek')).toBeNull()
    expect(document.activeElement).toBe(input)
  })
})
