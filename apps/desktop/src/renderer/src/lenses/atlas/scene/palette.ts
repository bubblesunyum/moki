import { Color, SRGBColorSpace } from 'three'

/* The scene's only colour source: the overlay worker adds nothing, so the
 * stage reads the lens tokens once from computed style and derives every
 * scene colour by mixing or scaling those. Under jsdom the vars are empty
 * and every swatch falls back to a neutral float triple — never hex. */

export interface AtlasPalette {
  cyan: Color
  violet: Color
  mint: Color
  amber: Color
  ink: Color
  ground: Color
  badgeInk: Color
  /** Scenery only: gardens, water, warm sunlit glass. Never status. */
  leaf: Color
  water: Color
  sun: Color
  stone: Color
  timber: Color
}

const FALLBACK: Record<keyof AtlasPalette, [number, number, number]> = {
  cyan: [0.239, 0.91, 1.0],
  violet: [0.545, 0.424, 1.0],
  mint: [0.361, 0.949, 0.69],
  amber: [1.0, 0.769, 0.42],
  ink: [0.894, 0.914, 0.937],
  ground: [0.051, 0.067, 0.086],
  badgeInk: [0.039, 0.051, 0.102],
  leaf: [0.435, 0.604, 0.369],
  water: [0.165, 0.549, 0.604],
  sun: [1.0, 0.843, 0.631],
  stone: [0.91, 0.863, 0.776],
  timber: [0.725, 0.541, 0.353]
}

const VARS: Record<keyof AtlasPalette, string> = {
  cyan: '--moki-accent-cyan',
  violet: '--moki-accent-violet',
  mint: '--moki-accent-mint',
  amber: '--moki-accent-amber',
  ink: '--moki-color-ink',
  ground: '--moki-color-ground',
  badgeInk: '--moki-badge-ink',
  leaf: '--moki-atlas-leaf',
  water: '--moki-atlas-water',
  sun: '--moki-atlas-sun',
  stone: '--moki-atlas-stone',
  timber: '--moki-atlas-timber'
}

function parseCssColor(css: string): [number, number, number] | null {
  const value = css.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value)
  if (hex !== null) {
    let digits = hex[1]
    if (digits.length === 3) digits = digits.split('').map((c) => c + c).join('')
    const int = parseInt(digits.slice(0, 6), 16)
    if (!Number.isFinite(int)) return null
    return [((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255]
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(value)
  if (rgb !== null) {
    const parts = rgb.slice(1, 4).map(Number)
    if (parts.every((n) => Number.isFinite(n))) return [parts[0] / 255, parts[1] / 255, parts[2] / 255]
  }
  return null
}

function readVar(name: string): string | null {
  try {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return null
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return value === '' ? null : value
  } catch {
    return null
  }
}

/** Read the lens tokens once; call per stage mount, not per frame.
 * Token values are sRGB: convert into three's linear working space, or
 * the ground reads as mid-grey. */
export function readPalette(): AtlasPalette {
  const out = {} as AtlasPalette
  for (const key of Object.keys(VARS) as Array<keyof AtlasPalette>) {
    const raw = readVar(VARS[key])
    const parsed = raw === null ? null : parseCssColor(raw)
    const triple = parsed ?? FALLBACK[key]
    out[key] = new Color().setRGB(triple[0], triple[1], triple[2], SRGBColorSpace)
  }
  return out
}

/** Linear mix of two swatches — the only way new scene hues are born. */
export function mix(a: Color, b: Color, t: number): Color {
  return a.clone().lerp(b, Math.min(1, Math.max(0, t)))
}

/** Scale a swatch toward/away from black. */
export function scaled(color: Color, factor: number): Color {
  return color.clone().multiplyScalar(Math.max(0, factor))
}
