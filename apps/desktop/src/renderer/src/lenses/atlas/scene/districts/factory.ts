import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { factoryYard } from '../architecture/yard'
import { Dresser } from '../architecture/gardens'
import { addSolarSlabs } from '../architecture/energy'

/* Engineering: a solar foundry — photovoltaic skins ride the sawtooth
 * slopes between their rails, light shelves brow the loading doors, the
 * back wall and side aisle carry green walls and a green roof, and the
 * yard works turbines and a sun-glass canopy beside the crane. Everything
 * planted or glazed stays below the status cut. */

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
    const cutY = shifted.h * shifted.level
    if (cutY <= 0.9 || built.solid === null) return
    const { w, h, d } = shifted
    const dresser = new Dresser(built.group, ctx.palette, owned, shifted.seed * 5.1 + i * 0.19 + 0.47)
    // Green back wall: vine strips down the plain -z face, tops below cut.
    const backTop = Math.min(0.55 * h, cutY - 0.15)
    if (backTop > 1.1) {
      for (const fx of [-0.3, -0.1, 0.1, 0.3]) {
        dresser.vine(fx * w, backTop, -d / 2 - 0.02, backTop - 0.3, 'z')
      }
      dresser.blob(-0.3 * w, backTop + 0.1, -d / 2 - 0.02, 0.45, 0.4)
    }
    // Green gable ends: vine pairs down both hall ends, below the cut.
    const endTop = Math.min(0.5 * h, cutY - 0.15)
    if (endTop > 1.4) {
      for (const sx of [-1, 1]) {
        for (const fz of [-0.15, 0.15]) {
          dresser.vine(sx * (w / 2 + 0.02), endTop, fz * d, endTop - 0.4, 'x')
        }
      }
    }
    // Green aisle roof: canopy dots along the low side roof, clear of the
    // vent boxes at its middle.
    if (cutY > 0.28 * h + 0.4) {
      for (const fx of [-0.42, -0.33, -0.05, 0.05, 0.33, 0.42]) {
        dresser.blob(fx * w, 0.28 * h + 0.18, -(d / 2 - 0.11 * d), 0.4, 0.55)
      }
    }
    dresser.finish()
    // Photovoltaic aisle skin: low sun-glass slabs between the vents, on
    // the solid part of the side roof.
    if (cutY > 0.28 * h + 0.15) {
      const aisle: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = []
      for (const fx of [-0.38, 0, 0.38]) {
        aisle.push({ w: Math.max(0.5, 0.12 * w), h: 0.05, d: Math.min(1.4, 0.12 * d), x: fx * w, y: 0.28 * h + 0.03, z: -(d / 2 - 0.11 * d) })
      }
      addSolarSlabs(built.group, aisle, ctx.palette, owned)
    }
    // Photovoltaic slope skins: one panel pair per tooth, riding proud of
    // the rails like panels on rails, only once the solid covers the teeth.
    if (cutY >= 0.82 * h + 0.1) {
      const teeth = Math.max(2, Math.round(w / 3.2))
      const bayW = w / teeth
      const rise = 0.22 * h
      const slope = Math.hypot(bayW, rise)
      const tilt = Math.atan2(rise, bayW)
      const nx = -rise / slope
      const ny = bayW / slope
      const slabs: Array<{ w: number; h: number; d: number; x: number; y: number; z: number; rz?: number }> = []
      for (let t = 0; t < teeth; t += 1) {
        const x0 = -w / 2 + t * bayW + bayW * 0.01
        const midX = x0 + bayW / 2
        for (const zc of [-d * 0.24, d * 0.24]) {
          slabs.push({
            w: bayW * 0.94, h: 0.04, d: d * 0.34,
            x: midX + nx * 0.1, y: 0.71 * h + ny * 0.1, z: zc, rz: tilt
          })
        }
      }
      addSolarSlabs(built.group, slabs, ctx.palette, owned)
    }
    // Light shelves over the loading doors, clear of piers and the band.
    if (cutY > 0.42 * h + 0.1) {
      const doors = Math.max(2, Math.min(5, Math.round(w / 5)))
      const doorW = Math.min(3.2, w / (doors + 1))
      const shelves: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = []
      for (let k = 0; k < doors; k += 1) {
        const dx = -w / 2 + ((k + 1) * w) / (doors + 1)
        shelves.push({ w: Math.max(0.4, doorW - 0.2), h: 0.07, d: 0.5, x: dx, y: 0.38 * h, z: d / 2 - 0.3 })
      }
      addSolarSlabs(built.group, shelves, ctx.palette, owned)
    }
  })

  factoryYard(district, layout, ctx.palette, owned)
}
