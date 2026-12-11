import type { PlacedBuilding } from '../layout'
import {
  KIND_FACADE,
  KIND_TRIM,
  coneVolume,
  cylVolume,
  domeVolume,
  rng,
  type Vol
} from './massing'
import { crescentTrim } from './organic'
import type { FacadeStyle } from './facade'

/* Round arcology stacks: the Strategy spires and the Legal rotundas. Wide
 * drums at the foot narrowing upward, deep planted setbacks between, a
 * slender wind crown closing exactly at h. High segment counts so the
 * drums read smooth, never faceted slabs. */

/** Drum lifts (foot to crown) shared by all spire variants: short steps
 * so even a half-built solid shows two or three setbacks. */
const TOWER_LIFT = [0.2, 0.15, 0.13, 0.11, 0.09, 0.07]
const TOWER_TAPER = [0.98, 0.86, 0.74, 0.62, 0.51, 0.41]

export function towerParts(b: PlacedBuilding): { parts: Vol[]; style: FacadeStyle } {
  const { w, h, d } = b
  const variant = Math.floor(rng(b.seed)() * 3)
  // Variant 1 merges the top two drums; variant 2 drops the crescents.
  const lifts = variant === 1 ? [0.2, 0.15, 0.13, 0.12, 0.15] : TOWER_LIFT
  const tapers = variant === 1 ? [0.98, 0.86, 0.74, 0.62, 0.45] : TOWER_TAPER
  const parts: Vol[] = []
  let y = 0
  const seg = 24
  const foot = Math.min(w, d) / 2
  const tops: number[] = []
  tapers.forEach((f, i) => {
    const th = lifts[i] * h
    const hx = (w / 2) * f * 0.99
    const hz = (d / 2) * f * 0.99
    parts.push(cylVolume(1, 1, th, seg, 0, y + th / 2, 0, KIND_FACADE, KIND_FACADE, hx, hz))
    y += th
    tops.push(y)
  })
  // Two cantilevered garden decks: trim plates wider than the drum above,
  // the terraces the dresser plants as deep rings.
  const discY1 = tops[1]
  const discR1 = foot * 0.88
  parts.push(cylVolume(1, 1, 0.022 * h, seg, 0, discY1, 0, KIND_TRIM, KIND_TRIM, discR1, discR1))
  const discY2 = tops[3]
  const discR2 = foot * 0.64
  parts.push(cylVolume(1, 1, 0.022 * h, seg, 0, discY2, 0, KIND_TRIM, KIND_TRIM, discR2, discR2))
  // Crescent rails riding the setback mid-rings: rooted between the drum
  // above and the drum below, never inside either wall.
  const ringAt = (topY: number, outerF: number, innerF: number, yaw: number): void => {
    const outer = Math.min(outerF * w, outerF * d) / 2
    const inner = Math.min(innerF * w, innerF * d) / 2
    if (outer - inner < 0.24) return
    parts.push(crescentTrim(0, topY + 0.06, 0, (outer + inner) / 2 - 0.06, 0.1, yaw))
  }
  if (variant === 0) {
    ringAt(tops[0], 0.98 * 0.99, 0.86 * 0.99, 0)
    ringAt(tops[2], 0.74 * 0.99, 0.62 * 0.99, 1.2)
    ringAt(tops[4], 0.51 * 0.99, 0.41 * 0.99, 2.4)
  } else if (variant === 1) {
    ringAt(tops[0], 0.98 * 0.99, 0.86 * 0.99, 0.5)
    ringAt(tops[3], 0.62 * 0.99, 0.45 * 0.99, 1.7)
  }
  // Crown lantern + cap + twin wind masts + central spire to exactly h.
  const lanternY = y
  const lanternR = Math.min(w, d) / 2 * 0.34
  parts.push(cylVolume(1, 1, 0.06 * h, 16, 0, lanternY + 0.03 * h, 0, KIND_FACADE, KIND_FACADE, lanternR, lanternR))
  parts.push(cylVolume(1, 1, 0.015 * h, 16, 0, lanternY + 0.0675 * h, 0, KIND_TRIM, KIND_TRIM, lanternR * 1.35, lanternR * 1.35))
  for (const mx of [-0.16 * w, 0.16 * w]) {
    parts.push(cylVolume(Math.max(0.05, 0.02 * w), Math.max(0.06, 0.025 * w), 0.09 * h, 10, mx, lanternY + 0.12 * h, 0, KIND_TRIM, KIND_TRIM))
  }
  const spireBase = lanternY + 0.075 * h
  const spireH = Math.max(0.02 * h, h - spireBase - 0.02 * h)
  parts.push(cylVolume(0.012, Math.max(0.05, 0.035 * w), spireH, 8, 0, spireBase + spireH / 2, 0, KIND_TRIM, KIND_TRIM))
  parts.push(coneVolume(Math.max(0.05, 0.035 * w), 0.02 * h, 0, h - 0.02 * h, 0))
  return { parts, style: 0 }
}

export function compoundParts(b: PlacedBuilding, index: number): { parts: Vol[]; style: FacadeStyle } {
  const { w, h, d } = b
  const parts: Vol[] = []
  const seg = 24
  if (index === 0) {
    // Civic rotunda: stone steps, cella, colonnade, entablature, drum,
    // clerestory glass, dome and finial. Dome numbers mirror the rib
    // overlay in districts/compound.ts (domeR, 0.78h base).
    const stepW = [0.96, 0.9, 0.84]
    const stepD = [0.9, 0.84, 0.78]
    stepW.forEach((f, i) => {
      parts.push(cylVolume(1, 1, 0.04 * h, seg, 0, (0.02 + i * 0.04) * h, 0, KIND_TRIM, KIND_TRIM, (w / 2) * f, (d / 2) * stepD[i]))
    })
    const cellR = Math.min(w, d) * 0.3
    parts.push(cylVolume(1, 1, 0.38 * h, seg, 0, 0.31 * h, 0, KIND_FACADE, KIND_FACADE, cellR, cellR))
    const colR = Math.min(w, d) * 0.035
    const colRing = Math.min(w, d) * 0.38
    for (let c = 0; c < 8; c += 1) {
      const a = (c / 8) * Math.PI * 2
      parts.push(cylVolume(colR, colR * 1.12, 0.38 * h, 10, Math.cos(a) * colRing, 0.31 * h, Math.sin(a) * colRing, KIND_TRIM, KIND_TRIM))
    }
    parts.push(cylVolume(1, 1, 0.07 * h, seg, 0, 0.535 * h, 0, KIND_TRIM, KIND_TRIM, cellR * 1.3, cellR * 1.3))
    parts.push(cylVolume(1, 1, 0.11 * h, seg, 0, 0.625 * h, 0, KIND_TRIM, KIND_TRIM, cellR * 1.1, cellR * 1.1))
    // Clerestory glass ring under the dome: light without windows elsewhere.
    parts.push(cylVolume(1, 1, 0.1 * h, seg, 0, 0.73 * h, 0, KIND_FACADE, KIND_FACADE, cellR * 1.05, cellR * 1.05))
    const domeR = Math.min(0.18 * w, 0.19 * h, 0.22 * d)
    parts.push(cylVolume(domeR * 1.04, domeR * 1.08, 0.05 * h, seg, 0, 0.755 * h, 0, KIND_TRIM, KIND_TRIM))
    parts.push(domeVolume(domeR, 0.78 * h, 0, 0, 20, KIND_TRIM))
    const apex = 0.78 * h + domeR
    const finH = Math.max(0.02 * h, h - apex)
    parts.push(cylVolume(0.012, Math.max(0.04, 0.03 * w), finH, 8, 0, apex + finH / 2 - 0.01 * h, 0, KIND_TRIM, KIND_TRIM))
    return { parts, style: 1 }
  }
  // Archive rotundas: two steps, a punched drum, parapet ring and turf dome.
  const s = rng(b.seed + index * 0.37)()
  const drumF = 0.62 + s * 0.1
  parts.push(cylVolume(1, 1, 0.04 * h, seg, 0, 0.02 * h, 0, KIND_TRIM, KIND_TRIM, (w / 2) * 0.9, (d / 2) * 0.9))
  parts.push(cylVolume(1, 1, 0.04 * h, seg, 0, 0.06 * h, 0, KIND_TRIM, KIND_TRIM, (w / 2) * 0.84, (d / 2) * 0.84))
  parts.push(cylVolume(1, 1, 0.52 * h, seg, 0, 0.34 * h, 0, KIND_FACADE, KIND_FACADE, (w / 2) * drumF, (d / 2) * drumF))
  parts.push(cylVolume(1, 1, 0.03 * h, seg, 0, 0.615 * h, 0, KIND_TRIM, KIND_TRIM, (w / 2) * (drumF + 0.04), (d / 2) * (drumF + 0.04)))
  const domeR = Math.min((w / 2) * drumF * 0.92, (d / 2) * drumF * 0.92, 0.2 * h)
  parts.push(domeVolume(domeR, 0.63 * h, 0, 0, 20, KIND_TRIM))
  const apex = 0.63 * h + domeR
  if (h - apex > 0.02 * h) {
    parts.push(coneVolume(Math.max(0.04, 0.025 * w), h - apex, 0, apex, 0))
  }
  return { parts, style: 1 }
}
