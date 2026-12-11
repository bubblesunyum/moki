import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { bridgeGeometry, findBridges } from '../architecture/bridges'
import { Dresser } from '../architecture/gardens'
import { dressSetbacks } from '../architecture/terraces'
import { addSolarSlabs, sunShading } from '../architecture/energy'

/* Product: terraced studio blocks in roof gardens — every solid setback is
 * planted, sun faces carry timber fins and light shelves, and the
 * skybridges between neighbours are planted walks, not bare glass. */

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
  const dressers = new Map<number, Dresser>()
  const dresserOf = (ai: number): Dresser => {
    let dresser = dressers.get(ai)
    if (dresser === undefined) {
      dresser = new Dresser(built[ai].group, ctx.palette, owned, shifted[ai].seed * 5.1 + ai * 0.17 + 0.33)
      dressers.set(ai, dresser)
    }
    return dresser
  }

  const bridges = findBridges(shifted, cuts)
  const skipFace = new Map<number, number[]>()
  const skipPush = (ai: number, x: number): void => {
    const list = skipFace.get(ai) ?? []
    list.push(x)
    skipFace.set(ai, list)
  }
  bridges.forEach(({ ai, bi }) => {
    const a = shifted[ai]
    // A bridge running along z mouths on ±z faces: keep the fins clear.
    if (Math.abs(shifted[bi].z - a.z) >= Math.min(a.d, shifted[bi].d) / 2) {
      skipPush(ai, (shifted[ai].x + shifted[bi].x) / 2 - shifted[ai].x)
      skipPush(bi, (shifted[ai].x + shifted[bi].x) / 2 - shifted[bi].x)
    }
  })
  bridges.forEach(({ ai, bi, y }) => {
    const solid = built[ai].solid
    if (solid === null) return
    const spec = bridgeGeometry(shifted[ai], shifted[bi], { ai, bi, y })
    const bridge = new THREE.Mesh(spec.geo, solid.material)
    bridge.position.set(spec.x - shifted[ai].x, spec.y, spec.z - shifted[ai].z)
    built[ai].group.add(bridge)
    // A planted garden deck: soil rails along both edges with a double
    // canopy row, all below the cut the bridge already checked. Rails sit
    // on the deck with their ends rooted in both walls.
    const dresser = dresserOf(ai)
    const a = shifted[ai]
    const alongX = Math.abs(shifted[bi].z - a.z) < Math.min(a.d, shifted[bi].d) / 2
    const bx = spec.x - a.x
    const bz = spec.z - a.z
    const gap = Math.abs(alongX ? shifted[bi].x - a.x : shifted[bi].z - a.z)
    const span = alongX ? (a.w + shifted[bi].w) / 2 : (a.d + shifted[bi].d) / 2
    const run = Math.max(1, gap - span + 0.4)
    for (const side of [-1, 1]) {
      const px = alongX ? bx : bx + side * 0.48
      const pz = alongX ? bz + side * 0.48 : bz
      dresser.bed(px, spec.y + 0.32, pz, alongX ? run : 0.22, alongX ? 0.22 : run, 0.2)
      dresser.sun(px, spec.y + 0.44, pz, alongX ? run * 0.92 : 0.2, alongX ? 0.2 : run * 0.92, 0.035)
      const n = Math.max(2, Math.floor(run / 0.8))
      for (let k = 0; k < n; k += 1) {
        const f = n === 1 ? 0 : (k / (n - 1) - 0.5) * (run - 0.4)
        dresser.blob(alongX ? bx + f : px, spec.y + 0.52, alongX ? pz : bz + f, 0.42, 0.6)
        dresser.blob(alongX ? bx + f * 0.5 : px, spec.y + 0.3, alongX ? pz : bz + f * 0.5, 0.3, 0.5)
      }
    }
  })

  shifted.forEach((b, i) => {
    const cutY = cuts[i]
    if (cutY > 0.9 && built[i].solid !== null) {
      const dresser = dresserOf(i)
      dressSetbacks(dresser, b, built[i].plans, cutY, b.seed)
      dresser.finish()
      dressers.delete(i)
      addSolarSlabs(built[i].group, dresser.suns(), ctx.palette, owned)
      sunShading(built[i].group, built[i].plans, cutY, b.d / 2, ctx.palette, owned, skipFace.get(i) ?? [])
    }
  })
  // Bridges to level-0 neighbours never dressed: finish strays (none — a
  // bridge needs both sides solid, and dresserOf only runs for them).
  for (const dresser of dressers.values()) dresser.finish()

  for (const b of built) owned.push(...b.owned)
}
