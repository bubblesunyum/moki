import type { AtlasBucket } from '../atlasModel'
import type { DistrictForm } from '../atlasAreas'
import type { SceneModel } from './contract'
import { denseRim, outlineDistance } from './plinthOutline'
import { footprint, slotsFor } from './slots'

/* City plan: where every district sits on the table and where every part's
 * building stands inside its district. Pure and jsdom-safe — the camera
 * rig and the WebGL builders share these numbers, so settled anchors and
 * the rendered city always agree. Positions are deterministic: buildings
 * sort in model order and jitter only by a hash of the part id, so they
 * never jump between renders. */

/** World height of every plinth's top face: buildings, props and part
 * anchors all stand on this. */
export const PLINTH_TOP = 0.8

/** Clear floor between any part and its plinth's edge: wall plus path. */
const PLINTH_CLEAR = 2.2

/** Foot of a part's anchor: the plinth top it stands on. */
export function partFoot(): number {
  return PLINTH_TOP
}

/** Top of a part's anchor: full height plus the decision beacon's air. */
export function partTop(b: Pick<PlacedBuilding, 'bucket' | 'h'>): number {
  return PLINTH_TOP + b.h + (b.bucket === 'parked' ? 2 : 0)
}

export interface PlacedBuilding {
  id: string
  bucket: AtlasBucket
  blocked: boolean
  /** Null when the source carries no edit times. */
  active: boolean | null
  x: number
  z: number
  w: number
  d: number
  h: number
  /** Solid fraction by status: the hologram always shows the full height. */
  level: number
  /** 0–1 hash of the part id: per-building variety without re-renders. */
  seed: number
}

export interface DistrictLayout {
  name: string
  slug: string
  form: DistrictForm
  bucket: AtlasBucket
  center: { x: number; z: number }
  /** Circumscribed bound: props, roads and fabric clear this. */
  radius: number
  /** Real footprint half extents + margin per axis: plinths hug these. */
  halfW: number
  halfD: number
  buildings: PlacedBuilding[]
  maxHeight: number
  /** Tops of crowns, spires and antennae — above the tallest solid. */
  apex: number
}

/** FNV-1a over the id, folded to 0–1. */
export function hashId(id: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) / 4294967295
}

/** Solid fraction by status — identical for every building with a status. */
export function buildLevel(bucket: AtlasBucket): number {
  switch (bucket) {
    case 'notStarted':
      return 0
    case 'early':
      return 0.25
    case 'progress':
    case 'parked':
      return 0.5
    case 'nearly':
      return 0.85
    case 'done':
      return 1
  }
}

/* Height belongs to the architecture, not the status: the solid /
 * hologram split says status, so every part with a form stands at full
 * height — spire and crown included. Ranges per form, seed within. */
const FORM_HEIGHT: Record<DistrictForm, [number, number]> = {
  tower: [26, 38],
  cluster: [11, 21],
  factory: [9, 12],
  houses: [5, 8],
  compound: [9, 16]
}

/* Fixed city plan: Strategy in the middle, Product feeding Engineering on
 * one side, Community at the outside edge, Legal as the gate. Plinth
 * edges keep 14+ units apart on the fixture data so roads have length.
 * Anything extra takes a ring slot — stable by slug, so districts never
 * swap places. */
const FIXED_CENTERS: Record<string, { x: number; z: number }> = {
  strategy: { x: 0, z: -6 },
  product: { x: -46, z: -32 },
  engineering: { x: -34, z: 30 },
  'community-and-partners': { x: 48, z: -4 },
  'legal-and-operations': { x: 22, z: 47 }
}

export function districtCenter(slug: string, extraIndex: number, extraTotal: number): { x: number; z: number } {
  const fixed = FIXED_CENTERS[slug]
  // A copy: separate() moves centres, and the plan itself must never drift.
  if (fixed !== undefined) return { ...fixed }
  const total = Math.max(1, extraTotal)
  const angle = ((-90 + (360 * extraIndex) / total) * Math.PI) / 180
  return { x: 52 * Math.cos(angle), z: 44 * Math.sin(angle) }
}

const FORM_MIN_RADIUS: Record<DistrictForm, number> = {
  tower: 9,
  cluster: 15,
  factory: 16,
  houses: 14,
  compound: 15
}

export function layoutDistricts(model: SceneModel): DistrictLayout[] {
  const extraSlugs = model.districts.map((d) => d.slug).filter((s) => FIXED_CENTERS[s] === undefined)
  const sized = model.districts.map((district) => {
    const center = districtCenter(district.slug, extraSlugs.indexOf(district.slug), extraSlugs.length)
    const seeds = district.buildings.map((b) => hashId(b.id))
    const slots = slotsFor(district.form, district.buildings.length, seeds)
    const [loH, hiH] = FORM_HEIGHT[district.form]
    const rel: Array<PlacedBuilding & { dx: number; dz: number }> = district.buildings.map((building, index) => {
      const seed = seeds[index]
      const { w, d } = footprint(district.form, district.buildings.length, seed, index)
      const h = loH + seed * (hiH - loH)
      const slot = slots[index]
      return {
        id: building.id,
        bucket: building.bucket,
        blocked: building.blocked,
        active: building.active,
        x: 0,
        z: 0,
        w,
        d,
        h,
        level: buildLevel(building.bucket),
        seed,
        dx: slot.x,
        dz: slot.z
      }
    })
    let extentX = 0
    let extentZ = 0
    let extent = 0
    for (const b of rel) {
      extent = Math.max(extent, Math.hypot(b.dx, b.dz) + Math.max(b.w, b.d) / 2)
      extentX = Math.max(extentX, Math.abs(b.dx) + b.w / 2)
      extentZ = Math.max(extentZ, Math.abs(b.dz) + b.d / 2)
    }
    const maxHeight = rel.reduce((max, b) => Math.max(max, b.h), 6)
    // Heights already include crowns and spires; only beacons need air.
    // Anchors live in world space, so the plinth top is part of the apex.
    const apex = PLINTH_TOP + maxHeight + (rel.some((b) => b.bucket === 'parked') ? 2 : 0)
    // Round forms keep a radial bound; rectangular ones hug each axis.
    // Either way the plinth holds the real extent plus margin (~4/axis).
    const radial = district.form === 'tower' || district.form === 'houses'
    const minR = FORM_MIN_RADIUS[district.form]
    let halfW: number
    let halfD: number
    let radius: number
    if (radial) {
      radius = Math.max(minR, extent + 3.5)
      halfW = radius
      halfD = radius
    } else {
      halfW = Math.max(minR * 0.72, extentX + 4)
      halfD = Math.max(minR * 0.72, extentZ + 4)
      // An octagon loses its corners: grow it until every part stands
      // inside, clear of the perimeter wall that runs a unit in.
      const corners = rel.flatMap((b) =>
        [-1, 1].flatMap((sx) =>
          [-1, 1].map((sz) => ({
            x: b.dx + (sx * b.w) / 2,
            z: b.dz + (sz * b.d) / 2
          }))
        )
      )
      const holds = (): boolean =>
        corners.every((c) => outlineDistance(district.form, halfW, halfD, c.x, c.z) <= -PLINTH_CLEAR)
      while (!holds()) {
        halfW += 0.25
        halfD += 0.25
      }
      radius = Math.max(minR, Math.hypot(halfW, halfD))
    }
    return { district, form: district.form, center, rel, halfW, halfD, radius, maxHeight, apex }
  })
  // Crowded live cities overlap: push outlines apart until every pair
  // clears by MIN_OUTLINE_GAP. Symmetric, worst-pair-first, fixed order —
  // deterministic, arrangement-preserving, and a no-op on roomy plans.
  separate(sized)
  return sized.map((s) => ({
    name: s.district.name,
    slug: s.district.slug,
    form: s.district.form,
    bucket: s.district.bucket,
    center: s.center,
    radius: s.radius,
    halfW: s.halfW,
    halfD: s.halfD,
    buildings: s.rel.map(({ dx, dz, ...b }) => ({ ...b, x: s.center.x + dx, z: s.center.z + dz })),
    maxHeight: s.maxHeight,
    apex: s.apex
  }))
}

/** Clear floor between neighbouring plinth outlines. */
export const MIN_OUTLINE_GAP = 9

interface SizedDistrict {
  center: { x: number; z: number }
  form: DistrictForm
  halfW: number
  halfD: number
}

/** Min over dense rim samples both ways — exact to a hundredth. */
export function outlineGap(a: SizedDistrict, b: SizedDistrict): number {
  let gap = Infinity
  for (const s of denseRim(a.form, a.halfW, a.halfD)) {
    gap = Math.min(
      gap,
      outlineDistance(b.form, b.halfW, b.halfD, a.center.x + s.x - b.center.x, a.center.z + s.z - b.center.z)
    )
  }
  for (const s of denseRim(b.form, b.halfW, b.halfD)) {
    gap = Math.min(
      gap,
      outlineDistance(a.form, a.halfW, a.halfD, b.center.x + s.x - a.center.x, b.center.z + s.z - a.center.z)
    )
  }
  return gap
}

/** Push district centres apart along their pair axis until every outline
 * pair clears. Worst pair first each pass; symmetric moves keep the plan. */
function separate(sized: SizedDistrict[]): void {
  const target = MIN_OUTLINE_GAP + 0.5
  for (let iter = 0; iter < 60; iter += 1) {
    // Model order is deterministic, so the worst pair is stable.
    let worst: { a: SizedDistrict; b: SizedDistrict; gap: number } | null = null
    for (let i = 0; i < sized.length; i += 1) {
      for (let j = i + 1; j < sized.length; j += 1) {
        const gap = outlineGap(sized[i], sized[j])
        if (worst === null || gap < worst.gap) worst = { a: sized[i], b: sized[j], gap }
      }
    }
    if (worst === null || worst.gap >= target) return
    const dx = worst.b.center.x - worst.a.center.x
    const dz = worst.b.center.z - worst.a.center.z
    const len = Math.hypot(dx, dz)
    // Coincident centres cannot happen on the fixed plan; extras take
    // distinct ring slots. Fall back to +x so this still terminates.
    const ux = len > 1e-6 ? dx / len : 1
    const uz = len > 1e-6 ? dz / len : 0
    const push = (target - worst.gap) / 2
    worst.a.center.x -= ux * push
    worst.a.center.z -= uz * push
    worst.b.center.x += ux * push
    worst.b.center.z += uz * push
  }
}

/** Share of lit windows: edited ≤7d ~65%, untouched ~18%, unknown ~35%. */
export function litRatio(active: boolean | null): number {
  if (active === true) return 0.65
  if (active === false) return 0.18
  return 0.35
}
