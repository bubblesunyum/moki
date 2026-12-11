import * as THREE from 'three'
import type { DistrictLayout } from '../layout'
import { buildCore, type BuildingCtx } from '../buildings'
import { housesGreen } from '../architecture/grounds'
import { lampMaterial } from '../architecture/props'
import { Dresser } from '../architecture/gardens'
import { housesRingSpec } from '../architecture/forms-vault'
import { lin, makeSceneryMaterial, sceneryDark } from '../architecture/facade'

/* Community and partners: an eco-village — glass lean-tos on the sun face,
 * porch beds and eave vines on every solid cottage, green roofs on the
 * lanes' cottages, orchard rows and a glass dome on the green. The market
 * hall part carries its own pitched awning on thin posts. */

export function buildHouses(
  parent: THREE.Group,
  layout: DistrictLayout,
  ctx: BuildingCtx,
  owned: THREE.Material[]
): void {
  const district = new THREE.Group()
  district.position.set(layout.center.x, 0, layout.center.z)
  parent.add(district)

  // The market hall: the part nearest the green carries the awning.
  let marketIndex = 0
  let marketDist = Infinity
  layout.buildings.forEach((b, i) => {
    const dx = b.x - layout.center.x
    const dz = b.z - layout.center.z
    const dist = Math.hypot(dx, dz)
    if (dist < marketDist) {
      marketDist = dist
      marketIndex = i
    }
  })

  layout.buildings.forEach((b, i) => {
    const shifted = { ...b, x: b.x - layout.center.x, z: b.z - layout.center.z }
    const built = buildCore(district, shifted, ctx, 'houses', i)
    owned.push(...built.owned)
    const cutY = shifted.h * shifted.level
    // A warm stoop lamp over the porch — inside the porch volume.
    if (b.level > 0.001) {
      const mat = lampMaterial(ctx.palette, 1.2)
      owned.push(mat)
      const stoop = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), mat)
      stoop.position.set(0, 0.5, shifted.d / 2 - 0.06 * shifted.d)
      built.group.add(stoop)
    }
    if (cutY > 0.9 && built.solid !== null) {
      const dresser = new Dresser(built.group, ctx.palette, owned, shifted.seed * 5.1 + i * 0.23 + 0.61)
      const { w, h, d } = shifted
      // Porch bed with a canopy row on the porch roof, clear of the
      // glasshouse dome beside it.
      const porchTop = 0.05 * h
      if (cutY > porchTop + 0.6) {
        dresser.bed(-0.1 * w, porchTop + 0.07, d / 2 - 0.07 * d, 0.14 * w, 0.12 * d, 0.18)
        for (const fx of [-0.15, -0.08, -0.01]) {
          dresser.blob(fx * w, porchTop + 0.35, d / 2 - 0.07 * d, 0.4, 0.6)
        }
      }
      // Eave vines hanging off both drum walls, tops below the cut.
      // Ground drums are ~0.44 of the half-extent, so the strips root.
      const r0 = 0.44 * Math.min(w, d)
      const eaveTop = Math.min(0.55 * h, cutY - 0.15)
      if (eaveTop > 1.2) {
        for (const sx of [-1, 1]) {
          dresser.vine(sx * (r0 + 0.02), eaveTop, 0.1 * d, Math.min(1.8, eaveTop - 0.4), 'x')
        }
        dresser.blob(-r0 - 0.02, eaveTop + 0.1, 0.1 * d, 0.45, 0.5)
      }
      // Turf roof ring: canopy circling the dome on the drum roof, once
      // the solid covers the dome base. Heights come k-scaled from the
      // spec, so the ring lands on the rescaled drum top, never floating
      // high or sunk into the dome.
      const ring = housesRingSpec({ w, h, d, seed: shifted.seed })
      if (ring.ok && cutY >= ring.y + 0.3) {
        for (let k = 0; k < 6; k += 1) {
          const a = (k / 6) * Math.PI * 2 + 0.3
          dresser.blob(Math.cos(a) * ring.mid, ring.y + 0.18, Math.sin(a) * ring.mid, 0.42, 0.65)
        }
      }
      dresser.finish()
    }
    if (i === marketIndex && b.level > 0.001) {
      const scenery = makeSceneryMaterial(ctx.palette)
      owned.push(scenery)
      // Pitched awning on thin posts over the porch, inside the box —
      // only once the solid has grown past it, so it never floats.
      const ay = Math.min(shifted.h * 0.32, 2.2)
      if (b.h * b.level < ay + 0.5) return
      const stripeMat = new THREE.MeshBasicMaterial({
        color: sceneryDark(ctx.palette),
        side: THREE.DoubleSide
      })
      const tint = { value: lin(ctx.palette.amber).multiplyScalar(0.3).lerp(lin(ctx.palette.ink).multiplyScalar(0.13), 0.45) }
      stripeMat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, { uTint: tint })
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vStripe;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStripe = position;')
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vStripe;\nuniform vec3 uTint;')
          .replace(
            '#include <color_fragment>',
            '#include <color_fragment>\nfloat stripeBand = step(0.5, fract(vStripe.x * 0.9));\ndiffuseColor.rgb = mix(diffuseColor.rgb, uTint, stripeBand * 0.85);'
          )
      }
      stripeMat.customProgramCacheKey = () => 'atlas-stripe-v1'
      owned.push(stripeMat)
      const awning = new THREE.Group()
      const aw = shifted.w * 0.5
      const ad = shifted.d * 0.3
      for (const side of [1, -1]) {
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(aw, ad * 0.62), stripeMat)
        plane.rotation.x = -Math.PI / 2 + side * 0.42
        plane.position.set(0, ay + 0.12, shifted.d / 2 - ad / 2 + side * ad * 0.13)
        plane.castShadow = true
        awning.add(plane)
      }
      for (const px of [-aw / 2 + 0.1, aw / 2 - 0.1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, ay, 6), scenery)
        post.position.set(px, ay / 2, shifted.d / 2 - 0.06)
        awning.add(post)
      }
      built.group.add(awning)
    }
  })

  housesGreen(district, layout, ctx.palette, owned)
}
