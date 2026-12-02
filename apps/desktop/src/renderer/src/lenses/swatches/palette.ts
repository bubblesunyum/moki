/* Palette generation for the Swatches app: pure, seedable, no DOM.
 * A palette is built around one base hue and a harmony (analogous,
 * complementary, triadic, split, mono), then spread across lightness so
 * the row reads as a set rather than five random colours. Locked
 * swatches keep their colour; only the unlocked ones are re-rolled. */

export interface Swatch {
  hex: string
  locked: boolean
}

export type Random = () => number

export const SWATCH_COUNT = 5

type Harmony = 'analogous' | 'complementary' | 'triadic' | 'split' | 'mono'
const HARMONIES: Harmony[] = ['analogous', 'complementary', 'triadic', 'split', 'mono']

/* Hue offsets (degrees) each harmony cycles through, one per slot. */
const HARMONY_OFFSETS: Record<Harmony, number[]> = {
  analogous: [-40, -20, 0, 20, 40],
  complementary: [0, 0, 180, 180, 15],
  triadic: [0, 120, 240, 0, 120],
  split: [0, 150, 210, 0, 30],
  mono: [0, 0, 0, 0, 0]
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}

function between(random: Random, lo: number, hi: number): number {
  return lo + random() * (hi - lo)
}

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360
  const sat = clamp(s, 0, 100) / 100
  const lig = clamp(l, 0, 100) / 100
  const a = sat * Math.min(lig, 1 - lig)
  const channel = (n: number): string => {
    const k = (n + hue / 30) % 12
    const c = lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}

export function isHex(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value)
}

/* WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const lin = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

/* Which ink reads on top of a swatch: dark on light colours, light on dark.
 * The crossover (0.179) is where black and white have equal contrast. */
export function inkFor(hex: string): 'dark' | 'light' {
  return luminance(hex) > 0.179 ? 'dark' : 'light'
}

/* Five harmonious colours, ordered dark to light. */
export function generatePalette(random: Random = Math.random): string[] {
  const base = between(random, 0, 360)
  const harmony = HARMONIES[Math.floor(random() * HARMONIES.length)]
  const offsets = HARMONY_OFFSETS[harmony]
  const saturation = between(random, 45, 85)
  const lightLo = between(random, 14, 28)
  const lightHi = between(random, 78, 92)

  return offsets.map((offset, i) => {
    const t = i / (SWATCH_COUNT - 1)
    const lightness = lightLo + t * (lightHi - lightLo) + between(random, -4, 4)
    const sat = saturation + between(random, -12, 12) - (harmony === 'mono' ? t * 20 : 0)
    return hslToHex(base + offset + between(random, -6, 6), sat, lightness)
  })
}

/* Re-roll every unlocked swatch; locked ones stay put. */
export function regenerate(swatches: Swatch[], random: Random = Math.random): Swatch[] {
  const fresh = generatePalette(random)
  return swatches.map((swatch, i) => (swatch.locked ? swatch : { hex: fresh[i], locked: false }))
}

export function initialSwatches(random: Random = Math.random): Swatch[] {
  return generatePalette(random).map((hex) => ({ hex, locked: false }))
}

/* Deterministic generator for tests and screenshots (mulberry32). */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
