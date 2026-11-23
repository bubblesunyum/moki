import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  clampMenuPosition,
  CONTEXT_MENU_HEIGHT,
  CONTEXT_MENU_WIDTH,
  ContextMenu
} from './ContextMenu'

afterEach(() => {
  cleanup()
  window.localStorage.removeItem('moki.docs.lastDoc')
  window.localStorage.removeItem('moki.docs.sidebarPins')
  window.localStorage.removeItem('moki.docs.topPins')
  window.localStorage.removeItem('moki.docs.pendingOpen')
})

describe('clampMenuPosition', () => {
  it('leaves an on-screen point alone', () => {
    // jsdom's viewport is 1024x768.
    expect(clampMenuPosition(100, 100)).toEqual({ x: 100, y: 100 })
  })

  it('clamps the right and bottom edges inside the window', () => {
    expect(clampMenuPosition(1000, 700)).toEqual({
      x: 1024 - CONTEXT_MENU_WIDTH,
      y: 768 - CONTEXT_MENU_HEIGHT
    })
  })

  it('never goes negative', () => {
    expect(clampMenuPosition(-10, -5)).toEqual({ x: 0, y: 0 })
  })

  it('honours an explicit menu size', () => {
    expect(clampMenuPosition(1000, 700, 100, 100)).toEqual({ x: 924, y: 668 })
  })
})

describe('ContextMenu native props', () => {
  it('spreads extra div props onto the root without losing its own surface', () => {
    render(
      <ContextMenu
        label="Opts"
        items={[]}
        onClose={() => undefined}
        id="pin-menu"
        title="tip"
        className="extra"
      />
    )
    const menu = screen.getByRole('menu', { name: 'Opts' })
    expect(menu.getAttribute('id')).toBe('pin-menu')
    expect(menu.getAttribute('title')).toBe('tip')
    expect(menu.classList.contains('moki-context-menu')).toBe(true)
    expect(menu.classList.contains('extra')).toBe(true)
  })

  it('keeps Escape-to-close with extra props present', () => {
    const onClose = vi.fn()
    render(
      <ContextMenu
        label="Opts"
        items={[{ id: 'a', label: 'A', onSelect: () => undefined }]}
        onClose={onClose}
        id="pin-menu"
      />
    )
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Opts' }), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
