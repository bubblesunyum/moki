import * as THREE from 'three'
import type { AtlasPalette } from './palette'

/* Horizon glow: a faint cool wash behind the table, with a warm breath
 * low on the horizon — the night reads lamplit, not cold. The stage
 * melts into the app's navy lens ground instead of ending in black. */

export function buildHorizonGlow(palette: AtlasPalette): THREE.Mesh {
  const glowTop = palette.ground.clone().lerp(palette.violet, 0.4)
  const glowGeo = new THREE.CylinderGeometry(520, 520, 190, 48, 1, true)
  const glowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uTop: { value: glowTop },
      uBottom: { value: palette.ground.clone() },
      uWarm: { value: palette.sun.clone().multiplyScalar(0.35) }
    },
    vertexShader:
      'varying float vY; void main() { vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader:
      'uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uWarm; varying float vY;' +
      'void main() { vec3 c = mix(uBottom, uTop, smoothstep(0.0, 0.55, vY) * 0.5);' +
      ' float band = exp(-pow((vY - 0.12) * 6.0, 2.0));' +
      ' c += uWarm * band * 0.35;' +
      ' gl_FragColor = vec4(c, smoothstep(0.0, 0.25, vY) * 0.85); }'
  })
  const glow = new THREE.Mesh(glowGeo, glowMat)
  glow.position.y = 90
  return glow
}

/* The void past the table: the app backdrop's navy/violet gradient as a
 * radial wash, so true darks stay dark but never read as holes. */
export function buildVoidSkirt(palette: AtlasPalette): THREE.Mesh {
  const inner = palette.ground.clone()
  const outer = palette.ground.clone().lerp(palette.violet, 0.4)
  const mat = new THREE.ShaderMaterial({
    depthWrite: true,
    uniforms: {
      uInner: { value: inner },
      uOuter: { value: outer }
    },
    vertexShader:
      'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader:
      'uniform vec3 uInner; uniform vec3 uOuter; varying vec2 vP;' +
      'void main() { float r = length(vP) / 600.0;' +
      ' vec3 c = mix(uInner, uOuter, smoothstep(0.08, 0.7, r));' +
      ' gl_FragColor = vec4(c, 1.0); }'
  })
  const skirt = new THREE.Mesh(new THREE.CircleGeometry(600, 32), mat)
  skirt.rotation.x = -Math.PI / 2
  return skirt
}
