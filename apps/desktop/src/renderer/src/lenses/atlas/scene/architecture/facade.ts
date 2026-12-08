import * as THREE from 'three'
import type { AtlasBucket } from '../../atlasModel'
import type { AtlasPalette } from '../palette'

/* All colour is born here, from the palette, which already arrives in
 * three's linear working space (readPalette converts the sRGB lens tokens
 * once). Clone before scaling so nobody mutates the shared swatches, then
 * scale darker. No hex, no raw rgb anywhere in the scene. */

export function lin(color: THREE.Color): THREE.Color {
  return color.clone()
}

/** Near-black glass mass — dark enough that only windows read. */
export function glassBase(palette: AtlasPalette): THREE.Color {
  return lin(palette.ink).multiplyScalar(0.055)
}

/** Unlit scenery mass: near-black with a breath of ink for highlights. */
export function sceneryDark(palette: AtlasPalette): THREE.Color {
  return lin(palette.ink).multiplyScalar(0.09)
}

/** Neutral scenery surface: dielectric, low env response, so coloured fill
 * light keeps it in the dark navy/grey family instead of tinting it. */
export function makeSceneryMaterial(palette: AtlasPalette, light = 0.09): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: lin(palette.ink).multiplyScalar(light),
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.3
  })
}

/** Status hue for windows, edges and holograms: the cyan family rising in
 * strength toward nearly, amber for waiting, mint for done. */
export function statusMain(palette: AtlasPalette, bucket: AtlasBucket): THREE.Color {
  switch (bucket) {
    case 'early':
      return lin(palette.cyan).multiplyScalar(0.42)
    case 'progress':
      return lin(palette.cyan).lerp(lin(palette.violet), 0.3).multiplyScalar(0.68)
    case 'nearly':
      return lin(palette.cyan).lerp(lin(palette.violet), 0.12).multiplyScalar(1.0)
    case 'parked':
      return lin(palette.amber).multiplyScalar(0.9)
    case 'done':
      return lin(palette.mint).multiplyScalar(0.85)
    case 'notStarted':
      return lin(palette.ink).multiplyScalar(0.5)
  }
}

/** Flat dim status for the cut cap — the section read, never a white lid. */
export function statusDim(palette: AtlasPalette, bucket: AtlasBucket): THREE.Color {
  return statusMain(palette, bucket).multiplyScalar(0.35)
}

const REDUCED_MOTION =
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export type FacadeStyle = 0 | 1 | 2 // curtain fins, punched, ribbon

export interface SolidUniforms {
  uCutY: { value: number }
  uStatusC: { value: THREE.Color }
  uLitRatio: { value: number }
  uSalt: { value: number }
  uTime: { value: number }
  uStyle: { value: number }
  uInterior: { value: number }
}

/* Window grid in world units from local position and normal: floors ~0.62,
 * bays ~0.42, mullions, a spandrel band per floor, a heavier slab every six
 * floors, a taller lit lobby at street level. Roof and trim never windows.
 * Fades to its average brightness when a window drops under ~2px so the top
 * view holds no moire. HDR peaks so only the brightest windows bloom. */
const FACADE_COMMON = /* glsl */ `
  varying vec3 vLoc;
  varying vec3 vNL;
  varying float vKind;
  uniform float uCutY;
  uniform vec3 uStatusC;
  uniform float uLitRatio;
  uniform float uSalt;
  uniform float uTime;
  uniform float uStyle;
  uniform float uInterior;
  float atlasHash(vec2 p, float s) {
    return fract(sin(dot(p + s * 17.13, vec2(127.1, 311.7))) * 43758.5453);
  }
`

const FACADE_WINDOWS = /* glsl */ `
  {
    // The material's emissive starts as white x intensity (the dim path):
    // zero it here so only the facade below emits, still scaled by it.
    totalEmissiveRadiance = vec3(0.0);
    float ly = vLoc.y;
    if (ly > uCutY) discard;
    vec3 nL = normalize(vNL);
    vec3 glow = uStatusC * 0.016;
    // Clamped: at grazing angles fwidth(ly) explodes and the rim would
    // flood the whole visible top. Gated to walls so horizontal faces
    // near the cut never bloom.
    float rimW = min(fwidth(ly) * 1.5 + 0.05, 0.3);
    float rim = (1.0 - smoothstep(0.0, rimW, uCutY - ly)) * (1.0 - smoothstep(0.4, 0.6, abs(nL.y)));
    if (uInterior < 0.5 && vKind < 0.5 && abs(nL.y) < 0.5) {
      // Along the wall, whichever way it faces, so the diagonal sides of an
      // octagon get the same even bays as the square ones.
      vec2 wallN = normalize(nL.xz);
      vec2 fuv = vec2(dot(vLoc.xz, vec2(-wallN.y, wallN.x)), ly);
      float floorH = uStyle > 1.5 ? 0.52 : 0.62;
      float bayW = 0.42;
      vec2 cell = vec2(bayW, floorH);
      vec2 fw = fwidth(fuv) + 1e-5;
      float winPx = min(cell.x / fw.x, cell.y / fw.y);
      float detail = smoothstep(1.6, 3.4, winPx);
      vec2 cid = floor(fuv / cell);
      vec2 f = fract(fuv / cell);
      float row = cid.y;
      float h1 = fract(atlasHash(cid, uSalt) * 7.31);
      float h2 = fract(atlasHash(cid, uSalt + 3.7) * 5.77);
      float h3 = fract(atlasHash(cid, uSalt + 9.2) * 3.13);
      float hRow = fract(atlasHash(vec2(row, 4.0), uSalt) * 9.17);
      float lobby = 1.0 - smoothstep(0.62, 0.95, ly);
      // Dark entrances break up the lobby band every few bays.
      float eg = fract(fuv.x / (bayW * 3.0));
      float eaa = max(fw.x, fw.y) * 3.0 + 1e-4;
      float entrance = (1.0 - smoothstep(0.0, eaa, min(eg, 1.0 - eg))) * lobby;
      // Window opening per style: curtain tall glass, punched holes, ribbon bands.
      vec2 lo = vec2(0.14, 0.24);
      vec2 hi = vec2(0.86, 0.86);
      if (uStyle < 0.5) { lo = vec2(0.05, 0.12); hi = vec2(0.95, 0.9); }
      if (uStyle > 1.5) { lo = vec2(0.02, 0.3); hi = vec2(0.98, 0.72); }
      if (uStyle > 0.5 && uStyle < 1.5) { lo = vec2(0.26, 0.32); hi = vec2(0.74, 0.8); }
      lo.y = mix(lo.y, 0.06, lobby);
      hi.y = mix(hi.y, 0.97, lobby);
      vec2 bw = min(f - lo, hi - f) * cell;
      float aa = max(fw.x, fw.y) * 1.2 + 1e-4;
      float open = smoothstep(-aa, aa, min(bw.x, bw.y));
      // Mullions + spandrel band + heavier slab every six floors.
      float mull = smoothstep(0.028, 0.028 + aa * 2.0, min(min(f.x, 1.0 - f.x) * cell.x, min(f.y, 1.0 - f.y) * cell.y));
      float spand = 1.0 - smoothstep(lo.y - aa, lo.y + aa, f.y);
      float slab6 = (mod(row, 6.0) < 0.5 ? 1.0 : 0.0) * (1.0 - smoothstep(0.24, 0.34, f.y));
      float wall = max(1.0 - mull, max(spand, slab6 * 0.9));
      // Per-window random: lit share by activity, brightness spread, a few
      // full office floors, interior gradient, rare slow changes.
      float fullRow = step(hRow, 0.07);
      float lit = max(fullRow, step(h1, uLitRatio + lobby * 0.5));
      float warm = step(0.72, h3);
      float grad = mix(0.55, 1.25, clamp((f.y - lo.y) / max(0.05, hi.y - lo.y), 0.0, 1.0));
      float flick = step(0.986, h2) * (0.5 + 0.5 * sin(uTime * 0.6 + h2 * 40.0));
      float br = (0.25 + 0.75 * h2) * (1.0 - 0.45 * flick) * grad;
      vec3 wc = uStatusC * (0.25 + 1.15 * br);
      wc = mix(wc, wc * vec3(1.18, 0.94, 0.72), warm * 0.55);
      wc = mix(wc, wc * vec3(0.85, 1.0, 1.12), (1.0 - warm) * 0.4);
      vec3 winGlow = wc * open * lit * (1.0 - entrance) + uStatusC * 0.05 * open * (1.0 - lit);
      vec3 avgGlow = uStatusC * (0.02 + 0.35 * uLitRatio);
      vec3 patGlow = mix(avgGlow, winGlow + uStatusC * 0.03, detail);
      // Curtain fins: darken every bay edge into a vertical fin read.
      if (uStyle < 0.5) {
        float fin = smoothstep(0.0, 0.06 + aa, min(f.x, 1.0 - f.x));
        patGlow *= mix(0.35, 1.0, fin);
      }
      glow += patGlow * (1.0 - wall * 0.92) * (1.0 - entrance);
      glow += uStatusC * (0.06 + 0.2 * lobby) * lobby;
    } else if (vKind > 0.5 && vKind < 1.5) {
      glow += uStatusC * 0.008;
    } else if (vKind > 1.5) {
      glow += uStatusC * 0.035;
    }
    glow += uStatusC * rim * 1.5 + vec3(0.22, 0.21, 0.2) * rim;
    totalEmissiveRadiance += glow * emissive.r;
  }
`

/** Solid mass: dark glass with the procedural facade, hard cut at uCutY,
 * bright thin rim at the section. Emissive stays white so the dim registry's
 * emissiveIntensity keeps scaling the whole facade. */
export function makeSolidMaterial(
  palette: AtlasPalette,
  bucket: AtlasBucket,
  litRatio: number,
  seed: number,
  style: FacadeStyle,
  cutY: number,
  interior = false
): { material: THREE.MeshStandardMaterial; uniforms: SolidUniforms } {
  const uniforms: SolidUniforms = {
    uCutY: { value: cutY },
    uStatusC: { value: statusMain(palette, bucket) },
    uLitRatio: { value: litRatio },
    uSalt: { value: seed * 91.7 + 5.0 },
    uTime: { value: 0 },
    uStyle: { value: style },
    uInterior: { value: interior ? 1 : 0 }
  }
  const material = new THREE.MeshStandardMaterial({
    color: glassBase(palette),
    roughness: 0.25,
    metalness: 0.55,
    // White by contract: the dim registry's emissiveIntensity scales the
    // whole facade through this, and the shader multiplies by it.
    emissive: new THREE.Color(1, 1, 1),
    emissiveIntensity: 1,
    envMapIntensity: 0.9
  })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aKind;\nvarying vec3 vLoc;\nvarying vec3 vNL;\nvarying float vKind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLoc = position;\nvNL = normal;\nvKind = aKind;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FACADE_COMMON}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, step(0.5, vKind));')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FACADE_WINDOWS}`)
    material.userData.shader = shader
  }
  material.customProgramCacheKey = () => 'atlas-solid-v2'
  return { material, uniforms }
}

/** The section interior: dark inner faces with the cut rim, no windows —
 * the floor plate (plates.ts) closes the view below. Dims through
 * emissiveIntensity like the solid. */
export function makeInteriorMaterial(
  palette: AtlasPalette,
  bucket: AtlasBucket,
  litRatio: number,
  seed: number,
  style: FacadeStyle,
  cutY: number
): { material: THREE.MeshStandardMaterial; uniforms: SolidUniforms } {
  const { material, uniforms } = makeSolidMaterial(palette, bucket, litRatio, seed, style, cutY, true)
  material.side = THREE.BackSide
  material.emissiveIntensity = 0.55
  return { material, uniforms }
}

/** Faint fresnel shell over the whole massing — the hologram's volume read.
 * Dims through opacity. */
export function makeShellMaterial(status: THREE.Color): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    color: status.clone().multiplyScalar(0.5),
    transparent: true,
    opacity: 0.07,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAtlasN;\nvarying vec3 vAtlasV;')
      .replace(
        '#include <fog_vertex>',
        '#include <fog_vertex>\nvAtlasN = normalize(normalMatrix * normal);\nvec4 atlasMv = modelViewMatrix * vec4(transformed, 1.0);\nvAtlasV = normalize(-atlasMv.xyz);'
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAtlasN;\nvarying vec3 vAtlasV;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.a *= pow(1.0 - abs(dot(normalize(vAtlasN), normalize(vAtlasV))), 2.5);'
      )
  }
  material.customProgramCacheKey = () => 'atlas-shell-v1'
  return material
}

/** Fine hologram edge lines. Dims through opacity. */
export function makeHoloMaterial(status: THREE.Color, opacity: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({
    color: status.clone(),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
}

/** Advance a solid's clock; skipped entirely under reduced motion. */
export function tickSolid(mesh: THREE.Mesh, material: THREE.MeshStandardMaterial): void {
  if (REDUCED_MOTION) return
  mesh.onBeforeRender = () => {
    const shader = material.userData.shader as { uniforms: { uTime: { value: number } } } | undefined
    if (shader !== undefined) shader.uniforms.uTime.value = (performance.now() / 1000) % 3600
  }
}
