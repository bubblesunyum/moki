import { describe, expect, it } from 'vitest'
import {
  generatePalette,
  hslToHex,
  inkFor,
  initialSwatches,
  isHex,
  regenerate,
  seededRandom,
  SWATCH_COUNT
} from './palette'

describe('hslToHex', () => {
  it('converts the primaries and greys', () => {
    expect(hslToHex(0, 100, 50)).toBe('#ff0000')
    expect(hslToHex(120, 100, 50)).toBe('#00ff00')
    expect(hslToHex(240, 100, 50)).toBe('#0000ff')
    expect(hslToHex(0, 0, 0)).toBe('#000000')
    expect(hslToHex(0, 0, 100)).toBe('#ffffff')
  })

  it('wraps hue and clamps out-of-range values', () => {
    expect(hslToHex(360, 100, 50)).toBe('#ff0000')
    expect(hslToHex(-120, 100, 50)).toBe('#0000ff')
    expect(hslToHex(0, 150, -10)).toBe('#000000')
  })
})

describe('inkFor', () => {
  it('puts dark ink on light colours and light ink on dark ones', () => {
    expect(inkFor('#ffffff')).toBe('dark')
    expect(inkFor('#ffe14d')).toBe('dark')
    expect(inkFor('#000000')).toBe('light')
    expect(inkFor('#1a237e')).toBe('light')
  })
})

describe('generatePalette', () => {
  it('returns five valid hex colours', () => {
    const palette = generatePalette(seededRandom(1))
    expect(palette).toHaveLength(SWATCH_COUNT)
    palette.forEach((hex) => expect(isHex(hex)).toBe(true))
  })

  it('is deterministic for a seed and varies across seeds', () => {
    expect(generatePalette(seededRandom(7))).toEqual(generatePalette(seededRandom(7)))
    expect(generatePalette(seededRandom(7))).not.toEqual(generatePalette(seededRandom(8)))
  })
})

describe('regenerate', () => {
  it('keeps locked swatches and re-rolls the rest', () => {
    const start = initialSwatches(seededRandom(3))
    const locked = start.map((s, i) => (i === 1 || i === 3 ? { ...s, locked: true } : s))
    const next = regenerate(locked, seededRandom(99))
    expect(next[1]).toEqual(locked[1])
    expect(next[3]).toEqual(locked[3])
    expect(next[0].hex).not.toBe(start[0].hex)
    expect(next[0].locked).toBe(false)
  })
})
