import * as THREE from 'three'
import type { AtlasBucket } from '../../atlasModel'
import type { AtlasPalette } from '../palette'

/* All colour is born here, from the palette (already in three's linear
 * working space). Clone before scaling so nobody mutates shared swatches.
 * No hex, no raw rgb anywhere in the scene. */

export function lin(color: THREE.Color): THREE.Color { return color.clone() }

/** Near-black glass mass — dark enough that only windows read. */
export function glassBase(palette: AtlasPalette): THREE.Color { return lin(palette.ink).multiplyScalar(0.055) }

/** Unlit scenery mass: near-black with a breath of ink for highlights. */
export function sceneryDark(palette: AtlasPalette): THREE.Color { return lin(palette.ink).multiplyScalar(0.09) }

/** Moonlit limestone: pale warm stone dulled for night, never glaring. */
export function stoneBase(palette: AtlasPalette): THREE.Color { return lin(palette.stone).multiplyScalar(0.2) }

/** Oiled timber: dark warm brown for trim, fins and cornices. */
export function timberBase(palette: AtlasPalette): THREE.Color { return lin(palette.timber).multiplyScalar(0.32) }

/** Planted soil: dusty leaf darkened — earth for greenery, never mint. */
export function soilBase(palette: AtlasPalette): THREE.Color { return lin(palette.leaf).multiplyScalar(0.3) }

/** Neutral scenery surface: dielectric, low env response, so coloured fill
 * light keeps it in the dark navy/grey family instead of tinting it. */
export function makeSceneryMaterial(palette: AtlasPalette, light = 0.09): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: lin(palette.ink).multiplyScalar(light), roughness: 0.9, metalness: 0.0, envMapIntensity: 0.3 })
}

/** Status hue for windows, edges and holograms: cyan rising toward nearly,
 * amber for waiting, mint for done. */
export function statusMain(palette: AtlasPalette, bucket: AtlasBucket): THREE.Color {
  switch (bucket) {
    case 'early': return lin(palette.cyan).multiplyScalar(0.42)
    case 'progress': return lin(palette.cyan).lerp(lin(palette.violet), 0.3).multiplyScalar(0.68)
    case 'nearly': return lin(palette.cyan).lerp(lin(palette.violet), 0.12).multiplyScalar(1.0)
    case 'parked': return lin(palette.amber).multiplyScalar(0.9)
    case 'done': return lin(palette.mint).multiplyScalar(0.85)
    case 'notStarted': return lin(palette.ink).multiplyScalar(0.5)
  }
}

/** Flat dim status for the cut cap — the section read, never a white lid. */
export function statusDim(palette: AtlasPalette, bucket: AtlasBucket): THREE.Color {
  return statusMain(palette, bucket).multiplyScalar(0.35)
}

const REDUCED_MOTION = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export type FacadeStyle = 0 | 1 | 2 // curtain fins, punched, ribbon

export interface SolidUniforms {
  uCutY: { value: number }; uStatusC: { value: THREE.Color }; uLitRatio: { value: number }; uSalt: { value: number }
  uTime: { value: number }; uStyle: { value: number }; uInterior: { value: number }; uStoneC: { value: THREE.Color }
  uTimberC: { value: THREE.Color }; uSoilC: { value: THREE.Color }; uSunC: { value: THREE.Color }; uLeafC: { value: THREE.Color }
}

/* Ribbon bands + living walls in world units along the wall tangent, so
 * drums share the same lifts. Roof and trim never carry openings. Fades
 * to its average warmth under ~2px so the top view holds no moire. */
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
  uniform vec3 uStoneC;
  uniform vec3 uTimberC;
  uniform vec3 uSoilC;
  uniform vec3 uSunC;
  uniform vec3 uLeafC;
  float atlasHash(vec2 p, float s) {
    return fract(sin(dot(p + s * 17.13, vec2(127.1, 311.7))) * 43758.5453);
  }
  // One span read shared by the albedo and emissive chunks: slab shade,
  // ribbon opening between timber mullions, living-wall bays, lit share.
  void atlasSpan(float along, float ly, out float shade, out float open, out float lit,
      out float green, out float leafN, out float edge, out float mull, out float grad) {
    float floorH = uStyle > 1.5 ? 1.35 : uStyle < 0.5 ? 1.5 : 1.65;
    float row = floor(ly / floorH);
    float fy = fract(ly / floorH);
    float hRow = fract(atlasHash(vec2(row, 4.0), uSalt) * 9.17);
    float hRow2 = fract(atlasHash(vec2(row, 21.0), uSalt + 5.0) * 4.73);
    float lobby = 1.0 - smoothstep(0.9, 1.7, ly);
    // Living-wall bays run full height on their own narrower grid.
    float gb = floor(along / 3.0);
    float hG = fract(atlasHash(vec2(gb, 77.0), uSalt + 11.0) * 6.31);
    green = step(hG, 0.3);
    float gx = fract(along / 3.0);
    edge = min(gx, 1.0 - gx);
    leafN = fract(atlasHash(floor(vec2(along * 2.6, ly * 2.6)), uSalt + 2.0) * 8.17);
    // Ribbon glass under each slab, deep shade above the head.
    float sill = mix(0.3, 0.12, lobby);
    float inY = step(sill, fy) * (1.0 - step(0.7, fy));
    shade = smoothstep(0.7, 0.8, fy);
    grad = clamp((0.7 - fy) / max(0.05, 0.7 - sill), 0.0, 1.0);
    // Wide bays split by timber mullions and piers into long openings.
    float bayW = mix(3.2, 4.4, hRow2);
    float bay = floor(along / bayW);
    float sx = fract(along / bayW);
    float hw = 0.09 / bayW + 0.006;
    mull = (1.0 - smoothstep(0.0, hw, abs(sx - 0.3333)))
      + (1.0 - smoothstep(0.0, hw, abs(sx - 0.6667)))
      + (1.0 - smoothstep(0.0, 0.12 / bayW + 0.006, min(sx, 1.0 - sx)));
    mull = clamp(mull, 0.0, 1.0);
    open = inY * (1.0 - mull) * (1.0 - green);
    float seg = floor(sx * 3.0);
    float hLit = fract(atlasHash(vec2(bay * 3.0 + seg, row), uSalt) * 7.31);
    lit = max(step(hRow, 0.06), step(hLit, uLitRatio + lobby * 0.25));
  }
`

/* Albedo by face tag: limestone walls, planted soil on roofs, timber on
 * trim, living green walls on some bays — geometry-agnostic. */
const FACADE_ALBEDO = /* glsl */ `
  {
    if (vKind > 1.5) {
      diffuseColor.rgb = uTimberC;
    } else if (vKind > 0.5) {
      diffuseColor.rgb = uSoilC;
    } else {
      diffuseColor.rgb = uStoneC;
      // Faint storey lifts so tall stone reads in courses, never flat.
      float course = 0.94 + 0.06 * step(0.5, fract(vLoc.y / 1.5));
      diffuseColor.rgb *= course;
      vec3 nA = normalize(vNL);
      if (uInterior < 0.5 && abs(nA.y) < 0.5) {
        vec2 wallN = normalize(nA.xz);
        float along = dot(vLoc.xz, vec2(-wallN.y, wallN.x));
        float shade; float open; float lit; float green; float leafN; float edge; float mull; float grad;
        atlasSpan(along, vLoc.y, shade, open, lit, green, leafN, edge, mull, grad);
        // Living wall: dark leaf with per-leaf noise; timber mullions read
        // in the paint so the frame holds where glass is dark.
        diffuseColor.rgb = mix(diffuseColor.rgb, uLeafC * (0.7 + 0.6 * leafN), green);
        diffuseColor.rgb = mix(diffuseColor.rgb, uTimberC, mull * (1.0 - green));
        diffuseColor.rgb *= (1.0 - shade * 0.58);
      }
    }
  }
`

/* Warm ribbon bands set back under each slab, never a punched grid.
 * Status stays a whisper: a thin band at the cut and a light tint on
 * the glass, never the whole mass in neon. */
const FACADE_WINDOWS = /* glsl */ `
  {
    // The material's emissive starts as white x intensity (the dim path):
    // zero it here so only the facade below emits, still scaled by it.
    totalEmissiveRadiance = vec3(0.0);
    float ly = vLoc.y;
    if (ly > uCutY) discard;
    vec3 nL = normalize(vNL);
    float wallness = 1.0 - smoothstep(0.4, 0.6, abs(nL.y));
    // Section band: thin status line at the cut, walls only — horizontal
    // faces near the cut (roofs, caps) never bloom.
    float rimW = min(fwidth(ly) * 1.5 + 0.05, 0.28);
    float rim = (1.0 - smoothstep(0.0, rimW, uCutY - ly)) * wallness;
    vec3 glow = uStatusC * rim * 0.9;
    glow += vec3(0.09, 0.075, 0.06) * rim * wallness;
    if (uInterior < 0.5 && vKind < 0.5 && abs(nL.y) < 0.5) {
      // Along the wall, whichever way it faces, so the curved sides of a
      // drum get the same even bays as the square ones.
      vec2 wallN = normalize(nL.xz);
      float along = dot(vLoc.xz, vec2(-wallN.y, wallN.x));
      float shade; float open; float lit; float green; float leafN; float edge; float mull; float grad;
      atlasSpan(along, ly, shade, open, lit, green, leafN, edge, mull, grad);
      vec2 fw = fwidth(vec2(along, ly)) + 1e-5;
      float winPx = min(3.8 / fw.x, 1.5 / fw.y);
      float detail = smoothstep(1.4, 3.2, winPx);
      if (green > 0.5) {
        // Living wall: faint warm rim at the panel edges, a breath inside.
        float rimG = 1.0 - smoothstep(0.0, 0.05, edge);
        glow += uSunC * (rimG * (0.08 + 0.12 * leafN) + 0.006);
      } else {
        // Per-opening random: brightness spread, rare slow changes
        // (frozen under reduced motion).
        float h2 = fract(atlasHash(floor(vec2(along / 1.3, ly / 0.5)), uSalt + 3.7) * 5.77);
        float h3 = fract(atlasHash(floor(vec2(along / 1.3, ly / 0.5)), uSalt + 9.2) * 3.13);
        float flick = step(0.986, h2) * (0.5 + 0.5 * sin(uTime * 0.6 + h2 * 40.0));
        // Warm band: brightest low in the opening, shaded toward the head.
        float br = (0.35 + 0.65 * h2) * (1.0 - 0.4 * flick) * mix(0.6, 1.1, grad);
        vec3 sunW = uSunC * (0.45 + 0.95 * br);
        vec3 winC = mix(sunW, uStatusC * (0.4 + 0.9 * br), 0.16 + 0.1 * h3);
        // Unlit glass melts into the shade: barely a warm breath.
        vec3 glassGlow = winC * open * lit + uSunC * 0.012 * open * (1.0 - lit);
        // Dark doorways break the arcade every couple of bays.
        float eg = fract(along / 7.0);
        float eaa = max(fw.x, fw.y) * 3.0 + 1e-4;
        float door = (1.0 - smoothstep(0.0, eaa, min(eg, 1.0 - eg))) * (1.0 - smoothstep(0.9, 1.7, ly));
        glassGlow *= 1.0 - door * 0.85;
        vec3 avgGlow = uSunC * (0.01 + 0.08 * uLitRatio) + uStatusC * 0.012;
        glow += mix(avgGlow, glassGlow, detail);
      }
    } else if (vKind > 0.5 && vKind < 1.5) {
      glow += uStatusC * 0.006;
    } else if (vKind > 1.5) {
      glow += uStatusC * 0.012;
    }
    totalEmissiveRadiance += glow * emissive.r;
  }
`

/** Solid mass: moonlit limestone walls, soil roofs, timber trim, with the
 * arched facade, hard cut at uCutY, thin status band at the section.
 * Emissive stays white so the dim registry's emissiveIntensity keeps
 * scaling the whole facade. */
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
    uCutY: { value: cutY }, uStatusC: { value: statusMain(palette, bucket) }, uLitRatio: { value: litRatio },
    uSalt: { value: seed * 91.7 + 5.0 }, uTime: { value: 0 }, uStyle: { value: style },
    uInterior: { value: interior ? 1 : 0 }, uStoneC: { value: stoneBase(palette) },
    uTimberC: { value: timberBase(palette) }, uSoilC: { value: soilBase(palette) }, uSunC: { value: lin(palette.sun) },
    uLeafC: { value: lin(palette.leaf).multiplyScalar(0.45) }
  }
  const material = new THREE.MeshStandardMaterial({
    color: stoneBase(palette), roughness: 0.9, metalness: 0.0,
    // White by contract: the dim registry's emissiveIntensity scales the
    // whole facade through this, and the shader multiplies by it.
    emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 1, envMapIntensity: 0.25
  })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aKind;\nvarying vec3 vLoc;\nvarying vec3 vNL;\nvarying float vKind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLoc = position;\nvNL = normal;\nvKind = aKind;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FACADE_COMMON}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FACADE_ALBEDO}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.62, step(1.5, vKind));')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FACADE_WINDOWS}`)
    material.userData.shader = shader
  }
  material.customProgramCacheKey = () => 'atlas-solid-v4'
  return { material, uniforms }
}

/** The section interior: dark inner faces with the cut rim, no windows.
 * Dims through emissiveIntensity like the solid. */
export function makeInteriorMaterial(palette: AtlasPalette, bucket: AtlasBucket, litRatio: number, seed: number, style: FacadeStyle, cutY: number): { material: THREE.MeshStandardMaterial; uniforms: SolidUniforms } {
  const { material, uniforms } = makeSolidMaterial(palette, bucket, litRatio, seed, style, cutY, true)
  material.side = THREE.BackSide
  material.emissiveIntensity = 0.55
  return { material, uniforms }
}

/** Soft glowing volume over the to-build share only: fragments below the
 * cut are discarded, so the built half never takes a status wash. Dims
 * through opacity. */
export function makeShellMaterial(status: THREE.Color, cutY: number): THREE.MeshBasicMaterial {
  const uniforms = { uCutY: { value: cutY } }
  const material = new THREE.MeshBasicMaterial({
    color: status.clone().multiplyScalar(0.55), transparent: true, opacity: 0.1,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
  })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAtlasN;\nvarying vec3 vAtlasV;\nvarying vec3 vShellLoc;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShellLoc = position;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvAtlasN = normalize(normalMatrix * normal);\nvec4 atlasMv = modelViewMatrix * vec4(transformed, 1.0);\nvAtlasV = normalize(-atlasMv.xyz);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAtlasN;\nvarying vec3 vAtlasV;\nvarying vec3 vShellLoc;\nuniform float uCutY;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nif (vShellLoc.y < uCutY - 0.02) discard;\nfloat atlasFr = pow(1.0 - abs(dot(normalize(vAtlasN), normalize(vAtlasV))), 2.0);\ndiffuseColor.a *= (0.18 + 0.82 * atlasFr);')
  }
  material.customProgramCacheKey = () => 'atlas-shell-v3'
  return material
}

/** Fine hologram edge lines. Dims through opacity. */
export function makeHoloMaterial(status: THREE.Color, opacity: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color: status.clone(), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false })
}

/** Advance a solid's clock; skipped entirely under reduced motion. */
export function tickSolid(mesh: THREE.Mesh, material: THREE.MeshStandardMaterial): void {
  if (REDUCED_MOTION) return
  mesh.onBeforeRender = () => {
    const shader = material.userData.shader as { uniforms: { uTime: { value: number } } } | undefined
    if (shader !== undefined) shader.uniforms.uTime.value = (performance.now() / 1000) % 3600
  }
}
