import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { towerPlaza } from '../architecture/plaza'
import { Dresser } from '../architecture/gardens'
import { terracesBelow, dressSetbacks } from '../architecture/terraces'
import { addCrownSleeve, addSolarSlabs, addTurbine } from '../architecture/energy'
import { makeHoloMaterial, statusMain } from '../architecture/facade'
import { planCircleAt, rng } from '../architecture/massing'

/* Strategy: twin-mast arcologies in vertical gardens — planted setback
 * rings on the shaft, vine strips down the solid walls, a fitted turbine
 * on the highest solid terrace, and a spinning crown sleeve once the solid
 * grows past the masts. */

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
    const cutY = shifted.h * shifted.level
    if (cutY <= 0.9 || built.solid === null) return
    const dresser = new Dresser(built.group, ctx.palette, owned, shifted.seed * 5.1 + i * 0.13 + 0.21)
    // Turbine terrace: the highest solid step with room for a fitted
    // pinwheel. The canopy keeps clear of the mast; the bed roots it.
    const cands = terracesBelow(built.plans, cutY, shifted.h)
      .filter(
        (t) =>
          cutY - t.y >= 1.2 &&
          (t.round ? t.r - t.qr >= 0.5 : Math.min(t.hx - t.qx, t.hz - t.qz) >= 0.5)
      )
      .sort((a, b) => b.y - a.y)
    let turbine: { x: number; y: number; z: number; yaw: number; mastH: number; bladeR: number } | null = null
    if (cands.length > 0) {
      const t = cands[0]
      const head = cutY - t.y
      const bladeR = Math.min(0.7, Math.max(0.3, (head - 0.5) / 2.4))
      const mastH = Math.min(2.2, head - bladeR - 0.15)
      if (mastH > 0.7) {
        if (t.round) {
          const a = 0.6
          const mid = t.qr + (t.r - t.qr) / 2
          turbine = { x: t.cx + Math.cos(a) * mid, y: t.y, z: t.cz + Math.sin(a) * mid, yaw: -a, mastH, bladeR }
        } else {
          turbine = { x: t.cx, y: t.y, z: t.cz + t.qz + (t.hz - t.qz) / 2, yaw: Math.PI / 2, mastH, bladeR }
        }
        dresser.keep(turbine.x, turbine.z, bladeR + 0.3)
      }
    }
    dressSetbacks(dresser, shifted, built.plans, cutY, shifted.seed)
    // Vertical garden on the ground drum, where the round wall is widest —
    // vines hang down the ground storey only, so they never drift beside
    // a narrower drum above. Drum radius is ~0.485 of half-extent.
    const faceX = 0.485 * shifted.w - 0.02
    const faceZ = 0.485 * shifted.d - 0.06
    const lifts0 = 0.2 * shifted.h
    const vineLen = Math.min(cutY - 0.7, lifts0 * 0.85)
    if (vineLen > 1.2) {
      const top = Math.min(cutY - 0.3, lifts0 * 0.9)
      dresser.vine(-shifted.w * 0.22, top, faceZ, vineLen, 'z')
      dresser.vine(faceX, top, shifted.d * 0.05, vineLen, 'x')
      dresser.vine(shifted.w * 0.2, top, -faceZ, vineLen, 'z')
      dresser.blob(-shifted.w * 0.22, top + 0.1, faceZ, 0.5, 0.5)
    }
    // Spiral vine band: short strips climbing the drums, each rotated a
    // half-turn from the last, hugging the drum wall at its own height.
    // Below the cut only, so the hologram crown stays clean.
    {
      const rounds = built.plans.filter((p) => p.shape === 'circle')
      const phase = rng(shifted.seed * 2.3 + 0.7)() * Math.PI * 2
      for (let y = 1.4; y < cutY - 0.8; y += 1.5) {
        const drum = rounds.find((p) => p.shape === 'circle' && y >= p.y0 && y <= p.y1)
        if (drum === undefined || drum.shape !== 'circle') continue
        const { rx, rz } = planCircleAt(drum, y)
        if (rx < 0.9 || rz < 0.9) continue
        const a = phase + y * 2.1
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        const top = Math.min(y + 0.65, cutY - 0.15)
        const len = Math.min(1.3, top - 0.5)
        if (len < 0.6) continue
        const facing = Math.abs(ca) > Math.abs(sa) ? 'x' : 'z'
        dresser.vine(ca * (rx + 0.02), top, sa * (rz + 0.02), len, facing as 'x' | 'z')
        dresser.blob(ca * (rx + 0.02), top + 0.1, sa * (rz + 0.02), 0.55, 0.5)
      }
    }
    dresser.finish()
    // Lit planter lips and glowing riser seams share one sun-glass mesh.
    addSolarSlabs(built.group, dresser.suns(), ctx.palette, owned)
    if (turbine !== null) {
      addTurbine(built.group, turbine.x, turbine.y, turbine.z, 0.65, ctx.palette, owned, shifted.seed * 6.28, {
        yaw: turbine.yaw,
        mastH: turbine.mastH,
        bladeR: turbine.bladeR
      })
    }
    // Wind crown: vertical-axis sleeves spinning on both drum masts, once
    // the solid has grown past the cap slab they rise from (0.825h).
    const crownTop = 0.825 * shifted.h
    if (cutY >= crownTop + 1.25) {
      const orbitR = Math.max(0.06, 0.025 * shifted.w) + 0.1
      for (const mx of [-0.16 * shifted.w, 0.16 * shifted.w]) {
        addCrownSleeve(built.group, mx, crownTop + 0.6, 0, orbitR, 1.2, ctx.palette, owned, shifted.seed * 6.28 + mx)
      }
    } else {
      // The silhouette still says turbine: a wind-crown ring with three
      // mast strokes drawn as hologram outline above the cut, in the
      // building's own status hue.
      const ringY = Math.min(shifted.h - 0.4, cutY + 1.6)
      if (ringY > cutY + 0.4) {
        const status = statusMain(ctx.palette, shifted.bucket)
        const mat = makeHoloMaterial(status, 0.5)
        owned.push(mat)
        const ringR = 0.3 * Math.min(shifted.w, shifted.d)
        const seg = 24
        const pts: number[] = []
        for (let k = 0; k < seg; k += 1) {
          const a0 = (k / seg) * Math.PI * 2
          const a1 = ((k + 1) / seg) * Math.PI * 2
          pts.push(
            Math.cos(a0) * ringR, ringY, Math.sin(a0) * ringR,
            Math.cos(a1) * ringR, ringY, Math.sin(a1) * ringR
          )
        }
        const foot = Math.max(cutY + 0.1, ringY - 1.0)
        for (const ma of [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]) {
          pts.push(Math.cos(ma) * ringR, foot, Math.sin(ma) * ringR, Math.cos(ma) * ringR, ringY, Math.sin(ma) * ringR)
        }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
        built.group.add(new THREE.LineSegments(geo, mat))
      }
    }
  })
}
