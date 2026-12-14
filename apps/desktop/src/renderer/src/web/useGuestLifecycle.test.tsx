import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useGuestLifecycle } from './useGuestLifecycle'

afterEach(() => {
  cleanup()
  delete (window as unknown as { moki?: unknown }).moki
})

function setGuestState(): ReturnType<typeof vi.fn> {
  const guestState = vi.fn().mockResolvedValue(undefined)
  ;(window as unknown as { moki: unknown }).moki = { guestState }
  return guestState
}

describe('useGuestLifecycle', () => {
  it('reports visible with the standard tier for a plain page', () => {
    const guestState = setGuestState()
    renderHook(() =>
      useGuestLifecycle({ getGuestId: () => 7, visible: true, url: 'https://example.com/docs', ready: true })
    )
    expect(guestState).toHaveBeenCalledTimes(1)
    expect(guestState).toHaveBeenCalledWith({ guestId: 7, visible: true, tier: 'standard' })
  })

  it('reports the live tier for notification origins', () => {
    const guestState = setGuestState()
    renderHook(() =>
      useGuestLifecycle({ getGuestId: () => 7, visible: true, url: 'https://mail.google.com/mail/u/0', ready: true })
    )
    expect(guestState).toHaveBeenCalledWith({ guestId: 7, visible: true, tier: 'live' })
  })

  it('re-reports on a visibility toggle and dedupes repeats', () => {
    const guestState = setGuestState()
    const { rerender } = renderHook(
      ({ visible }: { visible: boolean }) =>
        useGuestLifecycle({ getGuestId: () => 7, visible, url: 'https://example.com/a', ready: true }),
      { initialProps: { visible: true } }
    )
    expect(guestState).toHaveBeenCalledTimes(1)
    rerender({ visible: true })
    expect(guestState).toHaveBeenCalledTimes(1)
    rerender({ visible: false })
    expect(guestState).toHaveBeenCalledTimes(2)
    expect(guestState).toHaveBeenLastCalledWith({ guestId: 7, visible: false, tier: 'standard' })
    /* Same-tier URL moves stay silent. */
    rerender({ visible: false })
    expect(guestState).toHaveBeenCalledTimes(2)
  })

  it('re-reports when the tier changes', () => {
    const guestState = setGuestState()
    const { rerender } = renderHook(
      ({ url }: { url: string }) =>
        useGuestLifecycle({ getGuestId: () => 7, visible: true, url, ready: true }),
      { initialProps: { url: 'https://example.com/a' } }
    )
    expect(guestState).toHaveBeenCalledWith({ guestId: 7, visible: true, tier: 'standard' })
    rerender({ url: 'https://app.slack.com/client' })
    expect(guestState).toHaveBeenCalledTimes(2)
    expect(guestState).toHaveBeenLastCalledWith({ guestId: 7, visible: true, tier: 'live' })
  })

  it('re-reports after a guest re-attach under a new id', () => {
    const guestState = setGuestState()
    const { rerender } = renderHook(
      ({ id }: { id: number }) =>
        useGuestLifecycle({ getGuestId: () => id, visible: true, url: 'https://example.com/a', ready: true }),
      { initialProps: { id: 7 } }
    )
    expect(guestState).toHaveBeenCalledWith({ guestId: 7, visible: true, tier: 'standard' })
    rerender({ id: 8 })
    expect(guestState).toHaveBeenCalledTimes(2)
    expect(guestState).toHaveBeenLastCalledWith({ guestId: 8, visible: true, tier: 'standard' })
  })

  it('makes no call before an id exists or before ready', () => {
    const guestState = setGuestState()
    const { rerender } = renderHook(
      ({ ready }: { ready: boolean }) =>
        useGuestLifecycle({ getGuestId: () => undefined, visible: true, url: 'https://example.com/a', ready }),
      { initialProps: { ready: true } }
    )
    expect(guestState).not.toHaveBeenCalled()
    /* Still id-less and not ready — nothing to report. */
    rerender({ ready: false })
    expect(guestState).not.toHaveBeenCalled()
  })

  it('reports once the id appears after ready', () => {
    const guestState = setGuestState()
    let id: number | undefined
    const { rerender } = renderHook(
      () => useGuestLifecycle({ getGuestId: () => id, visible: true, url: 'https://example.com/a', ready: true })
    )
    expect(guestState).not.toHaveBeenCalled()
    id = 9
    rerender()
    expect(guestState).toHaveBeenCalledWith({ guestId: 9, visible: true, tier: 'standard' })
  })

  it('never throws without a bridge or without guestState', () => {
    /* No bridge at all. */
    expect(() =>
      renderHook(() =>
        useGuestLifecycle({ getGuestId: () => 7, visible: true, url: 'https://example.com/a', ready: true })
      )
    ).not.toThrow()
    cleanup()
    /* Older preload: bridge without the method. */
    ;(window as unknown as { moki: unknown }).moki = { openExternal: vi.fn() }
    expect(() =>
      renderHook(() =>
        useGuestLifecycle({ getGuestId: () => 7, visible: false, url: 'https://example.com/a', ready: true })
      )
    ).not.toThrow()
    cleanup()
    /* Rejected reports stay silent. */
    const failing = vi.fn().mockRejectedValue(new Error('gone'))
    ;(window as unknown as { moki: unknown }).moki = { guestState: failing }
    let hook: ReturnType<typeof renderHook> | null = null
    expect(() => {
      act(() => {
        hook = renderHook(() =>
          useGuestLifecycle({ getGuestId: () => 7, visible: true, url: 'https://example.com/a', ready: true })
        )
      })
    }).not.toThrow()
    expect(failing).toHaveBeenCalledTimes(1)
    expect(hook).not.toBeNull()
  })
})
