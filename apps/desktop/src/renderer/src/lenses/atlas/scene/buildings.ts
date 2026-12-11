import * as THREE from 'three'
import type { AtlasPalette } from './palette'
import { contactTextureShared } from './material'
import { PLINTH_TOP, litRatio, type PlacedBuilding } from './layout'
import type { DistrictForm } from '../atlasAreas'
import { planForm } from './architecture/forms'
import { makeInteriorMaterial, makeSolidMaterial, tickSolid } from './architecture/facade'
import { addHologram, makeBeaconDot, makeBeaconStrip } from './architecture/hologram'
import { addPlates } from './architecture/plates'
import { BEACON_LIFT, roofTop } from './architecture/roofline'
import type { PlanVolume } from './architecture/massing'

/* One part = one building: the full silhouette always exists as a massing.
 * The lower fraction is SOLID up to the status cut, closed by a floor plate
 * under construction; the rest reads as a fine hologram of the same
 * massing's edges with per-volume floor loops. Level 0 is a survey-marked
 * lot. Waiting buildings carry a small camera-facing beacon. */

export interface BuildingCtx {
  palette: AtlasPalette
  /** Glasshouse dim for unfocused districts (1 = full). */
  dimOf: (id: string) => number
  /** Shared near-black mass for district extras (owned by the stage). */
  dark: THREE.MeshStandardMaterial
}

export interface BuiltBuilding {
  group: THREE.Group
  solid: THREE.Mesh | null
  /** Every material this building owns — the stage disposes them all. */
  owned: THREE.Material[]
  /** Massing plans, so districts can dress solid terraces without rebuilds. */
  plans: PlanVolume[]
  beaconY: number
}

/** Core massing + hologram + section plate + beacon; districts add extras. */
export function buildCore(
  parent: THREE.Group,
  b: PlacedBuilding,
  ctx: BuildingCtx,
  form: DistrictForm = 'cluster',
  index = 0
): BuiltBuilding {
  const group = new THREE.Group()
  group.position.set(b.x, PLINTH_TOP, b.z)
  group.userData.buildingId = b.id
  const owned: THREE.Material[] = []
  const cutY = b.h * b.level

  const plan = planForm(form, b, index)
  const massing = plan.geo
  // fillHeight stretches every silhouette to exactly h: the one roofline.
  const topY = roofTop(form, b)

  let solid: THREE.Mesh | null = null
  if (b.level > 0.001) {
    // Full strength: blocked still reads quieter (part of the built
    // value), but the district dim is applied by city.ts, never here.
    const { material } = makeSolidMaterial(ctx.palette, b.bucket, litRatio(b.active), b.seed, plan.style, cutY)
    material.emissiveIntensity = b.blocked ? 0.55 : 1
    owned.push(material)
    solid = new THREE.Mesh(massing, material)
    solid.castShadow = true
    solid.receiveShadow = true
    solid.userData = { partId: b.id }
    tickSolid(solid, material)
    group.add(solid)
    // The section interior: dark inner faces with the cut rim.
    const cap = makeInteriorMaterial(ctx.palette, b.bucket, litRatio(b.active), b.seed, plan.style, cutY)
    owned.push(cap.material)
    group.add(new THREE.Mesh(massing, cap.material))
    // Floor under construction just under the cut.
    const plates = addPlates(group, plan.plans, ctx.palette, b.bucket, cutY, b.seed)
    owned.push(...plates.owned)
  }
  const holo = addHologram(group, massing, plan.plans, ctx.palette, b.bucket, cutY, b.w, b.d)
  owned.push(...holo.owned)

  // Soft contact darkening at the feet — tighter and darker than before.
  const contactMat = new THREE.MeshBasicMaterial({
    map: contactTextureShared(),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2
  })
  owned.push(contactMat)
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(b.w * 1.7, b.d * 1.7), contactMat)
  contact.rotation.x = -Math.PI / 2
  contact.position.y = 0.03
  contact.userData.noDim = true
  group.add(contact)

  let beaconY = topY
  if (b.bucket === 'parked') {
    // Camera-facing dot + gradient strip over the massing peak, at the
    // part's centre x/z — the same x/z the callout leader lands on.
    // Full strength; city.ts dims and pulses from the base.
    const dot = makeBeaconDot(ctx.palette.amber)
    beaconY = topY + BEACON_LIFT
    dot.position.set(0, beaconY, 0)
    group.add(dot)
    owned.push(dot.material as THREE.Material)
    const strip = makeBeaconStrip(ctx.palette.amber, b.h)
    strip.position.set(0, topY + 0.2, 0)
    group.add(strip)
    owned.push(strip.material as THREE.Material)
  }
  parent.add(group)
  return { group, solid, owned, plans: plan.plans, beaconY }
}
