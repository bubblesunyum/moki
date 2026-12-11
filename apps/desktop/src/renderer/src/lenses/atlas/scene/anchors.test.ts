import { describe, expect, it } from 'vitest'
import { walkAnchors, type ScreenPoint } from './anchors'
import { partKey } from './contract'
import type { DistrictLayout } from './layout'

/* Behind-camera points project to a fixed off-stage mark and must never
 * stretch a silhouette: a building diving behind the lens keeps no
 * clamped label pointing top-left. */

interface Fake {
  x: number
  y: number
  front: boolean
}

function layoutOf(): DistrictLayout[] {
  return [
    {
      name: 'Test',
      slug: 'test',
      form: 'cluster',
      bucket: 'progress',
      center: { x: 0, z: 0 },
      radius: 10,
      halfW: 10,
      halfD: 10,
      buildings: [
        {
          id: 'b1',
          bucket: 'progress',
          blocked: false,
          active: null,
          x: 0,
          z: 0,
          w: 6,
          d: 6,
          h: 10,
          level: 0.5,
          seed: 0.5
        }
      ],
      maxHeight: 10,
      apex: 11.6
    }
  ]
}

function toScreen(size: { w: number; h: number }): (p: Fake) => ScreenPoint {
  return (p: Fake) => ({
    x: p.x,
    y: p.y,
    front: p.front,
    onStage: p.front && p.x >= 0 && p.x <= size.w && p.y >= 0 && p.y <= size.h
  })
}

describe('walkAnchors behind the camera', () => {
  it('skips non-front corners so the box hugs the visible foot', () => {
    const size = { w: 1000, h: 700 }
    /* Tip and roof corners behind; foot corners and base in front. */
    const project = (x: number, y: number, _z: number): Fake =>
      y < 5 ? { x: 500 + x * 4, y: 600, front: true } : { x: -100, y: -100, front: false }
    const map = walkAnchors(layoutOf(), project, toScreen(size), size)
    const part = map.get(partKey('b1'))
    expect(part?.visible).toBe(true)
    /* Roof (y≈10.8) excluded: the box spans the foot corners only,
     * never the (-100,-100) mark. */
    expect(part?.silhouette?.x0).toBe(488)
    expect(part?.silhouette?.x1).toBe(512)
    expect(part?.silhouette?.y0).toBe(600)
    expect(part?.silhouette?.y1).toBe(600)
  })

  it('hides a fully behind-camera building instead of clamping it', () => {
    const size = { w: 1000, h: 700 }
    const project = (_x: number, _y: number, _z: number): Fake => ({ x: -100, y: -100, front: false })
    const map = walkAnchors(layoutOf(), project, toScreen(size), size)
    const part = map.get(partKey('b1'))
    expect(part?.visible).toBe(false)
    expect(part?.silhouette).toBeUndefined()
  })
})
