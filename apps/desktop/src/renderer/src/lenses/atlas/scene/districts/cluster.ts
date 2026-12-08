import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { bridgeGeometry, findBridges } from '../architecture/bridges'

/* Product: a studio campus — L-plans with terraces, stacked shifted slabs,
 * cantilevered boxes, courtyard blocks with a glass atrium. At most two
 * skybridges, only between face-adjacent neighbours, axis perpendicular to
 * both faces, at a height where both sides are solid. */

export function buildCluster(
  parent: THREE.Group,
  layout: DistrictLayout,
  ctx: BuildingCtx,
  owned: THREE.Material[]
): void {
  const district = new THREE.Group()
  district.position.set(layout.center.x, 0, layout.center.z)
  parent.add(district)

  const shifted = layout.buildings.map((b) => ({ ...b, x: b.x - layout.center.x, z: b.z - layout.center.z }))
  const cuts = shifted.map((b) => b.h * b.level)
  const built = shifted.map((b, i) => buildCore(district, b, ctx, 'cluster', i))

  const bridges = findBridges(shifted, cuts)
  bridges.forEach(({ ai, bi, y }) => {
    const solid = built[ai].solid
    if (solid === null) return
    const spec = bridgeGeometry(shifted[ai], shifted[bi], { ai, bi, y })
    const bridge = new THREE.Mesh(spec.geo, solid.material)
    bridge.position.set(spec.x - shifted[ai].x, spec.y, spec.z - shifted[ai].z)
    built[ai].group.add(bridge)
  })

  for (const b of built) owned.push(...b.owned)
}
