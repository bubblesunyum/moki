import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { compoundWall } from '../architecture/grounds'

/* Legal and operations: the FIRST part is the civic hall itself — steps,
 * colonnade, pediment, drum and dome all obeying the cut. Then a control
 * tower with a glazed cab and archive blocks. A low wall with a gate
 * follows the plinth outline. */

export function buildCompound(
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
    const built = buildCore(district, shifted, ctx, 'compound', i)
    owned.push(...built.owned)
  })

  compoundWall(district, layout, ctx.palette, owned)
}
