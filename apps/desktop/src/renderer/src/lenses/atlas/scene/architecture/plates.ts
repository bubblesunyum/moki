import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { AtlasPalette } from '../palette'
import { mix } from '../palette'
import { lin, statusMain } from './facade'
import { planCircleAt, planRectAt, rng, type PlanVolume } from './massing'

import type { AtlasBucket } from '../../atlasModel'

/* Floor under construction: where the cut passes through a volume, a
 * near-black plate closes the opening just under the cut — fine structural
 * column grid at ~8%, the status-coloured thin outline at the edge, and a
 * few short column stubs with rebar-fine lines rising above it. */

export interface PlateSet {
  owned: THREE.Material[]
}

/** Plate + outline + stubs for every volume the cut passes through.
 * Built at full strength; the dim registry scales edge lines itself. */
export function addPlates(
  group: THREE.Group,
  plans: PlanVolume[],
  palette: AtlasPalette,
  bucket: AtlasBucket,
  cutY: number,
  seed: number
): PlateSet {
  const owned: THREE.Material[] = []
  const through = plans.filter((p) => p.y0 < cutY - 0.03 && p.y1 > cutY + 0.03)
  if (through.length === 0) return { owned }
  const y = cutY - 0.06
  const status = statusMain(palette, bucket)

  // Unlit near-black: horizontal faces catch the scene's strong fills, so
  // plates stay basic — constant darkness plus the grid. Dims via opacity.
  const grid = { uGrid: { value: status } }
  const plateMat = new THREE.MeshBasicMaterial({
    color: lin(palette.ink).multiplyScalar(0.045),
    transparent: true,
    depthWrite: true
  })
  plateMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, grid)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlate;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlate = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlate;\nuniform vec3 uGrid;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 gp = abs(fract(vPlate.xz / 1.24) - 0.5);
          vec2 gw = fwidth(vPlate.xz) * 1.5 + 1e-4;
          float line = 1.0 - smoothstep(0.0, gw.x + 0.012, min(gp.x, gp.y) * 1.24 - 0.012);
          diffuseColor.rgb += uGrid * line * 0.04;
        }`
      )
  }
  plateMat.customProgramCacheKey = () => 'atlas-plate-v1'
  owned.push(plateMat)

  const plateGeos: THREE.BufferGeometry[] = []
  const edgePts: number[] = []
  const stubRand = rng(seed * 13.7 + 2.0)
  const stubGeos: THREE.BufferGeometry[] = []
  const rebarPts: number[] = []
  for (const plan of through) {
    if (plan.shape === 'rect') {
      const { cx, cz, hx, hz } = planRectAt(plan, cutY)
      const geo = new THREE.PlaneGeometry(hx * 2, hz * 2)
      geo.rotateX(-Math.PI / 2)
      geo.translate(cx, y, cz)
      plateGeos.push(geo)
      edgePts.push(
        cx - hx, y, cz - hz, cx + hx, y, cz - hz,
        cx + hx, y, cz - hz, cx + hx, y, cz + hz,
        cx + hx, y, cz + hz, cx - hx, y, cz + hz,
        cx - hx, y, cz + hz, cx - hx, y, cz - hz
      )
      const nx = Math.max(1, Math.floor(hx / 1.6))
      const nz = Math.max(1, Math.floor(hz / 1.6))
      for (let ix = 0; ix < nx; ix += 1) {
        for (let iz = 0; iz < nz; iz += 1) {
          if (stubRand() < 0.55) continue
          const sx = cx - hx + ((ix + 0.5) / nx) * hx * 2
          const sz = cz - hz + ((iz + 0.5) / nz) * hz * 2
          const sh = 0.25 + stubRand() * 0.2
          const stub = new THREE.BoxGeometry(0.12, sh, 0.12)
          stub.translate(sx, y + sh / 2, sz)
          stubGeos.push(stub)
          const rh = 0.2 + stubRand() * 0.15
          rebarPts.push(sx - 0.03, y + sh, sz, sx - 0.03, y + sh + rh, sz)
          rebarPts.push(sx + 0.03, y + sh, sz, sx + 0.03, y + sh + rh, sz)
        }
      }
    } else {
      const { cx, cz, rx, rz } = planCircleAt(plan, cutY)
      const geo = new THREE.CircleGeometry(1, Math.max(10, Math.floor(Math.max(rx, rz) * 4)))
      geo.rotateX(-Math.PI / 2)
      geo.scale(rx, 1, rz)
      geo.translate(cx, y, cz)
      plateGeos.push(geo)
      const seg = 28
      for (let i = 0; i < seg; i += 1) {
        const a0 = (i / seg) * Math.PI * 2
        const a1 = ((i + 1) / seg) * Math.PI * 2
        edgePts.push(cx + Math.cos(a0) * rx, y, cz + Math.sin(a0) * rz, cx + Math.cos(a1) * rx, y, cz + Math.sin(a1) * rz)
      }
      if (stubRand() < 0.7) {
        const sh = 0.25 + stubRand() * 0.2
        const stub = new THREE.BoxGeometry(0.12, sh, 0.12)
        stub.translate(cx, y + sh / 2, cz)
        stubGeos.push(stub)
      }
    }
  }
  if (plateGeos.length === 0) return { owned }
  const merged = mergeGeometries(plateGeos.map((g) => (g.index !== null ? g.toNonIndexed() : g)), false)
  for (const g of plateGeos) g.dispose()
  if (merged !== null) {
    const plates = new THREE.Mesh(merged, plateMat)
    plates.receiveShadow = true
    group.add(plates)
  }
  const edgeGeo = new THREE.BufferGeometry()
  edgeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edgePts), 3))
  // Slim warm-lit rim: the status hue leaned toward sun so the section
  // reads lit, never neon.
  const edgeMat = new THREE.LineBasicMaterial({
    color: mix(status, lin(palette.sun), 0.35),
    transparent: true,
    opacity: 0.6,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
  owned.push(edgeMat)
  group.add(new THREE.LineSegments(edgeGeo, edgeMat))
  if (stubGeos.length > 0) {
    const mergedStubs = mergeGeometries(stubGeos.map((g) => (g.index !== null ? g.toNonIndexed() : g)), false)
    for (const g of stubGeos) g.dispose()
    if (mergedStubs !== null) {
      const stubMat = new THREE.MeshStandardMaterial({
        color: lin(palette.ink).multiplyScalar(0.07),
        roughness: 0.85,
        metalness: 0.15
      })
      owned.push(stubMat)
      const stubs = new THREE.Mesh(mergedStubs, stubMat)
      stubs.castShadow = true
      group.add(stubs)
    }
  }
  if (rebarPts.length > 0) {
    const rebarGeo = new THREE.BufferGeometry()
    rebarGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rebarPts), 3))
    const rebarMat = new THREE.LineBasicMaterial({
      color: status.clone(),
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
    owned.push(rebarMat)
    group.add(new THREE.LineSegments(rebarGeo, rebarMat))
  }
  return { owned }
}
