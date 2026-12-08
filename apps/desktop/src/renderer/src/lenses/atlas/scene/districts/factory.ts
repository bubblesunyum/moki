import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { factoryYard } from '../architecture/props'

/* Engineering: a long hall with sawtooth roof lights facing one way, a side
 * aisle, a chimney — plus a yard behind the hall (away from the default
 * camera) with a truss gantry crane, low tanks and ground pipe racks. */

export function buildFactory(
  parent: THREE.Group,
  layout: DistrictLayout,
  ctx: BuildingCtx,
  owned: THREE.Material[]
): void {
  const district = new THREE.Group()
  district.position.set(layout.center.x, 0, layout.center.z)
  parent.add(district)

  layout.buildings.forEach((b, i) => {
    const shifted = { ...b, x: b.x - layout.center.x, z: b.z - layout.center.z }
    const built = buildCore(district, shifted, ctx, 'factory', i)
    owned.push(...built.owned)
  })

  factoryYard(district, layout, ctx.palette, owned)
}
