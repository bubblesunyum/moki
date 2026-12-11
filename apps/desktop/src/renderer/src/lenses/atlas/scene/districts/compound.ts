import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { DistrictLayout } from '../layout'
import { PLINTH_TOP } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { compoundWall } from '../architecture/grounds'
import { Dresser } from '../architecture/gardens'
import { dressSetbacks } from '../architecture/terraces'
import { addSolarSlabs } from '../architecture/energy'
import { footprintsOf, scatterOnPlinth, pavingMaterial } from '../architecture/props'
import { outlineDistance } from '../plinthOutline'
import { lin, makeSceneryMaterial, makeHoloMaterial, statusMain } from '../architecture/facade'

/* Legal and operations: the civic hall stands in a garden court — a still
 * reflecting pool with a planted peristyle colonnade, all clear of the
 * parts and inside the plinth wall. */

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
    // The hall's steps and the blocks' setbacks plant below the cut —
    // columns rise from the beds.
    const cutY = shifted.h * shifted.level
    if (cutY > 0.9 && built.solid !== null) {
      const dresser = new Dresser(built.group, ctx.palette, owned, shifted.seed * 5.1 + i * 0.29 + 0.71)
      dressSetbacks(dresser, shifted, built.plans, cutY, shifted.seed)
      dresser.finish()
      addSolarSlabs(built.group, dresser.suns(), ctx.palette, owned)
    }
    // Dome ribs: the smooth dome's base rim would otherwise float as a
    // lone ellipse, so four meridians tie rim to apex in hologram line —
    // whisper below the cut, full strength above, like the massing edges.
    // Dome numbers mirror compoundPlan index0 in forms.ts.
    if (i === 0) {
      const domeR = Math.min(0.18 * shifted.w, 0.19 * shifted.h, 0.22 * shifted.d)
      const yBase = 0.78 * shifted.h
      const apex = yBase + domeR
      if (cutY < apex - 0.1 && domeR > 0.5) {
        const status = statusMain(ctx.palette, shifted.bucket)
        const above: number[] = []
        const below: number[] = []
        for (let m = 0; m < 4; m += 1) {
          const a = (m / 4) * Math.PI * 2 + Math.PI / 4
          const steps = 10
          for (let k = 0; k < steps; k += 1) {
            const t0 = (k / steps) * Math.PI
            const t1 = ((k + 1) / steps) * Math.PI
            const p = (t: number): [number, number, number] => [
              Math.cos(a) * Math.cos(t) * domeR,
              yBase + Math.sin(t) * domeR,
              Math.sin(a) * Math.cos(t) * domeR
            ]
            const [ax, ay, az] = p(t0)
            const [bx, by, bz] = p(t1)
            const target = (ay + by) / 2 > cutY + 0.02 ? above : below
            target.push(ax, ay, az, bx, by, bz)
          }
        }
        const addRibs = (pts: number[], opacity: number): void => {
          if (pts.length === 0) return
          const mat = makeHoloMaterial(status, opacity)
          owned.push(mat)
          const geo = new THREE.BufferGeometry()
          geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
          built.group.add(new THREE.LineSegments(geo, mat))
        }
        addRibs(above, 0.42)
        addRibs(below, 0.12)
      }
    }
  })

  gardenCourt(district, layout, ctx, owned)
  compoundWall(district, layout, ctx.palette, owned)
}

function gardenCourt(
  district: THREE.Group,
  layout: DistrictLayout,
  ctx: BuildingCtx,
  owned: THREE.Material[]
): void {
  const { palette } = ctx
  const base = PLINTH_TOP
  const feet = footprintsOf(layout)
  const seed = 0.37
  // Room for the pool plus its beds: the centre must hold a 3.4-wide
  // court clear of every part.
  const candidates = scatterOnPlinth(layout, seed, 5, feet, 3.4, 0)
  let court: { x: number; z: number } | null = null
  for (const c of candidates) {
    const x = Math.min(layout.halfW - 3.4, Math.max(-(layout.halfW - 3.4), c.x))
    const z = Math.min(layout.halfD - 3.4, Math.max(-(layout.halfD - 3.4), c.z))
    if (outlineDistance(layout.form, layout.halfW, layout.halfD, x, z) > -1.6) continue
    if (!feet.every((f) => Math.abs(x - f.x) > f.hw + 2.4 || Math.abs(z - f.z) > f.hd + 2)) continue
    court = { x, z }
    break
  }
  if (court === null || layout.halfW < 8 || layout.halfD < 8) return
  const scenery = makeSceneryMaterial(palette, 0.12)
  owned.push(scenery)
  // Still water: dark, sun-warmed only by its rim light.
  const basin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.3, 2.4), scenery)
  basin.position.set(court.x, base + 0.15, court.z)
  basin.castShadow = true
  district.add(basin)
  const waterMat = new THREE.MeshBasicMaterial({
    color: lin(palette.water).multiplyScalar(0.5),
    transparent: true,
    opacity: 0.65,
    depthWrite: false
  })
  owned.push(waterMat)
  const water = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 2.0), waterMat)
  water.rotation.x = -Math.PI / 2
  // A hair proud of the basin rim so the sheet reads from every angle
  // without z-fighting it: the solid basin's own top face would otherwise
  // swallow the water from above.
  water.position.set(court.x, base + 0.32, court.z)
  district.add(water)
  // Court inlay: two fine rings around the pool.
  const inlay = pavingMaterial(palette, 0.35)
  owned.push(inlay)
  for (const r of [2.6, 3.3]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.06, r, 72), inlay)
    ring.rotation.x = -Math.PI / 2
    ring.position.set(court.x, base + 0.03, court.z)
    district.add(ring)
  }
  // Peristyle: a column row down each long side with an architrave beam
  // and a planted bed between neighbours. Columns that miss their
  // clearance are simply left out; beams span what stands.
  const colX = 2.7
  const colZ = [-1.7, 0, 1.7]
  const statics: THREE.BufferGeometry[] = []
  const kept: Array<{ x: number; z: number }> = []
  for (const side of [-1, 1]) {
    for (const dz of colZ) {
      const x = court.x + side * colX
      const z = court.z + dz
      if (outlineDistance(layout.form, layout.halfW, layout.halfD, x, z) > -1) continue
      if (!feet.every((f) => Math.abs(x - f.x) > f.hw + 0.5 || Math.abs(z - f.z) > f.hd + 0.5)) continue
      kept.push({ x, z })
      const col = new THREE.CylinderGeometry(0.12, 0.14, 1.7, 10).toNonIndexed()
      col.translate(x, base + 0.85, z)
      statics.push(col)
      const cap = new THREE.BoxGeometry(0.34, 0.1, 0.34).toNonIndexed()
      cap.translate(x, base + 1.75, z)
      statics.push(cap)
    }
  }
  for (const side of [-1, 1]) {
    const row = kept.filter((k) => Math.sign(k.x - court.x) === side).sort((a, b) => a.z - b.z)
    for (let k = 0; k + 1 < row.length; k += 1) {
      const z0 = row[k].z
      const z1 = row[k + 1].z
      if (z1 - z0 > 3.4) continue
      const beam = new THREE.BoxGeometry(0.2, 0.18, z1 - z0 + 0.3).toNonIndexed()
      beam.translate(row[k].x, base + 1.89, (z0 + z1) / 2)
      statics.push(beam)
      // Arch over the bay: a half-torus standing in the YZ plane, feet on
      // the column caps, so the peristyle reads as an arcade.
      const span = z1 - z0
      const arch = new THREE.TorusGeometry(span / 2, 0.09, 6, 14, Math.PI).toNonIndexed()
      arch.rotateY(Math.PI / 2)
      arch.translate(row[k].x, base + 1.75, (z0 + z1) / 2)
      statics.push(arch)
    }
  }
  if (statics.length > 0) {
    const merged = mergeGeometries(statics, false)
    for (const g of statics) g.dispose()
    if (merged !== null) {
      const mesh = new THREE.Mesh(merged, scenery)
      mesh.castShadow = true
      district.add(mesh)
    }
  }
  // Hedges and cypress between the columns that stand: varied bed
  // widths, squashed mound canopies, upright spikes — shrubs, not spheres.
  const dresser = new Dresser(district, palette, owned, 0.83)
  const crand = (n: number): number => {
    // Deterministic nibble from the court position, no extra rng import.
    const x = Math.sin(n * 127.1 + 0.83 * 311.7) * 43758.5453
    return x - Math.floor(x)
  }
  for (const side of [-1, 1]) {
    const row = kept.filter((k) => Math.sign(k.x - court.x) === side).sort((a, b) => a.z - b.z)
    for (let k = 0; k + 1 < row.length; k += 1) {
      const z0 = row[k].z
      const z1 = row[k + 1].z
      if (z1 - z0 > 3.4) continue
      const mid = (z0 + z1) / 2
      const wide = 0.4 + crand(row[k].x + mid) * 0.25
      dresser.bed(row[k].x, base + 0.12, mid, wide, z1 - z0 - 0.5, 0.24)
      dresser.blob(row[k].x, base + 0.45, mid - (z1 - z0) / 4, 0.5, 0.5, 0.55)
      dresser.blob(row[k].x, base + 0.45, mid + (z1 - z0) / 4, 0.42, 0.6, 0.55)
      if (crand(mid + row[k].x * 2) < 0.5) {
        dresser.spike(row[k].x, base + 0.2, mid, 0.16 + crand(z0) * 0.08, 0.9 + crand(z1) * 0.5)
      }
    }
  }
  dresser.finish()
}
