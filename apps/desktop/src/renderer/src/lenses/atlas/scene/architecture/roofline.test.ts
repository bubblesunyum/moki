import { describe, expect, it } from 'vitest'
import type { PlacedBuilding } from '../layout'
import type { DistrictForm } from '../../atlasAreas'
import { planForm } from './forms'
import { BEACON_LIFT, roofTop } from './roofline'

/* The roofline contract: fillHeight stretches every silhouette to exactly
 * its box height, so the pure roofTop helper and the real massing top
 * agree — the beacon, the leader tip and the overlay share one height. */

const FORMS: DistrictForm[] = ['tower', 'cluster', 'factory', 'houses', 'compound']

describe('roofline', () => {
  it('exposes the beacon lift the labels worker shares', () => {
    expect(BEACON_LIFT).toBe(0.6)
  })

  it('matches the real massing top for every form within 0.05 units', () => {
    for (const form of FORMS) {
      for (let s = 0; s < 24; s += 1) {
        const seed = (s + 0.5) / 24
        for (let index = 0; index < 3; index += 1) {
          const b: PlacedBuilding = {
            id: `roof-${form}-${s}-${index}`,
            bucket: 'progress',
            blocked: false,
            active: null,
            x: 0,
            z: 0,
            w: 4.5 + seed * 2.5,
            d: 4.5 + (1 - seed) * 2,
            h: 8 + seed * 22,
            level: 0.5,
            seed
          }
          const plan = planForm(form, b, index)
          plan.geo.computeBoundingBox()
          const top = plan.geo.boundingBox?.max.y ?? b.h
          expect(Math.abs(top - roofTop(form, b)), `${form} seed ${s} index ${index}`).toBeLessThanOrEqual(0.05)
          plan.geo.dispose()
        }
      }
    }
  })
})
