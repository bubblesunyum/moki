/* Real text widths for callout boxes: canvas measureText with the
 * actual callout fonts, so district and part names never truncate. The
 * glance line still ellipsises by design. Falls back to a generous
 * per-character estimate where canvas is unavailable (jsdom, SSR) —
 * overestimates on purpose, so the fallback never truncates either. */

export const CALLOUT_FONTS = {
  districtName: '700 15px "Plus Jakarta Sans", system-ui, sans-serif',
  partName: '700 13px "Plus Jakarta Sans", system-ui, sans-serif',
  glance: '600 11px "Plus Jakarta Sans", system-ui, sans-serif',
  decisions: '700 12px "Plus Jakarta Sans", system-ui, sans-serif',
  stateWord: '600 11px "Plus Jakarta Sans", system-ui, sans-serif'
} as const

export type CalloutFont = keyof typeof CALLOUT_FONTS

export interface TextMeasurer {
  width(text: string, font: CalloutFont): number
}

function fontSizeOf(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font)
  return match === null ? 13 : Number(match[1])
}

/* Jakarta Sans averages ~0.55em per glyph; 0.62em overestimates every
 * name in the fixtures, so the fallback errs toward roomier boxes. */
function estimateWidth(text: string, font: string): number {
  return Math.ceil(text.length * fontSizeOf(font) * 0.62)
}

let canvas: HTMLCanvasElement | null | undefined

function canvasWidth(text: string, font: string): number | null {
  try {
    if (typeof document === 'undefined') return null
    if (canvas === undefined) {
      canvas = document.createElement('canvas')
    }
    if (canvas === null) return null
    const ctx = canvas.getContext('2d')
    if (ctx === null) return null
    ctx.font = font
    return ctx.measureText(text).width
  } catch {
    return null
  }
}

export function createTextMeasurer(): TextMeasurer {
  return {
    width(text: string, font: CalloutFont): number {
      const spec = CALLOUT_FONTS[font]
      const measured = canvasWidth(text, spec)
      if (measured !== null && Number.isFinite(measured)) return Math.ceil(measured)
      return estimateWidth(text, spec)
    }
  }
}
