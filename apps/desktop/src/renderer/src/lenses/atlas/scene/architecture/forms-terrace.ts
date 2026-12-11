import type { PlacedBuilding } from '../layout'
import { KIND_TRIM, boxVolume, rng, type Vol } from './massing'
import { chamferVolume, crescentTrim } from './organic'
import type { FacadeStyle } from './facade'

/* Product: a stepped, rounded green hill — five short tiers stepping back
 * ~10% of the width per side every 2–3 floors, corners filleted to a
 * quarter of the short side, cantilevered garden decks jutting over the
 * setbacks, crescent rails and roof forests. Flat wall centres keep
 * windows and bridge mouths honest; everything else goes soft. */

interface Tier { fw: number; fd: number; th: number; y0: number; cx?: number }

const FILLET = 0.25

/** One filleted tier plus its trim ledge, a crescent rail riding the
 * setback ring, and — on flagged terraces — a cantilevered garden deck:
 * a planted plate wider than the tier above, overhanging its wall. */
function stackTiers(
  tiers: Tier[],
  w: number,
  h: number,
  d: number,
  yawSeed: number,
  decks: boolean
): Vol[] {
  const parts: Vol[] = []
  tiers.forEach((t, i) => {
    const cx = t.cx ?? 0
    parts.push(chamferVolume(t.fw * w, t.th * h, t.fd * d, cx, (t.y0 + t.th / 2) * h, 0, 0, 1, FILLET))
    const next = tiers[i + 1]
    if (next !== undefined) {
      const ncx = next.cx ?? 0
      // Ledge rings wider than the tier above, embedded into this tier.
      parts.push(
        chamferVolume(next.fw * w + 0.12, 0.025 * h, next.fd * d + 0.12, ncx, (t.y0 + t.th + 0.0075) * h, 0, KIND_TRIM, KIND_TRIM, FILLET)
      )
      // Crescent rail mid-ring of the setback, on this tier's roof.
      const inner = Math.min(next.fw * w, next.fd * d) / 2
      const outer = Math.min(t.fw * w, t.fd * d) / 2
      const mid = (inner + outer) / 2
      if (outer - inner >= 0.2 && mid > 0.3) {
        const yaw = yawSeed + i * 1.1
        const ccx = (cx + ncx) / 2
        parts.push(crescentTrim(ccx, (t.y0 + t.th) * h + 0.05, 0, mid - 0.06, 0.1, yaw))
      }
      // Cantilevered garden deck on alternating terraces: nearly as wide
      // as the tier below, so it juts past the wall above — still inside
      // the box, carried by the dresser's beds and trees.
      if (decks && i % 2 === 0) {
        const topY = (t.y0 + t.th) * h
        parts.push(
          chamferVolume(t.fw * w - 0.06, 0.03 * h, t.fd * d - 0.06, cx, topY + 0.015 * h, 0, KIND_TRIM, KIND_TRIM, FILLET)
        )
      }
    }
  })
  return parts
}

export function clusterParts(b: PlacedBuilding): { parts: Vol[]; style: FacadeStyle } {
  const { w, h, d } = b
  const pick = Math.floor(rng(b.seed)() * 4)
  // Five short tiers: ~10% setback per side per step, 2–3 floors each.
  const widths = [0.96, 0.76, 0.58, 0.43, 0.32]
  const heights = [0.22, 0.19, 0.17, 0.15, 0.13]
  let parts: Vol[]
  if (pick === 0) {
    // Cascading crescents: slabs sliding sunward as they rise.
    let y = 0
    const tiers: Tier[] = widths.map((fw, i) => {
      const t: Tier = { fw, fd: fw, th: heights[i], y0: y, cx: i * 0.03 * w }
      y += heights[i]
      return t
    })
    parts = stackTiers(tiers, w, h, d, b.seed * 6.28, true)
  } else if (pick === 1) {
    // Centred green hill: the symmetric stack.
    let y = 0
    const tiers: Tier[] = widths.map((fw, i) => {
      const t: Tier = { fw, fd: fw - 0.02, th: heights[i], y0: y }
      y += heights[i]
      return t
    })
    parts = stackTiers(tiers, w, h, d, 0.4, true)
    parts.push(boxVolume(0.2 * w, 0.03 * h, 0.2 * d, 0, 0.875 * h, 0, KIND_TRIM, KIND_TRIM))
  } else if (pick === 2) {
    // Twin rounded hills, the tall one stepped, joined at the hip.
    let y = 0
    const left: Tier[] = [0.6, 0.46, 0.34].map((fw, i) => {
      const t: Tier = { fw, fd: fw + 0.06, th: [0.3, 0.24, 0.2][i], y0: y, cx: -0.15 * w }
      y += [0.3, 0.24, 0.2][i]
      return t
    })
    parts = stackTiers(left, w, h, d, 2.2, true)
    let y2 = 0
    const right: Tier[] = [0.44, 0.32].map((fw, i) => {
      const t: Tier = { fw, fd: fw + 0.04, th: [0.3, 0.24][i], y0: y2, cx: 0.2 * w }
      y2 += [0.3, 0.24][i]
      return t
    })
    parts.push(...stackTiers(right, w, h, d, 4.1, false))
  } else {
    // Garden court block: three soft arms around a planted atrium void.
    parts = [
      chamferVolume(0.9 * w, 0.5 * h, 0.2 * d, 0, 0.25 * h, 0.32 * d, 0, 1, FILLET),
      chamferVolume(0.9 * w, 0.5 * h, 0.2 * d, 0, 0.25 * h, -0.32 * d, 0, 1, FILLET),
      chamferVolume(0.2 * w, 0.5 * h, 0.52 * d, -0.34 * w, 0.25 * h, 0, 0, 1, FILLET),
      chamferVolume(0.34 * w, 0.34 * h, 0.3 * d, 0.22 * w, 0.17 * h, 0.1 * d, 0, 1, FILLET),
      chamferVolume(0.3 * w, 0.14 * h, 0.26 * d, 0.22 * w, 0.41 * h, 0.1 * d, KIND_TRIM, KIND_TRIM, FILLET)
    ]
    parts.push(crescentTrim(0.22 * w, 0.48 * h + 0.06, 0.1 * d, Math.min(w, d) * 0.14, 0.1, Math.PI))
  }
  return { parts, style: 2 }
}
