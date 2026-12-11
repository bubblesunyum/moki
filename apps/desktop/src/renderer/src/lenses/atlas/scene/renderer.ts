import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { AtlasPalette } from './palette'

/* Renderer + composer + light, one place: HalfFloat MSAA targets,
 * restrained bloom above threshold, ACES tone mapping, a light vignette.
 * Light is dim and warm — data carries the scene, not the rig, and the
 * cyan stays the holographic accent. Fog runs warm so the distance
 * holds a soft lamplit haze.
 * Throws when WebGL is unavailable — the stage renders its fallback. */

export interface StageRenderer {
  renderer: THREE.WebGLRenderer
  composer: EffectComposer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  dispose: () => void
}

const VignetteShader = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader:
    'uniform sampler2D tDiffuse; varying vec2 vUv;' +
    'void main() { vec4 c = texture2D(tDiffuse, vUv);' +
    ' float d = distance(vUv, vec2(0.5));' +
    ' c.rgb *= smoothstep(0.92, 0.38, d) * 0.22 + 0.78;' +
    ' gl_FragColor = c; }'
}

export function createStageRenderer(canvas: HTMLCanvasElement, palette: AtlasPalette): StageRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  if (renderer.getContext() === null) throw new Error('WebGL unavailable')
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.0

  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(palette.ground.clone().lerp(palette.sun, 0.07), 200, 620)

  // Warm key with soft shadows, tight frustum over the table.
  const key = new THREE.DirectionalLight(palette.sun.clone(), 1.6)
  key.position.set(-45, 70, 25)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -80
  key.shadow.camera.right = 80
  key.shadow.camera.top = 80
  key.shadow.camera.bottom = -80
  key.shadow.camera.near = 10
  key.shadow.camera.far = 220
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.02
  scene.add(key)
  // Violet rim grazing from behind — it must edge-light, never flood.
  const rim = new THREE.DirectionalLight(palette.violet.clone(), 0.25)
  rim.position.set(50, 30, -70)
  scene.add(rim)
  scene.add(new THREE.HemisphereLight(palette.ink.clone().multiplyScalar(0.4), palette.ground.clone(), 0.15))

  // Glassy reflections at low intensity — RoomEnvironment, procedural.
  let envTarget: THREE.WebGLRenderTarget | null = null
  try {
    const pmrem = new THREE.PMREMGenerator(renderer)
    envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04)
    scene.environment = envTarget.texture
    scene.environmentIntensity = 0.15
    pmrem.dispose()
  } catch {
    // Environment is garnish; the key light carries the scene.
  }

  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 1200)

  // One MSAA HalfFloat target for both buffers — setting samples on only
  // renderTarget1 leaves the RenderPass target aliased.
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
  const composer = new EffectComposer(renderer, target)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.55, 0.9)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())
  const vignette = new ShaderPass(VignetteShader)
  composer.addPass(vignette)

  return {
    renderer,
    composer,
    scene,
    camera,
    dispose: () => {
      // composer.dispose frees targets, not passes or the PMREM result.
      for (const pass of composer.passes) {
        const disposable = pass as unknown as { dispose?: () => void }
        if (typeof disposable.dispose === 'function') disposable.dispose()
      }
      const shader = vignette as unknown as {
        material?: THREE.Material
        uniforms?: Record<string, { value?: unknown }>
      }
      shader.material?.dispose()
      envTarget?.dispose()
      composer.dispose()
      renderer.dispose()
    }
  }
}
