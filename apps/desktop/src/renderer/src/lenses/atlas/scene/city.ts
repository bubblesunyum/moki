import * as THREE from 'three'
import type { SceneModel, SceneView } from './contract'
import type { DistrictLayout, PlacedBuilding } from './layout'
import type { AtlasPalette } from './palette'
import { buildGround, buildPlinth, districtGlow, type GroundHandle } from './ground'
import type { BuildingCtx } from './buildings'
import { buildTower } from './districts/tower'
import { buildCluster } from './districts/cluster'
import { buildFactory } from './districts/factory'
import { buildHouses } from './districts/houses'
import { buildCompound } from './districts/compound'
import { buildRoads, type RoadNetwork } from './roads'
import { buildLinks, type LinkNetwork } from './links'
import { setLineResolution } from './line2'
import { buildFabric } from './fabric'
import { clearPrismCache } from './districts/houses'
import { disposeShared } from './material'
import { PLINTH_TOP } from './layout'

/* City construction: ground, plinths, the five architectures, roads,
 * links, fabric and hit masses — plus the dim registry and the once-only
 * rise. The stage owns the camera and the loop; the city owns everything
 * the loop animates. */

type Builder = (parent: THREE.Group, layout: DistrictLayout, ctx: BuildingCtx, owned: THREE.Material[]) => void

const BUILDERS: Record<string, Builder> = {
  tower: buildTower,
  cluster: buildCluster,
  factory: buildFactory,
  houses: buildHouses,
  compound: buildCompound
}

/** Light goal for one building: unfocused districts and off-chain parts step back. */
export function dimFor(view: SceneView, district: string, id: string | null): number {
  if (view.chain !== null && id !== null && !view.chain.has(id)) return 0.45
  if (view.district === null) return 1
  return district === view.district ? 1 : 0.25
}

export interface DimEntry {
  district: string
  id: string
  mat: THREE.Material & { emissiveIntensity?: number; opacity?: number }
  /** Built value at full strength — builders never bake dim in. */
  base: number
  /** Current lerped level (base × dim), before the beacon pulse. */
  level: number
  kind: 'emissive' | 'opacity'
  pulse: boolean
}

export interface BuiltCity {
  group: THREE.Group
  pickables: THREE.Object3D[]
  byId: Map<string, PlacedBuilding>
  setLinks: (view: SceneView) => void
  /** Rim back-fade follows the camera. */
  setCamXZ: (x: number, z: number) => void
  /** Crisp-line resolution tracks the stage size. */
  setPixelSize: (w: number, h: number) => void
  /** Rise, dim, traffic and pulses for one frame. */
  update: (dt: number, t: number, view: SceneView, reduced: boolean) => void
  dispose: () => void
}

interface Riser {
  group: THREE.Group
  delay: number
}

export function buildCity(opts: {
  scene: THREE.Scene
  model: SceneModel
  layouts: DistrictLayout[]
  palette: AtlasPalette
  view: SceneView
  reduced: boolean
  allowRise: boolean
  onRiseComplete: () => void
}): BuiltCity {
  const { scene, model, layouts, palette, reduced } = opts
  const builtView = opts.view
  const city = new THREE.Group()
  scene.add(city)
  const disposers: Array<() => void> = []
  const darkBase = new THREE.MeshStandardMaterial({
    color: palette.ground.clone().multiplyScalar(0.6),
    roughness: 0.5,
    metalness: 0.4
  })

  const byId = new Map(layouts.flatMap((l) => l.buildings.map((b) => [b.id, b] as const)))
  const districtOf = new Map(layouts.flatMap((l) => l.buildings.map((b) => [b.id, l.name] as const)))
  const dimOf = (district: string) => (id: string): number => dimFor(builtView, district, id)

  // Registration crosses: plinth-edge points snapped to the survey grid.
  const crosses = layouts.flatMap((l, li) =>
    [0.3, 2.4].map((turn) => {
      const a = turn + li * 1.1
      const x = Math.round((l.center.x + Math.cos(a) * (l.radius + 4)) / 2) * 2
      const z = Math.round((l.center.z + Math.sin(a) * (l.radius + 4)) / 2) * 2
      return { x, z }
    })
  )
  const ground: GroundHandle = buildGround(scene, palette, layouts, crosses)
  const pickables: THREE.Object3D[] = []

  for (const layout of layouts) {
    const holder = new THREE.Group()
    holder.position.set(layout.center.x, 0, layout.center.z)
    city.add(holder)
    // The plinth lives in the holder at the district's place; its top
    // face lands on PLINTH_TOP (see ground.ts).
    const plinth = buildPlinth(holder, layout.form, layout.halfW, layout.halfD, districtGlow(palette, layout.bucket), layout.name, palette, ground.lines)
    pickables.push(plinth)
    const ctx: BuildingCtx = { palette, dark: darkBase, dimOf: dimOf(layout.name) }
    const owned: THREE.Material[] = []
    disposers.push(() => {
      for (const mat of owned) mat.dispose()
    })
    // District content stands on the plinth top, not at grade.
    const at = new THREE.Group()
    at.position.set(-layout.center.x, PLINTH_TOP, -layout.center.z)
    holder.add(at)
    const build = BUILDERS[layout.form] ?? buildCluster
    build(at, layout, ctx, owned)
  }

  const roadNetwork: RoadNetwork = buildRoads(city, model.roads, layouts, palette, reduced)
  disposers.push(() => roadNetwork.dispose())
  const linkNetwork: LinkNetwork = buildLinks(city, palette)
  disposers.push(() => linkNetwork.dispose())
  buildFabric(city, palette, layouts, roadNetwork.samples)

  // Hit masses: invisible boxes per building, standing on the plinth top.
  const hitMat = new THREE.MeshBasicMaterial({ visible: false })
  for (const layout of layouts) {
    for (const b of layout.buildings) {
      const hit = new THREE.Mesh(new THREE.BoxGeometry(b.w + 1.5, b.h + 3, b.d + 1.5), hitMat)
      hit.position.set(b.x, PLINTH_TOP + (b.h + 3) / 2, b.z)
      hit.userData = { partId: b.id }
      city.add(hit)
      pickables.push(hit)
    }
  }

  // Dim registry: builders hand over materials at full strength; the
  // registry records the built value and applies dimFor itself — level
  // starts at the built view's dim, so the first frame already sits.
  const dims: DimEntry[] = []
  city.traverse((node) => {
    const group = node as THREE.Group
    const buildingId = (group.userData as { buildingId?: string }).buildingId
    if (buildingId === undefined || !(group instanceof THREE.Group)) return
    const district = districtOf.get(buildingId) ?? ''
    const initial = dimFor(builtView, district, buildingId) || 1
    group.traverse((child) => {
      const mesh = child as THREE.Mesh
      if (mesh.isMesh !== true && (child as THREE.LineSegments).isLineSegments !== true) return
      if ((child.userData as { noDim?: boolean }).noDim === true) return
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mat of materials) {
        if (mat === null || mat === undefined) continue
        if (mat === (darkBase as THREE.Material) || mat === (hitMat as THREE.Material)) continue
        const m = mat as DimEntry['mat']
        const pulse = (child.userData as { beacon?: boolean }).beacon === true
        if (typeof m.emissiveIntensity === 'number' && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial === true) {
          dims.push({ district, id: buildingId, mat: m, base: m.emissiveIntensity, level: initial * m.emissiveIntensity, kind: 'emissive', pulse })
        } else if (m.transparent === true && typeof m.opacity === 'number') {
          dims.push({ district, id: buildingId, mat: m, base: m.opacity, level: initial * m.opacity, kind: 'opacity', pulse })
        }
      }
    })
  })

  // Rise: buildings grow once from the ground, staggered from the centre.
  let risers: Riser[] = []
  if (!reduced && opts.allowRise) {
    const groups: THREE.Group[] = []
    city.traverse((node) => {
      if (node instanceof THREE.Group && (node.userData as { buildingId?: string }).buildingId !== undefined) {
        groups.push(node)
      }
    })
    let maxDist = 1
    const dists = groups.map((group) => {
      const world = new THREE.Vector3()
      group.getWorldPosition(world)
      const dist = Math.hypot(world.x, world.z)
      maxDist = Math.max(maxDist, dist)
      return dist
    })
    risers = groups.map((group, i) => {
      group.scale.y = 0.001
      return { group, delay: (dists[i] / maxDist) * 0.6 }
    })
  }

  const setLinks = (view: SceneView): void => {
    linkNetwork.set(
      model.links,
      byId,
      (id) => {
        if (view.chain !== null && view.chain.size > 0) return view.chain.has(id)
        if (view.district === null) return false
        return districtOf.get(id) === view.district
      }
    )
  }

  return {
    group: city,
    pickables,
    byId,
    setLinks,
    setCamXZ: (x, z) => ground.setCamXZ(x, z),
    setPixelSize: (w, h) => {
      setLineResolution(ground.lines, w, h)
      setLineResolution(roadNetwork.lines, w, h)
    },
    update: (dt, t, view, isReduced) => {
      if (risers.length > 0) {
        let done = true
        for (const riser of risers) {
          const p = Math.min(1, Math.max(0, (t - riser.delay) / 1.2))
          riser.group.scale.y = p <= 0 ? 0.001 : 1 - (1 - p) * (1 - p) * (1 - p)
          if (p < 1) done = false
        }
        if (done) {
          risers = []
          opts.onRiseComplete()
        }
      }
      for (const entry of dims) {
        const target = dimFor(view, entry.district, entry.id)
        const mat = entry.mat
        // The pulse writes level × pulse each frame — never into the
        // lerped level itself, so it cannot compound.
        entry.level += (target * entry.base - entry.level) * Math.min(1, dt * 5)
        if (entry.kind === 'emissive' && typeof mat.emissiveIntensity === 'number') {
          mat.emissiveIntensity = entry.pulse && !isReduced ? entry.level * (0.85 + 0.15 * Math.sin(t * 2.4)) : entry.level
        } else if (entry.kind === 'opacity' && typeof mat.opacity === 'number') {
          mat.opacity = entry.pulse && !isReduced ? Math.min(1, entry.level * (0.6 + 0.4 * Math.sin(t * 2.4))) : entry.level
        }
      }
      roadNetwork.update(dt, isReduced ? 0 : t)
      linkNetwork.update(isReduced ? 0 : t)
    },
    dispose: () => {
      roadNetwork.dispose()
      linkNetwork.dispose()
      scene.remove(city)
      scene.remove(ground.group)
      const sweep = (root: THREE.Object3D): void => {
        root.traverse((node) => {
          // Line2 carries its own dispose (untracks resolution + material).
          const line = node as unknown as { isLine2?: boolean; dispose?: () => void }
          if (line.isLine2 === true && typeof line.dispose === 'function') {
            line.dispose()
            return
          }
          const mesh = node as THREE.Mesh
          if (mesh.isMesh === true || (node as THREE.LineSegments).isLineSegments === true) {
            const geo = mesh.geometry as THREE.BufferGeometry | undefined
            if (geo !== undefined) geo.dispose()
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
            for (const mat of materials) {
              if (mat !== null && mat !== undefined && mat !== (darkBase as unknown as THREE.Material) && mat !== (hitMat as unknown as THREE.Material)) {
                ;(mat as THREE.Material).dispose()
              }
            }
          }
        })
      }
      sweep(city)
      sweep(ground.group)
      darkBase.dispose()
      hitMat.dispose()
      for (const dispose of disposers) dispose()
      disposeShared()
      clearPrismCache()
    }
  }
}
