import { describe, expect, it } from 'vitest'
import type { PlacedBuilding } from '../layout'
import { planForm } from './forms'
import { factoryVaultLayout } from '../districts/factory'
import { housesRingSpec, vaultCaps, vaultSlope, vaultSurfaceY, type VaultCap } from './forms-vault'

/* Seating contracts for the correctness round: vault dressing sits on the
 * extruded barrel glass at its own spot, and the cottage turf ring rides
 * the fillHeight-rescaled drum top. Both are pure-layout tests — no
 * renderer, no scene graph. */

/* Vault seating: every crown blob, edge blob and PV slat the foundry lays
 * must sit on the extruded barrel glass at its own (x, z) — nested, never
 * hovering — with centres below the status cut and footprints in the box. */

describe('vault seating', () => {
  it('seats crown blobs, edge blobs and PV slats on the glass below the cut', () => {
    for (const w of [9, 14, 20]) {
      for (const d of [7, 9]) {
        for (const h of [5, 8, 10, 14]) {
          for (const level of [0.5, 0.75, 1]) {
            const cutY = h * level
            const { crowns, edges, panels } = factoryVaultLayout(w, h, d, cutY)
            const caps = vaultCaps(w, h, d)
            const capAt = (x: number): VaultCap =>
              caps.reduce((a, b) => (Math.abs(x - b.cx) < Math.abs(x - a.cx) ? b : a))
            expect(caps.length).toBeGreaterThanOrEqual(2)
            for (const c of [...crowns, ...edges]) {
              const cap = capAt(c.x)
              expect(Math.abs(c.x - cap.cx), 'blob over its bay').toBeLessThanOrEqual(cap.bayW / 2 + 1e-9)
              expect(Math.abs(c.z), 'blob inside the hall').toBeLessThanOrEqual(d / 2 + 1e-9)
              const surf = vaultSurfaceY(cap, c.x)
              // Rooted: the canopy bottom sits at or in the glass.
              expect(c.y - c.s * 0.575, 'canopy rooted in glass').toBeLessThanOrEqual(surf + 0.05)
              // Below the cut: blob centres never cross into hologram.
              expect(c.y, 'canopy centre below cut').toBeLessThan(cutY)
            }
            for (const p of panels) {
              const cap = capAt(p.x)
              const surf = vaultSurfaceY(cap, p.x)
              // Nested: the slat straddles the glass, tilted to its slope.
              expect(Math.abs(p.y - surf), 'slat nested in glass').toBeLessThanOrEqual(0.04)
              expect(p.rz, 'slat tangent to glass').toBeCloseTo(Math.atan(vaultSlope(cap, p.x)), 6)
              expect(p.y, 'slat below cut').toBeLessThan(cutY)
              expect(Math.abs(p.x) + p.w / 2, 'slat inside the box').toBeLessThanOrEqual(w / 2 + 1e-9)
              expect(Math.abs(p.z) + p.d / 2, 'slat inside the box').toBeLessThanOrEqual(d / 2 + 1e-9)
            }
          }
        }
      }
    }
  })

  it('grows flank planting before crown planting as the solid rises', () => {
    // At 0.85 only the lower flanks are covered: slats but no crowns.
    // At full height the crowns join them.
    const mid = factoryVaultLayout(14, 10, 9, 10 * 0.85)
    const high = factoryVaultLayout(14, 10, 9, 10 * 1)
    expect(mid.panels.length).toBeGreaterThan(0)
    expect(mid.crowns.length).toBe(0)
    expect(high.crowns.length).toBeGreaterThan(0)
    expect(high.panels.length).toBeGreaterThan(mid.panels.length)
  })
})

/* Turf-ring seating: the cottage ring height must follow fillHeight's y
 * rescale — unscaled dome fractions float high on squat houses and sink
 * into the dome on tall ones. */

describe('turf ring seating', () => {
  it('lands the turf ring on the rescaled drum top between dome and rim', () => {
    const sizes: Array<[number, number, number]> = [[6, 6, 5], [7, 6, 8], [6, 7, 12], [8, 8, 20]]
    for (const [w, d, h] of sizes) {
      for (const seed of [0.2, 0.5, 0.8]) {
        for (let index = 0; index < 2; index += 1) {
          const b: PlacedBuilding = {
            id: `ring-${w}-${d}-${h}-${seed}-${index}`,
            bucket: 'progress', blocked: false, active: null, x: 0, z: 0, w, d, h, level: 0.5, seed
          }
          const spec = housesRingSpec(b)
          const plan = planForm('houses', b, index)
          const rounds = plan.plans.filter((p) => p.shape === 'circle')
          expect(rounds.length).toBeGreaterThan(0)
          const top = rounds.reduce((a, c) => (c.y1 > a.y1 ? c : a))
          // The ring rides the highest drum top — the rescaled massing's
          // own number, not the unscaled fraction.
          expect(Math.abs(spec.y - top.y1), `ring on drum top w${w} h${h} s${seed}`).toBeLessThanOrEqual(0.06)
          // Radially on the annulus between dome glass and drum rim.
          expect(spec.mid, 'ring outside the dome').toBeGreaterThanOrEqual(spec.dome)
          expect(spec.mid, 'ring inside the rim').toBeLessThanOrEqual(spec.outer)
          // Blob bottoms root into the drum roof.
          expect(spec.y + 0.18 - 0.42 * 0.575, 'ring rooted in roof').toBeLessThanOrEqual(top.y1 + 0.02)
          expect(spec.y, 'ring below the roofline').toBeLessThanOrEqual(b.h)
          plan.geo.dispose()
        }
      }
    }
  })
})
