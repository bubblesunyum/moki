import * as THREE from 'three'
import { PLINTH_TOP, hashId, type DistrictLayout } from '../layout'
import type { AtlasPalette } from '../palette'
import { makeSceneryMaterial } from './facade'
import { dressPlanterRow } from './gardens'
import { footprintsOf, lampMaterial, mergeBoxes, outlined, pavingMaterial, scatterOnPlinth, type PropSpot } from './props'

/* Tower plaza: fine engraved rings, benches and planted planter strips at
 * tiny scale, lamps. Rings are pavement — they pass under feet like inlay. */

export function towerPlaza(
  district: THREE.Group,
  layout: DistrictLayout,
  palette: AtlasPalette,
  owned: THREE.Material[]
): PropSpot[] {
  const base = PLINTH_TOP + 0.02
  const ringMat = pavingMaterial(palette, 0.5)
  owned.push(ringMat)
  const maxR = Math.min(9.2, Math.min(layout.halfW, layout.halfD) * 0.55)
  for (const r of [maxR * 0.35, maxR * 0.67, maxR]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.09, r, 96), ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = base
    district.add(ring)
  }
  const scenery = makeSceneryMaterial(palette)
  owned.push(scenery)
  const avoid = footprintsOf(layout)
  const spots = scatterOnPlinth(layout, hashId(layout.slug) * 7.3 + 0.2, 11, avoid, 2.0)
  const benches = spots.slice(0, 8).map((s, i) => ({
    w: 1.4,
    h: 0.28,
    d: 0.4,
    x: s.x,
    y: base + 0.3,
    z: s.z,
    ry: i * 1.1
  }))
  const planters = spots.slice(8, 11).map((s) => ({ w: 1.8, h: 0.5, d: 0.5, x: s.x, y: base + 0.25, z: s.z }))
  const benchGeo = mergeBoxes([...benches, ...planters])
  district.add(new THREE.Mesh(benchGeo, scenery))
  const benchEdge = outlined(benchGeo, palette, 0.14)
  district.add(benchEdge)
  owned.push(benchEdge.material as THREE.Material)
  // The planter strips are planted: soil beds with a canopy row each.
  dressPlanterRow(
    district,
    planters.map((p) => ({ x: p.x, z: p.z, w: p.w, d: p.d })),
    base + 0.55,
    base + 1.0,
    palette,
    owned,
    hashId(layout.slug) * 3.7 + 0.9
  )
  if (spots.length > 0) {
    const lampMat = lampMaterial(palette, 1.4)
    owned.push(lampMat)
    const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 8, 6), lampMat, spots.length)
    const m = new THREE.Matrix4()
    spots.forEach((s, i) => {
      m.makeTranslation(s.x, base + 1.1, s.z)
      lamps.setMatrixAt(i, m)
    })
    district.add(lamps)
  }
  return [
    ...benches.map((b) => ({ x: b.x, z: b.z, hw: 1.0, hd: 0.7 })),
    ...planters.map((p) => ({ x: p.x, z: p.z, hw: 1.0, hd: 0.4 }))
  ]
}
