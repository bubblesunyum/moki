import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { DEFAULT_LENS_ID } from '../lenses/registry'
import { useShellState } from './useShellState'

const LENS_KEY = 'moki.shell.activeLens'

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/')
})

afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
  vi.restoreAllMocks()
})

describe('useShellState active lens', () => {
  it('starts on the default lens with empty storage', () => {
    const { result } = renderHook(() => useShellState())
    expect(result.current.activeLens).toBe(DEFAULT_LENS_ID)
  })

  it('selectLens persists, and a fresh mount restores it', () => {
    const first = renderHook(() => useShellState())
    act(() => {
      first.result.current.selectLens('docs')
    })
    expect(first.result.current.activeLens).toBe('docs')
    expect(localStorage.getItem(LENS_KEY)).toBe('docs')
    first.unmount()

    const second = renderHook(() => useShellState())
    expect(second.result.current.activeLens).toBe('docs')
  })

  it('?mokiLens= wins over the stored value', () => {
    localStorage.setItem(LENS_KEY, 'docs')
    window.history.replaceState({}, '', '/?mokiLens=day')
    const { result } = renderHook(() => useShellState())
    expect(result.current.activeLens).toBe('day')
  })

  it('an unknown ?mokiLens= warns and keeps the default', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.setItem(LENS_KEY, 'docs')
    window.history.replaceState({}, '', '/?mokiLens=nope')
    const { result } = renderHook(() => useShellState())
    expect(result.current.activeLens).toBe(DEFAULT_LENS_ID)
    expect(warn).toHaveBeenCalledOnce()
  })

  it('an unknown stored id warns and falls back to the default', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.setItem(LENS_KEY, 'nope')
    const { result } = renderHook(() => useShellState())
    expect(result.current.activeLens).toBe(DEFAULT_LENS_ID)
    expect(warn).toHaveBeenCalledOnce()
  })
})
