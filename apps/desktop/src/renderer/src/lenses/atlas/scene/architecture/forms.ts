import type { PlacedBuilding } from '../layout'
import type { DistrictForm } from '../../atlasAreas'
import {
  KIND_FACADE,
  KIND_ROOF,
  KIND_TRIM,
  boxVolume,
  mergeMassing,
  type Vol
} from './massing'
import type { FacadeStyle } from './facade'
import { towerParts, compoundParts } from './forms-round'
import { clusterParts } from './forms-terrace'
import { factoryParts, housesParts } from './forms-vault'

/* Five arcology silhouettes, all proportional to the part's own w/h/d box
 * — never absolute sizes, so the layout worker can grow footprints freely.
 * Every volume stays inside [-w/2, w/2] x [0, h] x [-d/2, d/2]: nothing
 * solid ever floats above the cut because the crown, vault lantern, dome
 * and finial ARE the massing's top. Only true glazing is facade; drums,
 * steps, rails, vaults and domes carry roof or trim tags. Deterministic
 * from b.seed. Family builders live in forms-round/terrace/vault. */

export interface FormPlan {
  geo: import('three').BufferGeometry
  plans: import('./massing').PlanVolume[]
  style: FacadeStyle
}

/* Stacked centred slabs kept for the placement tests: every step is a
 * symmetric setback, never a sliver, with a trim ledge ringing each step.
 * Exported for the placement tests. */
export function clusterStackTiers(w: number, h: number, d: number): Vol[] {
  const widths = [0.9, 0.8, 0.7, 0.6]
  const heights = [0.3, 0.26, 0.22, 0.16]
  const out: Vol[] = []
  let y = 0
  widths.forEach((rw, i) => {
    out.push(boxVolume(rw * w, heights[i] * h, (rw - 0.02) * d, 0, (y + heights[i] / 2) * h, 0))
    y += heights[i]
    if (i < widths.length - 1) {
      const above = widths[i + 1]
      out.push(
        boxVolume(above * w + 0.12, 0.025 * h, (above - 0.02) * d + 0.12, 0, (y + 0.0075) * h, 0, KIND_TRIM, KIND_TRIM)
      )
    }
  })
  return out
}

function familyParts(form: DistrictForm, b: PlacedBuilding, index: number): { parts: Vol[]; style: FacadeStyle } {
  switch (form) {
    case 'tower':
      return towerParts(b)
    case 'factory':
      return factoryParts(b)
    case 'houses':
      return housesParts(b)
    case 'compound':
      return compoundParts(b, index)
    case 'cluster':
    default:
      return clusterParts(b)
  }
}

/* The status cut is a share of b.h, so a silhouette that stops short of b.h
 * would look more finished than its status says. Every massing is stretched
 * to exactly fill its height. */
function fillHeight(plan: FormPlan, h: number): FormPlan {
  const top = plan.geo.boundingBox?.max.y ?? h
  if (top <= 0) return plan
  const k = h / top
  plan.geo.scale(1, k, 1)
  return { ...plan, plans: plan.plans.map((p) => ({ ...p, y0: p.y0 * k, y1: p.y1 * k })) }
}

function formPlan(form: DistrictForm, b: PlacedBuilding, index: number): FormPlan {
  const { parts, style } = familyParts(form, b, index)
  const { geo, plans } = mergeMassing(parts)
  return { geo, plans, style }
}

export function planForm(form: DistrictForm, b: PlacedBuilding, index: number): FormPlan {
  return fillHeight(formPlan(form, b, index), b.h)
}

export { KIND_FACADE, KIND_ROOF, KIND_TRIM }
