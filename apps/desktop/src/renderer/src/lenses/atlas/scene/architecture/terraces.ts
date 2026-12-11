import type { PlacedBuilding } from '../layout'
import type { Dresser } from './gardens'
import { rng, type PlanVolume } from './massing'

/* Setback gardening: every solid terrace below the status cut gets bed
 * rims sunk into the step, canopy along them, a tree where the step is
 * wide, and vines down the wall. Bands are measured between the step edge
 * and the volume rising from it, so beds and blobs never bury themselves
 * in the wall above. A hologram floor has no garden yet. */

export interface Terrace {
  cx: number
  cz: number
  hx: number
  hz: number
  y: number
  round: boolean
  r: number
  /** Half-extent of the narrowest volume rising from this step (0 = open roof). */
  qx: number
  qz: number
  qr: number
}

/** Terraces below the cut: every plan top that a narrower plan rises from,
 * plus the roof itself when the solid reaches it. Touching tiers count:
 * stacked drums tile continuously, so a tier starting right where the
 * wider one ends still leaves a planted setback ring. */
export function terracesBelow(plans: PlanVolume[], cutY: number, h: number): Terrace[] {
  const out: Terrace[] = []
  const rects = plans.filter((p) => p.shape === 'rect' && p.hx > 0.8 && p.hz > 0.8)
  const rounds = plans.filter((p) => p.shape === 'circle' && p.rx > 0.8 && p.rz > 0.8)
  for (const p of rects) {
    if (p.shape !== 'rect' || p.y1 > cutY - 0.12 || p.y1 < 0.8) continue
    let qx = 0
    let qz = 0
    let stepped = false
    for (const q of rects) {
      if (q === p || q.shape !== 'rect' || q.y0 > p.y1 + 0.05) continue
      if (Math.abs(q.cx - p.cx) > p.hx || Math.abs(q.cz - p.cz) > p.hz) continue
      if (q.hx < p.hx - 0.2) {
        stepped = true
        qx = Math.max(qx, q.hx)
      }
      if (q.hz < p.hz - 0.2) {
        stepped = true
        qz = Math.max(qz, q.hz)
      }
    }
    const roof = topIsHighest(plans, p) && p.y1 >= cutY - Math.max(0.35, h * 0.1) - 0.12
    if (stepped || roof) out.push({ cx: p.cx, cz: p.cz, hx: p.hx, hz: p.hz, y: p.y1, round: false, r: 0, qx, qz, qr: 0 })
  }
  for (const p of rounds) {
    if (p.shape !== 'circle' || p.y1 > cutY - 0.12 || p.y1 < 0.8) continue
    let qr = 0
    let stepped = false
    for (const q of rounds) {
      if (q === p || q.shape !== 'circle' || q.y0 > p.y1 + 0.05) continue
      if (Math.hypot(q.cx - p.cx, q.cz - p.cz) > Math.max(p.rx, p.rz)) continue
      const qmin = Math.min(q.rx, q.rz)
      if (qmin < Math.min(p.rx, p.rz) - 0.2) {
        stepped = true
        qr = Math.max(qr, qmin)
      }
    }
    const roof = topIsHighest(plans, p) && p.y1 >= cutY - Math.max(0.35, h * 0.1) - 0.12
    if (stepped || roof) {
      out.push({ cx: p.cx, cz: p.cz, hx: p.rx, hz: p.rz, y: p.y1, round: true, r: Math.min(p.rx, p.rz), qx: 0, qz: 0, qr })
    }
  }
  return out
}

function topIsHighest(plans: PlanVolume[], p: PlanVolume): boolean {
  return plans.every((q) => q === p || q.y1 <= p.y1 + 0.05)
}

/** Plant every terrace: bed rims sunk into the step with a sun-lit lip,
 * canopy along them (draping over the edge), a tree where the step is
 * wide, glowing seams on the riser below, and vines trailing down every
 * wall. Puffs stay below the cut; beds and seams root into solid. */
export function dressSetbacks(
  dresser: Dresser,
  b: PlacedBuilding,
  plans: PlanVolume[],
  cutY: number,
  seed: number
): void {
  const rand = rng(seed * 3.3 + 0.11)
  // Canopy centres never cross the cut: beds and seams may touch the
  // plate, puffs stay under it.
  const puff = (x: number, y: number, z: number, s: number, top: number, flat = 1): void => {
    if (y < cutY - 0.1) dresser.blob(x, y, z, s, top, flat)
  }
  for (const t of terracesBelow(plans, cutY, b.h)) {
    if (t.round) {
      const band = t.r - t.qr
      if (band < 0.24) continue
      const mid = t.qr + band / 2
      if (band >= 0.55) {
        for (let k = 0; k < 8; k += 1) {
          const a = ((k + 0.5) / 8) * Math.PI * 2
          const chord = 2 * mid * Math.tan(Math.PI / 8) + 0.12
          // Chords run tangent to the ring, never radial.
          const yaw = Math.atan2(-Math.cos(a), -Math.sin(a))
          const bx = t.cx + Math.cos(a) * mid
          const bz = t.cz + Math.sin(a) * mid
          dresser.bed(bx, t.y + 0.09, bz, chord, 0.3, 0.24, yaw)
          dresser.sun(bx, t.y + 0.2, bz, chord * 0.9, 0.26, 0.035, yaw)
        }
      }
      const n = Math.max(4, Math.floor((mid * Math.PI * 2) / 0.85))
      for (let k = 0; k < n; k += 1) {
        const a = ((k + rand() * 0.6) / n) * Math.PI * 2
        // Big clustered crowns on wide rings, same footprint on narrow ones.
        const wide = band >= 0.9
        puff(
          t.cx + Math.cos(a) * mid,
          t.y + (band >= 0.55 ? 0.5 : 0.32) + rand() * 0.2,
          t.cz + Math.sin(a) * mid,
          wide ? 0.95 + rand() * 0.5 : band >= 0.55 ? 0.75 + rand() * 0.35 : 0.45 + rand() * 0.2,
          0.7
        )
        // Draping blobs nestled against the rim, spilling over the drop.
        if (k % 2 === 0) {
          puff(t.cx + Math.cos(a) * (t.r + 0.1), t.y + 0.15, t.cz + Math.sin(a) * (t.r + 0.1), 0.55, 0.5)
        }
      }
      // A glowing seam hugging the riser just under the terrace.
      if (t.y - 0.44 > 0.15) {
        for (let k = 0; k < 8; k += 1) {
          const a = ((k + 0.5) / 8) * Math.PI * 2
          const chord = 2 * (t.r - 0.01) * Math.tan(Math.PI / 8) + 0.1
          const yaw = Math.atan2(-Math.cos(a), -Math.sin(a))
          dresser.sun(
            t.cx + Math.cos(a) * (t.r - 0.01), t.y - 0.35, t.cz + Math.sin(a) * (t.r - 0.01),
            chord, 0.06, 0.18, yaw
          )
        }
      }
      if (((t.qr === 0 && t.r > 1.8) || band >= 1.4) && t.y < cutY - 1.0) {
        dresser.tree(t.cx + (rand() - 0.5), t.y, t.cz + (rand() - 0.5), 1.3 + rand() * 0.5)
        // A second crown on genuinely broad decks so roofs read as forest.
        if (t.qr === 0 && t.r > 2.8) {
          dresser.tree(t.cx + 1.2 - rand(), t.y, t.cz + 1.2 - rand(), 1.0 + rand() * 0.4)
        }
      }
      // Hanging curtains: paired vine strips a step apart with canopy
      // caught mid-drop, so walls read green for a floor or two.
      for (let v = 0; v < 6; v += 1) {
        const a = (v / 4) * Math.PI * 2 + rand() * 0.5
        const len = Math.min(3.0, t.y - 0.4)
        if (len < 0.6) continue
        const vx = t.cx + Math.cos(a) * (t.r + 0.03)
        const vz = t.cz + Math.sin(a) * (t.r + 0.03)
        dresser.vine(vx, t.y - 0.1, vz, len, 'x')
        const a2 = a + 0.35 / Math.max(0.5, t.r)
        const wx = t.cx + Math.cos(a2) * (t.r + 0.03)
        const wz = t.cz + Math.sin(a2) * (t.r + 0.03)
        dresser.vine(wx, t.y - 0.25, wz, Math.max(0.6, len - 0.5), 'z')
        if (t.y - 0.1 - len / 2 > 0.4) puff(vx, t.y - 0.1 - len / 2, vz, 0.55, 0.4)
      }
      continue
    }
    // Each side plants the band between the riser above and the step edge.
    const sides: Array<{ inner: number; outer: number; fixed: number; alongX: boolean }> = [
      { inner: t.qz + 0.18, outer: t.hz - 0.12, fixed: t.cz, alongX: true },
      { inner: t.qz + 0.18, outer: t.hz - 0.12, fixed: t.cz, alongX: true },
      { inner: t.qx + 0.18, outer: t.hx - 0.12, fixed: t.cx, alongX: false },
      { inner: t.qx + 0.18, outer: t.hx - 0.12, fixed: t.cx, alongX: false }
    ]
    const signs = [1, -1, 1, -1]
    sides.forEach((side, si) => {
      const band = side.outer - side.inner
      if (band < 0.28) return
      const mid = side.inner + band / 2
      const c = signs[si] * mid
      const bx = side.alongX ? t.cx : t.cx + c
      const bz = side.alongX ? t.cz + c : t.cz
      if (band >= 0.55) {
        const bedW = side.alongX ? t.hx * 2 - 0.7 : Math.min(0.34, band - 0.06)
        const bedD = side.alongX ? Math.min(0.34, band - 0.06) : t.hz * 2 - 0.7
        if (bedW > 0.3 && bedD > 0.05) {
          dresser.bed(bx, t.y + 0.09, bz, bedW, bedD)
          dresser.sun(bx, t.y + 0.2, bz, bedW * 0.9, bedD * 0.9, 0.035)
        }
      }
      const run = (side.alongX ? t.hx : t.hz) * 2 - 0.7
      const n = Math.max(2, Math.floor(run / 0.8))
      for (let k = 0; k < n; k += 1) {
        const f = n === 1 ? 0.5 : k / (n - 1)
        const span = run / 2 - 0.2
        // Big clustered crowns on wide bands, same footprint on narrow ones.
        const s = band >= 0.9 ? 0.9 + rand() * 0.5 : band >= 0.55 ? 0.7 + rand() * 0.35 : 0.45 + rand() * 0.2
        puff(
          side.alongX ? t.cx - span + f * span * 2 : bx,
          t.y + (band >= 0.55 ? 0.5 : 0.32) + rand() * 0.2,
          side.alongX ? bz : t.cz - span + f * span * 2,
          s,
          0.6 + rand() * 0.3
        )
      }
      // Drapers on both halves, nestled against the step edge.
      if (run > 1.4) {
        const edge = side.outer + 0.1
        for (const q of [-0.25, 0.25]) {
          puff(
            side.alongX ? t.cx + q * run : t.cx + signs[si] * edge,
            t.y + 0.15,
            side.alongX ? t.cz + signs[si] * edge : t.cz + q * run,
            0.55,
            0.5
          )
        }
      }
    })
    // A glowing seam on the riser under each wide-enough side.
    if (t.y - 0.44 > 0.15) {
      const seam = (x: number, z: number, w: number, d: number): void => {
        dresser.sun(x, t.y - 0.35, z, w, d, 0.18)
      }
      if (t.hz > 1.1) {
        seam(t.cx, t.cz + t.hz - 0.01, Math.max(0.4, t.hx * 2 - 0.5), 0.06)
        seam(t.cx, t.cz - t.hz + 0.01, Math.max(0.4, t.hx * 2 - 0.5), 0.06)
      }
      if (t.hx > 1.1) {
        seam(t.cx + t.hx - 0.01, t.cz, 0.06, Math.max(0.4, t.hz * 2 - 0.5))
        seam(t.cx - t.hx + 0.01, t.cz, 0.06, Math.max(0.4, t.hz * 2 - 0.5))
      }
    }
    // Trees where the step is genuinely wide: open roofs and broad decks.
    const wideX = t.hx - t.qx
    const wideZ = t.hz - t.qz
    if (((t.qx === 0 && t.qz === 0 && t.hx > 1.4 && t.hz > 1.4) || (wideX >= 1.2 && wideZ >= 1.2)) && t.y < cutY - 1.0) {
      dresser.tree(t.cx + (rand() - 0.5) * t.hx * 0.5, t.y, t.cz + (rand() - 0.5) * t.hz * 0.5, 1.3 + rand() * 0.5)
    }
    // Hanging curtains: each face gets a paired strip and a mid-drop
    // canopy blob, so walls read green for a floor or two.
    const faces: Array<{ x: number; z: number; facing: 'x' | 'z' }> = [
      { x: t.cx, z: t.cz + t.hz + 0.03, facing: 'z' },
      { x: t.cx - t.hx - 0.03, z: t.cz, facing: 'x' },
      { x: t.cx, z: t.cz - t.hz - 0.03, facing: 'z' },
      { x: t.cx + t.hx + 0.03, z: t.cz, facing: 'x' }
    ]
    for (const face of faces) {
      const len = Math.min(3.0, t.y - 0.4)
      if (len < 0.6) continue
      dresser.vine(face.x, t.y - 0.1, face.z, len, face.facing)
      const off = face.facing === 'z' ? 0.35 : 0
      const off2 = face.facing === 'x' ? 0.35 : 0
      dresser.vine(face.x + off2, t.y - 0.25, face.z + off, Math.max(0.6, len - 0.5), face.facing)
      if (t.y - 0.1 - len / 2 > 0.4) puff(face.x, t.y - 0.1 - len / 2, face.z, 0.55, 0.4)
    }
  }
}
