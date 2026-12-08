import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { towerPlaza } from '../architecture/props'

/* Strategy: slender stepped towers with octagonal, finned and split-top
 * neighbours, crown lanterns and spires as part of the massing — plus a
 * plaza of fine paving rings, benches, planters and lamps. The tallest
 * things on the map. */

export function buildTower(
  parent: THREE.Group,
  layout: DistrictLayout,
  ctx: BuildingCtx,
  owned: THREE.Material[]
): void {
  const district = new THREE.Group()
  district.position.set(layout.center.x, 0, layout.center.z)
  parent.add(district)

  towerPlaza(district, layout, ctx.palette, owned)

  layout.buildings.forEach((b, i) => {
    const shifted = { ...b, x: b.x - layout.center.x, z: b.z - layout.center.z }
    const built = buildCore(district, shifted, ctx, 'tower', i)
    owned.push(...built.owned)
  })
}
