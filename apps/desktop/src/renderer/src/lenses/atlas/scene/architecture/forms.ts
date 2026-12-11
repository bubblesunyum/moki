import * as THREE from 'three'
import type { PlacedBuilding } from '../layout'
import type { DistrictForm } from '../../atlasAreas'
import {
  KIND_FACADE,
  KIND_ROOF,
  KIND_TRIM,
  boxVolume,
  coneVolume,
  cylVolume,
  domeVolume,
  gableVolume,
  mergeMassing,
  rng,
  sawtoothVolume,
  tagKind,
  type Massing,
  type Vol
} from './massing'
import type { FacadeStyle } from './facade'

/* Five silhouettes, all proportional to the part's own w/h/d box — never
 * absolute sizes, so the layout worker can grow footprints freely. Every
 * volume stays inside [-w/2, w/2] x [0, h] x [-d/2, d/2]: nothing solid
 * ever floats above the cut because the crown, spire and gable ARE the
 * massing's top. Only true glazing is facade: chimneys, columns, steps,
 * spires, pergolas and canopies are trim. Deterministic from b.seed. */

export interface FormPlan extends Massing {
  style: FacadeStyle
}

function towerPlan(b: PlacedBuilding): FormPlan {
  const { w, h, d } = b
  const pick = rng(b.seed)()
  const parts: Vol[] = []
  if (pick < 0.34) {
    // Octagonal shaft in three setbacks.
    const tiers: Array<[number, number, number, number]> = [
      [1.0, 1.0, 0.45, 0],
      [0.76, 0.78, 0.22, 0.45],
      [0.58, 0.6, 0.15, 0.67]
    ]
    for (const [rw, rd, th, y0] of tiers) {
      parts.push(cylVolume(rw, rd, th * h, 8, 0, (y0 + th / 2) * h, 0, KIND_FACADE, KIND_FACADE, (w / 2) * 0.98, (d / 2) * 0.98))
    }
  } else if (pick < 0.67) {
    // Square shaft with corner fins.
    parts.push(boxVolume(w, 0.45 * h, d, 0, 0.225 * h, 0))
    parts.push(boxVolume(0.76 * w, 0.22 * h, 0.76 * d, 0, 0.56 * h, 0))
    parts.push(boxVolume(0.58 * w, 0.15 * h, 0.58 * d, 0, 0.745 * h, 0))
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as Array<[number, number]>) {
      parts.push(boxVolume(0.07 * w, 0.67 * h, 0.07 * d, sx * (w / 2 - 0.06 * w), 0.335 * h, sz * (d / 2 - 0.06 * d), KIND_TRIM, KIND_TRIM))
    }
  } else {
    // Split top: twin slabs, lantern on one, spire on the other.
    parts.push(boxVolume(w, 0.45 * h, d, 0, 0.225 * h, 0))
    parts.push(boxVolume(0.78 * w, 0.22 * h, 0.78 * d, 0, 0.56 * h, 0))
    parts.push(boxVolume(0.36 * w, 0.18 * h, 0.52 * d, -0.2 * w, 0.76 * h, 0))
    parts.push(boxVolume(0.36 * w, 0.18 * h, 0.52 * d, 0.2 * w, 0.76 * h, 0))
    parts.push(boxVolume(0.28 * w, 0.05 * h, 0.4 * d, -0.2 * w, 0.875 * h, 0, KIND_TRIM, KIND_TRIM))
  }
  // Crown lantern (facade: it glows) + cap slab + spire to exactly h.
  const crownBase = pick < 0.67 ? 0.82 : 0.85
  const crownW = pick < 0.34 ? 0.4 : 0.42
  if (pick < 0.34) {
    parts.push(cylVolume(crownW, crownW * 1.05, 0.06 * h, 8, 0, (crownBase + 0.03) * h, 0, KIND_FACADE, KIND_FACADE, (w / 2) * 0.98, (d / 2) * 0.98))
  } else {
    parts.push(boxVolume(crownW * w, 0.06 * h, crownW * d, pick < 0.67 ? 0 : -0.2 * w, (crownBase + 0.03) * h, 0))
  }
  parts.push(boxVolume(0.46 * w, 0.015 * h, 0.46 * d, 0, (crownBase + 0.0675) * h, 0, KIND_TRIM, KIND_TRIM))
  // Twin arcology masts: every Strategy tower reads as a pair, and the
  // terrace disc below them is the sky-garden plate the dresser plants.
  const discR = 0.33 * Math.min(w, d)
  parts.push(cylVolume(1, 1, 0.02 * h, 8, 0, 0.68 * h, 0, KIND_TRIM, KIND_TRIM, discR, discR))
  for (const mx of [-0.18 * w, 0.18 * w]) {
    parts.push(cylVolume(Math.max(0.05, 0.02 * w), Math.max(0.06, 0.025 * w), 0.17 * h, 8, mx, 0.885 * h, 0, KIND_TRIM, KIND_TRIM))
  }
  const spireBase = crownBase + 0.075
  const spireH = Math.max(0.02 * h, h - spireBase * h)
  parts.push(cylVolume(0.012, Math.max(0.05, 0.035 * w), spireH, 8, 0, spireBase * h + spireH / 2, 0, KIND_TRIM, KIND_TRIM))
  parts.push(coneVolume(Math.max(0.05, 0.035 * w), 0.02 * h, 0, Math.min(h - 0.02 * h, spireBase * h + spireH), 0))
  const { geo, plans } = mergeMassing(parts)
  return { geo, plans, style: 0 }
}

/* Stacked centred slabs for the studio Product tower: every step is a
 * symmetric setback of 0.05 w per side (0.35+ units on real footprints),
 * never a sliver — with a windowless trim ledge ringing each step so the
 * seam reads as a cornice and no window row is torn by a half-covered
 * step. Tiers tile continuously from the foot, so all rows share the one
 * facade grid. Exported for the placement tests. */
export function clusterStackTiers(w: number, h: number, d: number): Vol[] {
  const widths = [0.9, 0.8, 0.7, 0.6]
  const heights = [0.3, 0.26, 0.22, 0.16]
  const out: Vol[] = []
  let y = 0
  widths.forEach((rw, i) => {
    out.push(boxVolume(rw * w, heights[i] * h, (rw - 0.02) * d, 0, (y + heights[i] / 2) * h, 0))
    y += heights[i]
    // Ledge at the step: wider than the tier above, embedded a hair into
    // the tier below so no two faces sit coplanar.
    if (i < widths.length - 1) {
      const above = widths[i + 1]
      out.push(
        boxVolume(above * w + 0.12, 0.025 * h, (above - 0.02) * d + 0.12, 0, (y + 0.0075) * h, 0, KIND_TRIM, KIND_TRIM)
      )
    }
  })
  return out
}

function clusterPlan(b: PlacedBuilding): FormPlan {
  const { w, h, d } = b
  const pick = Math.floor(rng(b.seed)() * 4)
  const parts: Vol[] = []
  if (pick === 0) {
    // L-plan with the tall arm widened to carry a centred terrace: the
    // pergola (the peak) stands at the building's centre x/z.
    parts.push(boxVolume(0.72 * w, 0.5 * h, 0.92 * d, -0.12 * w, 0.25 * h, 0))
    parts.push(boxVolume(0.94 * w, 0.3 * h, 0.44 * d, 0, 0.15 * h, 0.24 * d))
    parts.push(boxVolume(0.4 * w, 0.03 * h, 0.34 * d, 0, 0.515 * h, 0, KIND_TRIM, KIND_TRIM))
  } else if (pick === 1) {
    // Stacked centred slabs with a cornice ledge at every step.
    parts.push(...clusterStackTiers(w, h, d))
  } else if (pick === 2) {
    // Slab with a seated (not floating) upper box: most of its footprint
    // bears on the slab below.
    parts.push(boxVolume(0.68 * w, 0.6 * h, 0.78 * d, -0.1 * w, 0.3 * h, 0))
    parts.push(boxVolume(0.52 * w, 0.18 * h, 0.52 * d, 0.04 * w, 0.69 * h, 0.08 * d))
    parts.push(boxVolume(0.2 * w, 0.05 * h, 0.3 * d, -0.28 * w, 0.625 * h, -0.15 * d, KIND_TRIM, KIND_TRIM))
  } else {
    // Courtyard block with a glass atrium.
    parts.push(boxVolume(0.9 * w, 0.5 * h, 0.18 * d, 0, 0.25 * h, 0.32 * d))
    parts.push(boxVolume(0.9 * w, 0.5 * h, 0.18 * d, 0, 0.25 * h, -0.32 * d))
    parts.push(boxVolume(0.18 * w, 0.5 * h, 0.5 * d, 0.36 * w, 0.25 * h, 0))
    parts.push(boxVolume(0.18 * w, 0.5 * h, 0.5 * d, -0.36 * w, 0.25 * h, 0))
    parts.push(boxVolume(0.3 * w, 0.42 * h, 0.3 * d, 0, 0.21 * h, 0))
  }
  // Rooftop plant + pergola on real surfaces only — trim, so no windows.
  // The pergola crowns the building's centre x/z, where the waiting
  // beacon and the callout leader also land — never beside the peak.
  if (pick === 0) {
    // Pergola over the terrace at the middle of the high arm.
    for (const [px, pz] of [[-0.13, -0.1], [0.13, -0.1], [-0.13, 0.1], [0.13, 0.1]] as Array<[number, number]>) {
      parts.push(boxVolume(0.025 * w, 0.09 * h, 0.025 * d, px * w, 0.575 * h, pz * d, KIND_TRIM, KIND_TRIM))
    }
    for (let s = -1; s <= 1; s += 1) {
      parts.push(boxVolume(0.34 * w, 0.012 * h, 0.03 * d, 0, 0.625 * h, s * 0.07 * d, KIND_TRIM, KIND_TRIM))
    }
    parts.push(boxVolume(0.2 * w, 0.05 * h, 0.2 * d, 0.2 * w, 0.325 * h, 0.24 * d, KIND_TRIM, KIND_TRIM))
  } else if (pick === 1) {
    parts.push(boxVolume(0.2 * w, 0.03 * h, 0.2 * d, 0, 0.955 * h, 0, KIND_TRIM, KIND_TRIM))
  } else if (pick === 2) {
    parts.push(boxVolume(0.15 * w, 0.04 * h, 0.2 * d, -0.32 * w, 0.62 * h, -0.15 * d, KIND_TRIM, KIND_TRIM))
  } else {
    for (const px of [-0.21, 0.21]) {
      parts.push(boxVolume(0.08 * w, 0.06 * h, 0.2 * d, px * w, 0.03 * h, 0, KIND_TRIM, KIND_TRIM))
    }
  }
  const { geo, plans } = mergeMassing(parts)
  return { geo, plans, style: 2 }
}

function factoryPlan(b: PlacedBuilding): FormPlan {
  const { w, h, d } = b
  // The hall's camera face is recessed so doors, piers and the band stand
  // clearly proud of it (0.25) instead of z-fighting coplanar with it.
  // Trim fronts stay exactly on the w x d boundary; backs embed in the hall.
  const FACE = d / 2
  const parts: Vol[] = [boxVolume(w, 0.6 * h, d - 0.25, 0, 0.3 * h, -0.125)]
  // Sawtooth teeth along the hall, all glazing facing -x.
  const teeth = Math.max(2, Math.round(w / 3.2))
  const bayW = w / teeth
  for (let i = 0; i < teeth; i += 1) {
    parts.push(sawtoothVolume(bayW * 0.98, 0.22 * h, d * 0.96, -w / 2 + i * bayW + bayW * 0.01, 0.6 * h, -1))
  }
  // Photovoltaic rails riding each sawtooth slope: thin roof-kind battens
  // with no plan, so they never grow plates or floor loops — the sun-glass
  // skins the energy dresser lays between them carry the glow.
  {
    const rise = 0.22 * h
    const run = bayW * 0.98
    const slope = Math.hypot(run, rise)
    const tilt = Math.atan2(rise, run)
    for (let i = 0; i < teeth; i += 1) {
      const x0 = -w / 2 + i * bayW + bayW * 0.01
      const midX = x0 + run / 2
      for (const zc of [-d * 0.24, d * 0.24]) {
        const batten = new THREE.BoxGeometry(slope + 0.02, 0.045, d * 0.38)
        batten.rotateZ(tilt)
        batten.translate(midX, 0.71 * h + 0.05, zc)
        parts.push({ geo: tagKind(batten, KIND_ROOF), plan: null })
      }
    }
  }
  // Lower side aisle on the yard (-z) side, with vent boxes on top so the
  // flat roof is not an empty slab.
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
  // Chimney and vents — trim, never windows.
  parts.push(cylVolume(Math.max(0.09, 0.03 * w), Math.max(0.12, 0.04 * w), 0.9 * h, 10, -0.38 * w, 0.5 * h, -0.3 * d, KIND_TRIM, KIND_TRIM))
  parts.push(boxVolume(0.08 * w, 0.1 * h, 0.08 * d, 0.3 * w, 0.65 * h, -0.2 * d, KIND_TRIM, KIND_TRIM))
  const { geo, plans } = mergeMassing(parts)
  return { geo, plans, style: 2 }
}

function housesPlan(b: PlacedBuilding): FormPlan {
  const { w, h, d } = b
  const parts: Vol[] = [
    boxVolume(w, 0.5 * h, d, 0, 0.25 * h, 0),
    gableVolume(w, 0.28 * h, d, 0.5 * h),
    boxVolume(0.12 * w, 0.3 * h, 0.14 * d, 0.28 * w, 0.65 * h, 0.1 * d, KIND_TRIM, KIND_TRIM),
    boxVolume(0.4 * w, 0.05 * h, 0.14 * d, 0, 0.025 * h, d / 2 - 0.07 * d, KIND_TRIM, KIND_TRIM),
    // Lean-to glasshouse on the sun face: facade glass, front flush with
    // the porch line, never past the box; clear of the entry bed.
    boxVolume(0.4 * w, 0.22 * h, 0.12 * d, 0.2 * w, 0.11 * h, d / 2 - 0.06 * d, KIND_FACADE, KIND_ROOF)
  ]
  const { geo, plans } = mergeMassing(parts)
  return { geo, plans, style: 1 }
}

function compoundPlan(b: PlacedBuilding, index: number): FormPlan {
  const { w, h, d } = b
  const parts: Vol[] = []
  if (index === 0) {
    // The civic hall itself: stone stepped base, colonnade, entablature,
    // pediment, drum and dome — trim throughout; windows only in the cella
    // behind the colonnade. Columns start on the top step.
    parts.push(boxVolume(0.96 * w, 0.04 * h, 0.9 * d, 0, 0.02 * h, 0, KIND_TRIM, KIND_TRIM))
    parts.push(boxVolume(0.9 * w, 0.04 * h, 0.84 * d, 0, 0.06 * h, 0, KIND_TRIM, KIND_TRIM))
    parts.push(boxVolume(0.84 * w, 0.04 * h, 0.78 * d, 0, 0.1 * h, 0, KIND_TRIM, KIND_TRIM))
    parts.push(boxVolume(0.6 * w, 0.38 * h, 0.5 * d, 0, 0.31 * h, -0.05 * d))
    const colR = Math.min(w, d) * 0.035
    const colH = 0.3 * h
    for (let c = 0; c < 6; c += 1) {
      parts.push(cylVolume(colR, colR * 1.12, colH, 10, (-0.33 + c * 0.132) * w, 0.12 * h + colH / 2, 0.28 * d, KIND_TRIM, KIND_TRIM))
    }
    parts.push(boxVolume(0.76 * w, 0.07 * h, 0.5 * d, 0, 0.555 * h, 0.1 * d, KIND_TRIM, KIND_TRIM))
    parts.push(gableVolume(0.7 * w, 0.09 * h, 0.46 * d, 0.59 * h, KIND_TRIM))
    const domeR = Math.min(0.18 * w, 0.19 * h, 0.22 * d)
    parts.push(cylVolume(domeR * 1.02, domeR * 1.06, 0.1 * h, 16, 0, 0.73 * h, -0.05 * d, KIND_TRIM, KIND_TRIM))
    parts.push(domeVolume(domeR, 0.78 * h, 0, -0.05 * d, 18, KIND_TRIM))
  } else if (index === 1) {
    // Control tower with a cantilevered glazed cab.
    parts.push(boxVolume(0.5 * w, 0.68 * h, 0.5 * d, 0, 0.34 * h, 0))
    parts.push(boxVolume(0.72 * w, 0.14 * h, 0.72 * d, 0, 0.75 * h, 0))
    parts.push(boxVolume(0.76 * w, 0.02 * h, 0.76 * d, 0, 0.83 * h, 0, KIND_TRIM, KIND_TRIM))
    parts.push(cylVolume(Math.max(0.04, 0.02 * w), Math.max(0.05, 0.025 * w), 0.14 * h, 8, 0, 0.91 * h, 0, KIND_TRIM, KIND_TRIM))
  } else {
    // Archive blocks: punched walls, parapet, clerestory.
    parts.push(boxVolume(0.88 * w, 0.66 * h, 0.88 * d, 0, 0.33 * h, 0))
    parts.push(boxVolume(0.6 * w, 0.1 * h, 0.6 * d, 0, 0.71 * h, 0))
    parts.push(boxVolume(0.9 * w, 0.04 * h, 0.04 * d, 0, 0.68 * h, 0.43 * d, KIND_TRIM, KIND_TRIM))
    parts.push(boxVolume(0.9 * w, 0.04 * h, 0.04 * d, 0, 0.68 * h, -0.43 * d, KIND_TRIM, KIND_TRIM))
    parts.push(boxVolume(0.04 * w, 0.04 * h, 0.88 * d, 0.43 * w, 0.68 * h, 0, KIND_TRIM, KIND_TRIM))
    parts.push(boxVolume(0.04 * w, 0.04 * h, 0.88 * d, -0.43 * w, 0.68 * h, 0, KIND_TRIM, KIND_TRIM))
  }
  const { geo, plans } = mergeMassing(parts)
  return { geo, plans, style: index === 1 ? 0 : 1 }
}

/* The status cut is a share of b.h, so a silhouette that stops short of b.h
 * would look more finished than its status says (a half-built courtyard
 * block read as done), and its anchor would float above the roof. Every
 * massing is stretched to exactly fill its height. */
function fillHeight(plan: FormPlan, h: number): FormPlan {
  const top = plan.geo.boundingBox?.max.y ?? h
  if (top <= 0) return plan
  const k = h / top
  plan.geo.scale(1, k, 1)
  return { ...plan, plans: plan.plans.map((p) => ({ ...p, y0: p.y0 * k, y1: p.y1 * k })) }
}

function formPlan(form: DistrictForm, b: PlacedBuilding, index: number): FormPlan {
  switch (form) {
    case 'tower':
      return towerPlan(b)
    case 'factory':
      return factoryPlan(b)
    case 'houses':
      return housesPlan(b)
    case 'compound':
      return compoundPlan(b, index)
    case 'cluster':
    default:
      return clusterPlan(b)
  }
}

export function planForm(form: DistrictForm, b: PlacedBuilding, index: number): FormPlan {
  return fillHeight(formPlan(form, b, index), b.h)
}
