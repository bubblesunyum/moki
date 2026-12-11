import * as THREE from 'three'
import type { DistrictForm } from '../atlasAreas'
import type { AtlasPalette } from './palette'
import { buildHorizonGlow, buildVoidSkirt } from './horizon'
import { buildMotes } from './motes'
import { plinthShape } from './plinthOutline'
import { createLineRegistry, flatLine, type LineRegistry } from './line2'

/* The table: a large dark glass disc with procedural contour lines, a
 * survey grid breathing only around plinths, tiny registration crosses
 * and a crisp rim with fine ticks — all in one injected shader chunk so
 * the ground keeps real shadows, fog and reflections. Districts sit on
 * thin bevelled plinths whose lit edge follows the plinth's own outline.
 * All uniforms are per build; nothing is shared between mounts. */

export const TABLE_RADIUS = 110

const MAX_DISTRICTS = 10
const MAX_CROSSES = 12

interface GroundUniforms {
  uCyan: { value: THREE.Color }
  uSoft: { value: THREE.Color }
  uLeaf: { value: THREE.Color }
  uDistricts: { value: THREE.Vector4[] }
  uDistrictCount: { value: number }
  uCrosses: { value: THREE.Vector2[] }
  uCrossCount: { value: number }
  uRim: { value: number }
  uCamXZ: { value: THREE.Vector2 }
}

function freshUniforms(palette: AtlasPalette): GroundUniforms {
  return {
    uCyan: { value: palette.cyan.clone().multiplyScalar(0.9) },
    uSoft: { value: palette.ink.clone().multiplyScalar(0.5) },
    uLeaf: { value: palette.leaf.clone().multiplyScalar(0.5) },
    uDistricts: { value: Array.from({ length: MAX_DISTRICTS }, () => new THREE.Vector4()) },
    uDistrictCount: { value: 0 },
    uCrosses: { value: Array.from({ length: MAX_CROSSES }, () => new THREE.Vector2(1e6, 1e6)) },
    uCrossCount: { value: 0 },
    uRim: { value: TABLE_RADIUS },
    uCamXZ: { value: new THREE.Vector2(0, 1) }
  }
}

function injectGround(material: THREE.MeshStandardMaterial, uniforms: GroundUniforms): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vAtlasWorld;'
      )
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvAtlasWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAtlasWorld;
        uniform vec3 uCyan; uniform vec3 uSoft; uniform vec3 uLeaf;
        uniform vec4 uDistricts[${MAX_DISTRICTS}]; uniform int uDistrictCount;
        uniform vec2 uCrosses[${MAX_CROSSES}]; uniform int uCrossCount;
        uniform float uRim; uniform vec2 uCamXZ;
        float atlasHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float atlasNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(atlasHash(i), atlasHash(i + vec2(1, 0)), u.x),
            mix(atlasHash(i + vec2(0, 1)), atlasHash(i + vec2(1, 1)), u.x), u.y);
        }
        float atlasFbm(vec2 p) { return atlasNoise(p) * 0.55 + atlasNoise(p * 2.13) * 0.28 + atlasNoise(p * 4.41) * 0.17; }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          vec2 p = vAtlasWorld.xz;
          float n = atlasFbm(p * 0.045);
          float g = n * 7.0;
          float fw = fwidth(g) + 1e-4;
          float contour = 1.0 - smoothstep(0.0, fw * 1.5, abs(fract(g) - 0.5));
          float heavy = mod(floor(g + 0.5), 5.0) < 0.5 ? 1.0 : 0.35;
          // Soft falloff around plinth edges: the grid lives near
          // districts and dissolves everywhere else.
          float dEdge = 1e5;
          for (int i = 0; i < ${MAX_DISTRICTS}; i++) {
            if (i >= uDistrictCount) break;
            vec4 d = uDistricts[i];
            dEdge = min(dEdge, distance(p, d.xy) - d.z);
          }
          float gridMask = 1.0 - smoothstep(3.0, 12.0, abs(dEdge));
          vec2 gp = abs(fract(p * 0.5) - 0.5);
          float gl = 1.0 - smoothstep(0.0, fwidth(p.x * 0.5) * 1.4, min(gp.x, gp.y));
          // Tiny registration marks: 1px pluses at grid crossings.
          float cross = 0.0;
          for (int k = 0; k < ${MAX_CROSSES}; k++) {
            if (k >= uCrossCount) break;
            vec2 q = abs(p - uCrosses[k]);
            float arm = (1.0 - smoothstep(0.0, 0.05 + fwidth(q.x), q.x)) * step(q.y, 0.5)
              + (1.0 - smoothstep(0.0, 0.05 + fwidth(q.y), q.y)) * step(q.x, 0.5);
            cross = max(cross, clamp(arm, 0.0, 1.0));
          }
          float rr = length(p);
          // Facing: the rim holds toward the camera and falls off behind.
          float facing = dot(p / max(rr, 1e-3), normalize(uCamXZ)) * 0.5 + 0.5;
          float backFade = mix(0.3, 1.0, facing);
          float ring = (1.0 - smoothstep(0.0, fwidth(rr) + 0.12, abs(rr - (uRim - 1.2)))) * backFade;
          float ang = atan(p.y, p.x) * 11.4592;
          float major = mod(floor(ang), 10.0) < 0.5 ? 1.0 : 0.0;
          float tickBand = (1.0 - smoothstep(0.0, 0.9, abs(rr - (uRim + 1.6 + major * 0.8))))
            * step(uRim + 0.3, rr) * step(rr, uRim + 3.4);
          float tick = (1.0 - smoothstep(0.0, 0.3, abs(fract(ang) - 0.5))) * tickBand * backFade;
          totalEmissiveRadiance += uCyan * (contour * 0.035 * heavy + gl * 0.05 * gridMask + cross * 0.1);
          totalEmissiveRadiance += uSoft * (contour * 0.012);
          // Meadow mottling far from the plinths: the table reads as land.
          float mottle = smoothstep(0.6, 0.8, atlasFbm(p * 0.02 + 7.0));
          totalEmissiveRadiance += uLeaf * mottle * 0.05 * (1.0 - gridMask);
          totalEmissiveRadiance += uCyan * (ring * 0.4 + tick * (0.18 + major * 0.15));
        }`
      )
  }
  material.customProgramCacheKey = () => 'atlas-ground'
}

export interface GroundInput {
  center: { x: number; z: number }
  radius: number
}

export interface GroundHandle {
  group: THREE.Group
  /** Keep the rim's back-fade honest as the camera moves. */
  setCamXZ: (x: number, z: number) => void
  /** Drift the motes; the city passes a frozen time when still. */
  tickAir: (t: number) => void
  lines: LineRegistry
}

export function buildGround(
  scene: THREE.Scene,
  palette: AtlasPalette,
  districts: GroundInput[],
  crosses: Array<{ x: number; z: number }>
): GroundHandle {
  const group = new THREE.Group()
  // Opaque lines bake their alpha over the plinth top they sit on.
  const lines = createLineRegistry(palette.ground.clone().multiplyScalar(0.9))
  const uniforms = freshUniforms(palette)
  uniforms.uDistrictCount.value = Math.min(MAX_DISTRICTS, districts.length)
  districts.slice(0, MAX_DISTRICTS).forEach((d, i) => {
    uniforms.uDistricts.value[i].set(d.center.x, d.center.z, d.radius, 0)
  })
  uniforms.uCrossCount.value = Math.min(MAX_CROSSES, crosses.length)
  crosses.slice(0, MAX_CROSSES).forEach((c, i) => {
    uniforms.uCrosses.value[i].set(c.x, c.z)
  })

  const glass = new THREE.MeshStandardMaterial({
    color: palette.ground.clone().multiplyScalar(0.55),
    roughness: 0.7,
    metalness: 0.05,
    envMapIntensity: 0.1
  })
  injectGround(glass, uniforms)
  const table = new THREE.Mesh(new THREE.CircleGeometry(TABLE_RADIUS, 128), glass)
  table.rotation.x = -Math.PI / 2
  table.receiveShadow = true
  group.add(table)

  // Dark skirt far past the rim: the void falls into the app's own
  // navy/violet gradient, never pure black.
  const skirt = buildVoidSkirt(palette)
  skirt.position.y = -0.35
  group.add(skirt)

  group.add(buildHorizonGlow(palette))
  const motes = buildMotes(palette)
  group.add(motes.points)
  scene.add(group)
  return {
    group,
    lines,
    tickAir: (t) => motes.update(t),
    setCamXZ: (x, z) => {
      uniforms.uCamXZ.value.set(x, z)
    }
  }
}

/** Thin bevelled plinth with a form-following lit outline and engraved
 * inner lines. The holder sits at world y=0; the plinth's top face lands
 * exactly on PLINTH_TOP so district content stands on it. */
export function buildPlinth(
  parent: THREE.Group,
  form: DistrictForm,
  halfW: number,
  halfD: number,
  glow: THREE.Color,
  districtName: string,
  palette: AtlasPalette,
  lines: LineRegistry,
  landings: Array<{ x: number; z: number }> = []
): THREE.Mesh {
  const shape = plinthShape(form, halfW, halfD)
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.55,
    bevelEnabled: true,
    bevelThickness: 0.35,
    bevelSize: 0.35,
    bevelSegments: 2,
    curveSegments: 48
  })
  geo.rotateX(-Math.PI / 2)
  const mat = new THREE.MeshStandardMaterial({
    color: palette.ground.clone().multiplyScalar(0.9),
    roughness: 0.85,
    metalness: 0.0
  })
  const plinth = new THREE.Mesh(geo, mat)
  // Extrude spans local y -0.35..0.9: sink it so the top face is at 0.8.
  plinth.position.y = -0.1
  plinth.receiveShadow = true
  plinth.userData = { district: districtName }
  parent.add(plinth)

  // Outline from the plinth's own shape (shape x,y -> world x,-y),
  // drawn at 1.25 CSS px so it stays crisp at 2x.
  const outline = (scale: number, y: number): THREE.Vector3[] => {
    const pts = shape.getPoints(128).map((p) => new THREE.Vector3(p.x * scale, y, -p.y * scale))
    pts.push(pts[0].clone())
    return pts
  }
  const edge = flatLine(lines, outline(1.0, 0.84), {
    color: glow.clone().multiplyScalar(0.9),
    opacity: 0.5
  })
  parent.add(edge)
  // Engraved inner lines, quiet in the surface.
  const inner = (scale: number): void => {
    parent.add(
      flatLine(lines, outline(scale, 0.83), {
        color: glow.clone().multiplyScalar(0.4),
        opacity: 0.22,
        widthPx: 1.0
      })
    )
  }
  inner(0.8)
  inner(0.55)
  // Living edge: a dense ring of leaf lumps reading as one bumpy hedge,
  // broken where lanes land on their ramps, taller shrubs rising between.
  const hedgeGeo = new THREE.IcosahedronGeometry(0.32, 1)
  const hedgeMat = new THREE.MeshStandardMaterial({
    color: palette.leaf.clone().lerp(palette.ground, 0.45),
    roughness: 0.9, metalness: 0, emissive: palette.leaf.clone().multiplyScalar(0.08), flatShading: true
  })
  const dummy = new THREE.Object3D()
  const spots: THREE.Matrix4[] = []
  const step = (2 * Math.PI * Math.max(halfW, halfD) * 0.9) / 128
  shape.getPoints(128).forEach((p, i) => {
    if (i >= 128) return
    const x = p.x * 0.945
    const z = -p.y * 0.945
    if (landings.some((g) => Math.hypot(x - g.x, z - g.z) < 1.7)) return
    const raw = Math.sin(i * 12.9898 + districtName.length * 78.233) * 43758.5453
    const frac = raw - Math.floor(raw)
    const tall = i % 14 === 0
    const s = (step / 0.64) * (0.9 + frac * 0.6) * (tall ? 1.5 : 1)
    dummy.position.set(x, 0.86 + frac * 0.12 + (tall ? 0.15 : 0), z)
    dummy.scale.set(s, s * 0.8, s)
    dummy.rotation.set(0, frac * Math.PI * 2, 0)
    dummy.updateMatrix()
    spots.push(dummy.matrix.clone())
  })
  if (spots.length > 0) {
    const hedge = new THREE.InstancedMesh(hedgeGeo, hedgeMat, spots.length)
    spots.forEach((m, i) => hedge.setMatrixAt(i, m))
    hedge.instanceMatrix.needsUpdate = true
    hedge.castShadow = false
    parent.add(hedge)
  }
  return plinth
}

export function districtGlow(palette: AtlasPalette, bucket: string): THREE.Color {
  if (bucket === 'parked') return palette.amber.clone()
  if (bucket === 'done') return palette.mint.clone()
  if (bucket === 'notStarted') return palette.ink.clone().multiplyScalar(0.6)
  const mixed = palette.cyan.clone().lerp(palette.violet, 0.2)
  return mixed
}
