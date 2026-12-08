import { describe, expect, it } from 'vitest'
import { KIND_FACADE, KIND_TRIM, cylVolume, planRectAt } from './massing'

describe('massing', () => {
  it('gives every glazed octagon face one flat normal, so its window grid never tears', () => {
    const { geo } = cylVolume(1, 1, 4, 8, 0, 2, 0, KIND_FACADE, KIND_FACADE, 3, 3)
    const normal = geo.getAttribute('normal')
    for (let i = 0; i < 8 * 6; i += 3) {
      for (const k of [1, 2]) {
        expect(normal.getX(i + k)).toBeCloseTo(normal.getX(i), 5)
        expect(normal.getZ(i + k)).toBeCloseTo(normal.getZ(i), 5)
      }
    }
  })

  it('keeps round columns smooth', () => {
    const { geo } = cylVolume(1, 1, 4, 10, 0, 2, 0, KIND_TRIM, KIND_TRIM)
    const normal = geo.getAttribute('normal')
    const xs = [0, 1, 2].map((i) => normal.getX(i).toFixed(3))
    expect(new Set(xs).size).toBeGreaterThan(1)
  })

  it('brings a long hall floor to within a hair of its end wall', () => {
    const at = planRectAt({ shape: 'rect', cx: 0, cz: 0, hx: 14, hz: 5, y0: 0, y1: 4 }, 2)
    expect(14 - at.hx).toBeCloseTo(0.06)
    expect(5 - at.hz).toBeCloseTo(0.06)
  })
})
