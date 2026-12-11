import type { PlacedBuilding } from '../layout'
import {
  KIND_FACADE,
  KIND_ROOF,
  KIND_TRIM,
  boxVolume,
  cylVolume,
  domeVolume,
  rng,
  type Vol
} from './massing'
import { vaultCap, ribArch } from './organic'
import type { FacadeStyle } from './facade'

/* Vaulted and domed families: the Engineering greenhouse-foundry under
 * barrel vaults, and Community's round turf-roofed cottages. The exported
 * specs below are the single source of truth for vault profiles and house
 * ring dimensions — districts and tests derive seating from them, never
 * from re-typed fractions. */

/** One extruded vault bay: profile semi-width a = bayW/2 over (cx, yBase).
 * Surface height at x: yBase + rise*sqrt(1-((x-cx)/a)^2), constant in z. */
export interface VaultCap {
  cx: number
  bayW: number
  rise: number
  depth: number
  yBase: number
  cz: number
  tall: boolean
}

export function vaultCaps(w: number, h: number, d: number): VaultCap[] {
  const teeth = Math.max(2, Math.round(w / 3.2))
  const bayW = w / teeth
  const mid = (teeth - 1) / 2
  const out: VaultCap[] = []
  for (let i = 0; i < teeth; i += 1) {
    const tall = Math.abs(i - mid) < 0.6
    out.push({
      cx: -w / 2 + (i + 0.5) * bayW,
      bayW,
      rise: (tall ? 0.38 : 0.26) * h,
      depth: d * 0.94,
      yBase: 0.6 * h,
      cz: 0,
      tall
    })
  }
  return out
}

/** Glass height over a vault bay at (x, z) — constant along z by extrusion. */
export function vaultSurfaceY(cap: VaultCap, x: number): number {
  const a = Math.max(1e-6, cap.bayW / 2)
  const dx = (x - cap.cx) / a
  return cap.yBase + cap.rise * Math.sqrt(Math.max(0, 1 - dx * dx))
}

/** Glass slope dy/dx over a vault bay at x, for tangent PV strips. */
export function vaultSlope(cap: VaultCap, x: number): number {
  const a = Math.max(1e-6, cap.bayW / 2)
  const dx = (x - cap.cx) / a
  const f = Math.sqrt(Math.max(1e-6, 1 - dx * dx))
  return (-cap.rise * dx) / (a * f)
}

/** Turf-ring dimensions for a house part. Heights are fillHeight-scaled
 * (k = h/naturalTop); radii are not — fillHeight only stretches y. */
export interface HousesRing {
  single: boolean
  /** Scaled ring height = scaled drum-top = scaled dome base. */
  y: number
  mid: number
  outer: number
  dome: number
  ok: boolean
  k: number
}

export function housesRingSpec(b: { w: number; h: number; d: number; seed: number }): HousesRing {
  const min = Math.min(b.w, b.d)
  const single = rng(b.seed)() < 0.5
  // Mirror of housesParts drums: trim-ring outer radius and dome radius.
  const outer = single ? 0.99 * 0.46 * min : 1.0 * 0.68 * 0.44 * min
  const dome = single ? 0.88 * 0.46 * min : 0.82 * 0.68 * 0.44 * min
  const domeBase = (single ? 0.65 : 0.78) * b.h
  const k = b.h / (domeBase + dome)
  return { single, y: domeBase * k, mid: (outer + dome) / 2, outer, dome, ok: outer - dome > 0.15, k }
}

/** The foundry hall keeps its recessed camera face (trim stands proud of
 * the hall, never coplanar), doors, piers and band — but the sawtooth
 * teeth become greenhouse vaults with a tall central lantern. */
export function factoryParts(b: PlacedBuilding): { parts: Vol[]; style: FacadeStyle } {
  const { w, h, d } = b
  const FACE = d / 2
  const parts: Vol[] = [boxVolume(w, 0.6 * h, d - 0.25, 0, 0.3 * h, -0.125)]
  for (const cap of vaultCaps(w, h, d)) {
    parts.push(vaultCap(cap.cx, cap.bayW, cap.rise, cap.depth, cap.yBase, cap.cz))
    // Ribbed arch ends: a trim half-arch hugging each vault mouth, feet
    // planted on the hall roof, so the barrels read from the ends as well.
    for (const ez of [-1, 1]) {
      parts.push(ribArch(cap.cx, cap.yBase, ez * (cap.depth / 2 - 0.02), cap.bayW * 0.4, 0.09))
    }
    if (cap.tall) {
      // Lantern ridge cap on the crown, closing the silhouette near h.
      parts.push(boxVolume(cap.bayW * 0.5, 0.04 * h, d * 0.5, cap.cx, 0.98 * h, 0, KIND_TRIM, KIND_TRIM))
    }
  }
  // Lower side aisle on the yard (-z) side, with vent boxes on top.
  parts.push(boxVolume(0.96 * w, 0.28 * h, 0.2 * d, 0, 0.14 * h, -(d / 2 - 0.11 * d)))
  parts.push(boxVolume(0.1 * w, 0.06 * h, 0.08 * d, -0.25 * w, 0.31 * h, -(d / 2 - 0.11 * d), KIND_TRIM, KIND_TRIM))
  parts.push(boxVolume(0.08 * w, 0.05 * h, 0.08 * d, 0.22 * w, 0.305 * h, -(d / 2 - 0.11 * d), KIND_TRIM, KIND_TRIM))
  // Glazed loading doors on the camera (+z) face with buttress piers.
  const doors = Math.max(2, Math.min(5, Math.round(w / 5)))
  const doorW = Math.min(3.2, w / (doors + 1))
  for (let i = 0; i < doors; i += 1) {
    const dx = -w / 2 + ((i + 1) * w) / (doors + 1)
    parts.push(boxVolume(doorW, 0.3 * h, 0.3, dx, 0.15 * h, FACE - 0.15, KIND_FACADE, KIND_TRIM))
    parts.push(boxVolume(0.3, 0.42 * h, 0.4, dx + w / (doors + 1) / 2, 0.21 * h, FACE - 0.2, KIND_TRIM, KIND_TRIM))
  }
  parts.push(boxVolume(0.9 * w, 0.04 * h, 0.34, 0, 0.32 * h, FACE - 0.17, KIND_TRIM, KIND_TRIM))
  // Arched greenhouse porch on the camera face: a half-round drum with a
  // shallow dome cap, seated on the ground against the hall.
  const porchR = Math.min(0.14 * w, 0.16 * h, 1.6)
  parts.push(cylVolume(porchR, porchR * 1.05, 0.18 * h, 14, -0.3 * w, 0.09 * h, FACE - porchR * 0.8, KIND_FACADE, KIND_ROOF, 1, 0.7))
  parts.push(domeVolume(porchR, 0.18 * h, -0.3 * w, FACE - porchR, 14, KIND_ROOF))
  return { parts, style: 2 }
}

export function housesParts(b: PlacedBuilding): { parts: Vol[]; style: FacadeStyle } {
  const { w, h, d } = b
  const s = rng(b.seed)()
  const parts: Vol[] = []
  const seg = 20
  if (s < 0.5) {
    // Round cottage: one drum, turf dome, glass lean-to dome on the sun face.
    const r = Math.min(0.46 * w, 0.46 * d)
    parts.push(cylVolume(r * 0.96, r, 0.62 * h, seg, 0, 0.31 * h, 0, KIND_FACADE, KIND_FACADE, 1, 1))
    parts.push(cylVolume(r * 0.99, r * 0.99, 0.03 * h, seg, 0, 0.635 * h, 0, KIND_TRIM, KIND_TRIM, 1, 1))
    // Dome inset from the trim ring, leaving a plantable roof annulus.
    parts.push(domeVolume(r * 0.88, 0.65 * h, 0, 0, seg, KIND_ROOF))
    const g = Math.min(0.2 * w, 0.16 * h, 0.2 * d)
    parts.push(domeVolume(g, 0, 0.22 * w, d / 2 - g, 14, KIND_FACADE))
    parts.push(boxVolume(0.3 * w, 0.05 * h, 0.12 * d, -0.05 * w, 0.025 * h, d / 2 - 0.06 * d, KIND_TRIM, KIND_TRIM))
  } else {
    // Two drums stepping in, dome cap, taller glasshouse drum beside.
    const r0 = Math.min(0.44 * w, 0.44 * d)
    const r1 = r0 * 0.68
    parts.push(cylVolume(r0 * 0.97, r0, 0.5 * h, seg, -0.04 * w, 0.25 * h, 0, KIND_FACADE, KIND_FACADE, 1, 1))
    parts.push(cylVolume(r1 * 0.97, r1, 0.25 * h, seg, -0.04 * w, 0.625 * h, 0, KIND_FACADE, KIND_FACADE, 1, 1))
    parts.push(cylVolume(r1 * 1.0, r1 * 1.0, 0.03 * h, seg, -0.04 * w, 0.765 * h, 0, KIND_TRIM, KIND_TRIM, 1, 1))
    parts.push(domeVolume(r1 * 0.82, 0.78 * h, -0.04 * w, 0, seg, KIND_ROOF))
    const g = Math.min(0.16 * w, 0.2 * h, 0.16 * d)
    parts.push(cylVolume(g * 0.95, g, 0.2 * h, 14, 0.28 * w, 0.1 * h, 0.18 * d, KIND_FACADE, KIND_ROOF, 1, 1))
    parts.push(domeVolume(g * 0.95, 0.2 * h, 0.28 * w, 0.18 * d, 14, KIND_FACADE))
    parts.push(boxVolume(0.12 * w, 0.3 * h, 0.12 * d, 0.3 * w, 0.15 * h, -0.28 * d, KIND_TRIM, KIND_TRIM))
  }
  return { parts, style: 1 }
}
