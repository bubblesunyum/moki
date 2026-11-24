import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import {
  useOverlayNavigation,
  useScreenHistory,
  useScreenNavigation,
  type OverlayNavigation
} from './screenHistory'

interface Step {
  id: string
}

function sameStep(a: Step, b: Step): boolean {
  return a.id === b.id
}

function useMessagesHistory(apply: (entry: Step) => void) {
  return useScreenHistory<Step>('messages', apply, sameStep)
}

describe('screenHistory', () => {
  it('walks the active screen back and forward, applying each step', () => {
    const applied: Step[] = []
    const { result } = renderHook(() => ({
      lens: useMessagesHistory((entry) => applied.push(entry)),
      chrome: useScreenNavigation('messages')
    }))

    act(() => result.current.lens.seed({ id: 'a' }))
    act(() => result.current.lens.navigate({ id: 'b' }))

    expect(result.current.chrome.canGoBack).toBe(true)
    expect(result.current.chrome.canGoForward).toBe(false)

    act(() => result.current.chrome.goBack())
    expect(applied.at(-1)).toEqual({ id: 'a' })
    expect(result.current.chrome.canGoBack).toBe(false)
    expect(result.current.chrome.canGoForward).toBe(true)

    act(() => result.current.chrome.goForward())
    expect(applied.at(-1)).toEqual({ id: 'b' })
    expect(result.current.chrome.canGoForward).toBe(false)
  })

  it('keeps one stack per screen and never touches another', () => {
    const messagesApplied: Step[] = []
    const docsApplied: Step[] = []
    const { result } = renderHook(() => ({
      messages: useMessagesHistory((entry) => messagesApplied.push(entry)),
      docs: useScreenHistory<Step>('docs', (entry) => docsApplied.push(entry), sameStep),
      messagesChrome: useScreenNavigation('messages'),
      docsChrome: useScreenNavigation('docs')
    }))

    act(() => result.current.messages.seed({ id: 'm1' }))
    act(() => result.current.messages.navigate({ id: 'm2' }))
    act(() => result.current.docs.navigate({ id: 'd1' }))

    expect(result.current.messagesChrome.canGoBack).toBe(true)
    expect(result.current.docsChrome.canGoBack).toBe(false)

    act(() => result.current.messagesChrome.goBack())
    expect(messagesApplied.at(-1)).toEqual({ id: 'm1' })
    expect(docsApplied).toEqual([{ id: 'd1' }])
    expect(result.current.docsChrome.canGoForward).toBe(false)
  })

  it('seeds the base step once and never turns a refetch into a back step', () => {
    const applied: Step[] = []
    const { result } = renderHook(() => ({
      lens: useMessagesHistory((entry) => applied.push(entry)),
      chrome: useScreenNavigation('messages')
    }))

    act(() => result.current.lens.seed({ id: 'a' }))
    act(() => result.current.lens.seed({ id: 'refetched' }))

    expect(result.current.chrome.canGoBack).toBe(false)
    expect(applied).toEqual([])
  })

  it('treats the current step as a no-op and truncates forward on a new move', () => {
    const applied: Step[] = []
    const { result } = renderHook(() => ({
      lens: useMessagesHistory((entry) => applied.push(entry)),
      chrome: useScreenNavigation('messages')
    }))

    act(() => result.current.lens.seed({ id: 'a' }))
    act(() => result.current.lens.navigate({ id: 'b' }))
    act(() => result.current.lens.navigate({ id: 'b' }))
    expect(result.current.chrome.canGoBack).toBe(true)

    act(() => result.current.chrome.goBack())
    expect(result.current.chrome.canGoForward).toBe(true)

    act(() => result.current.lens.navigate({ id: 'c' }))
    expect(result.current.chrome.canGoForward).toBe(false)
    expect(applied.at(-1)).toEqual({ id: 'c' })
  })

  it('drops a replace that lands back on the previous step', () => {
    const { result } = renderHook(() => ({
      lens: useMessagesHistory(() => {}),
      chrome: useScreenNavigation('messages')
    }))

    act(() => result.current.lens.seed({ id: 'a' }))
    act(() => result.current.lens.navigate({ id: 'b' }))
    expect(result.current.chrome.canGoBack).toBe(true)

    act(() => result.current.lens.replace({ id: 'a' }))
    expect(result.current.chrome.canGoBack).toBe(false)
    expect(result.current.chrome.canGoForward).toBe(false)
  })

  it('restores the retained step on the next mount', () => {
    const firstApply = vi.fn()
    const first = renderHook(() => useMessagesHistory(firstApply))
    act(() => first.result.current.seed({ id: 'a' }))
    act(() => first.result.current.navigate({ id: 'b' }))
    first.unmount()

    const secondApply = vi.fn()
    renderHook(() => useMessagesHistory(secondApply))
    expect(secondApply).toHaveBeenCalledWith({ id: 'b' })
  })

  it('lets an open overlay own the chrome and hands it back on unmount', () => {
    const overlayBack = vi.fn()
    const overlayForward = vi.fn()
    const nav: OverlayNavigation = {
      canGoBack: true,
      canGoForward: true,
      goBack: overlayBack,
      goForward: overlayForward
    }
    const applied: Step[] = []
    const { result } = renderHook(() => {
      const [overlay, setOverlay] = useState<OverlayNavigation | null>(null)
      useOverlayNavigation(overlay)
      return {
        lens: useMessagesHistory((entry) => applied.push(entry)),
        chrome: useScreenNavigation('messages'),
        showOverlay: () => setOverlay(nav),
        hideOverlay: () => setOverlay(null)
      }
    })

    act(() => result.current.lens.seed({ id: 'a' }))
    act(() => result.current.lens.navigate({ id: 'b' }))
    act(() => result.current.showOverlay())

    expect(result.current.chrome.canGoBack).toBe(true)
    expect(result.current.chrome.canGoForward).toBe(true)
    act(() => result.current.chrome.goBack())
    act(() => result.current.chrome.goForward())
    expect(overlayBack).toHaveBeenCalledTimes(1)
    expect(overlayForward).toHaveBeenCalledTimes(1)
    expect(applied.at(-1)).toEqual({ id: 'b' })

    act(() => result.current.hideOverlay())
    act(() => result.current.chrome.goBack())
    expect(applied.at(-1)).toEqual({ id: 'a' })
  })
})
