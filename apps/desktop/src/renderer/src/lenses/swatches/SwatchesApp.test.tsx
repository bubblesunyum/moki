import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SwatchesApp } from './SwatchesApp'

function hexes(): string[] {
  return screen
    .getAllByTestId('swatch')
    .map((el) => el.querySelector('.moki-swatch-hex')?.textContent ?? '')
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('SwatchesApp', () => {
  it('shows five swatches and re-rolls them on space', () => {
    render(<SwatchesApp />)
    const before = hexes()
    expect(before).toHaveLength(5)
    fireEvent.keyDown(window, { code: 'Space', key: ' ' })
    expect(hexes()).not.toEqual(before)
  })

  it('keeps a locked swatch through a re-roll', () => {
    render(<SwatchesApp />)
    const first = hexes()[0]
    fireEvent.click(screen.getByRole('button', { name: `Lock #${first}` }))
    fireEvent.keyDown(window, { code: 'Space', key: ' ' })
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
    expect(hexes()[0]).toBe(first)
    expect(
      screen.getByRole('button', { name: `Unlock #${first}` }).getAttribute('aria-pressed')
    ).toBe('true')
  })

  it('copies the hex and briefly confirms it', () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(<SwatchesApp />)
    const hex = `#${hexes()[2]}`
    fireEvent.click(screen.getByRole('button', { name: `Copy ${hex}` }))
    expect(writeText).toHaveBeenCalledWith(hex)
    expect(screen.getByRole('button', { name: `Copied ${hex}` })).toBeTruthy()
    act(() => vi.advanceTimersByTime(1500))
    expect(screen.getByRole('button', { name: `Copy ${hex}` })).toBeTruthy()
  })

  it('ignores space while typing in a field', () => {
    render(
      <>
        <input aria-label="field" />
        <SwatchesApp />
      </>
    )
    const before = hexes()
    fireEvent.keyDown(screen.getByLabelText('field'), { code: 'Space', key: ' ' })
    expect(hexes()).toEqual(before)
  })
})
