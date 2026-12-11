import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { factoryYard } from '../architecture/yard'
import { Dresser } from '../architecture/gardens'
import { vaultCaps, vaultSlope, vaultSurfaceY } from '../architecture/forms-vault'
import { addSolarSlabs } from '../architecture/energy'

/* Engineering: a solar foundry — photovoltaic slats ride the vault humps
 * tangent to the glass, light shelves brow the loading doors, the back
 * wall and side aisle carry green walls and a green roof, vault crowns
 * and hall roof edges carry planting seated on the actual surface, and
 * the yard works turbines, a sun-glass canopy and groves beside the
 * crane. Everything planted or glazed stays below the status cut. */

export interface VaultBlob { x: number; y: number; z: number; s: number }
export interface VaultPanel { w: number; h: number; d: number; x: number; y: number; z: number; rz: number }
export interface VaultDressing { crowns: VaultBlob[]; edges: VaultBlob[]; panels: VaultPanel[] }

/** Cut-aware vault dressing, seated on the extruded glass: crown blobs
 * nestle into the surface, PV slats lie tangent down both flanks, edge
 * blobs sit on the highest glass (or flat roof past the vaults) under
 * each spot. Pure, so the seating tests can hold every number. */
export function factoryVaultLayout(w: number, h: number, d: number, cutY: number): VaultDressing {
  const crowns: VaultBlob[] = []
  const edges: VaultBlob[] = []
  const panels: VaultPanel[] = []
  const caps = vaultCaps(w, h, d)
  for (const cap of caps) {
    const bayW = cap.bayW
    for (const [fx, fz] of [[-0.18, -0.18], [0.18, 0.18]] as Array<[number, number]>) {
      const x = cap.cx + fx * bayW
      const surf = vaultSurfaceY(cap, x)
      if (surf > cutY - 0.35) continue
      crowns.push({ x, y: surf + 0.15, z: fz * d, s: 0.45 })
    }
    for (const fx of [-0.26, 0, 0.26]) {
      const x = cap.cx + fx * bayW
      const surf = vaultSurfaceY(cap, x)
      const y = surf - 0.02
      if (y > cutY - 0.05) continue
      panels.push({ w: bayW * 0.16, h: 0.05, d: d * 0.24, x, y, z: 0, rz: Math.atan(vaultSlope(cap, x)) })
    }
  }
  if (cutY >= 0.6 * h + 0.4) {
    const nEdge = Math.max(4, Math.floor(w / 1.4))
    for (let k = 0; k < nEdge; k += 1) {
      const fx = nEdge === 1 ? 0 : -w / 2 + 0.7 + (k / (nEdge - 1)) * (w - 1.4)
      for (const sz of [-1, 1]) {
        let surf = 0.6 * h
        for (const cap of caps) {
          if (Math.abs(fx - cap.cx) > cap.bayW / 2) continue
          surf = Math.max(surf, vaultSurfaceY(cap, fx))
        }
        if (surf > cutY - 0.2) continue
        edges.push({ x: fx, y: surf + 0.12, z: sz * d * 0.42, s: 0.55 + (k % 2) * 0.15 })
      }
    }
  }
  return { crowns, edges, panels }
}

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
    // Vault crown planting: a canopy pair on each covered vault, each
    // blob seated on the glass at its own spot, below the cut.
    // Hall roof edges: canopy rows nesting the vault flanks.
    {
      const { crowns, edges } = factoryVaultLayout(w, h, d, cutY)
      for (const c of crowns) dresser.blob(c.x, c.y, c.z, c.s, 0.6)
      for (const e of edges) dresser.blob(e.x, e.y, e.z, e.s, 0.6)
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
    // Photovoltaic slope skins: tangent slats stepping down both flanks
    // of every covered hump — seated on the glass, never hovering.
    {
      const { panels } = factoryVaultLayout(w, h, d, cutY)
      addSolarSlabs(built.group, panels, ctx.palette, owned)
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
