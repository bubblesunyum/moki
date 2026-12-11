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
import { disposeObjectTree, disposeShared } from './material'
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
  /** Null for district-level meshes: plinth, terrace, arcology props. */
  id: string | null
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
  const holders: Array<{ holder: THREE.Group; district: string }> = []

  // Roads first: lanes land on the plinth rims, and the terrace hedges
  // break where they arrive.
  const roadNetwork: RoadNetwork = buildRoads(city, model.roads, layouts, palette, reduced)
  disposers.push(() => roadNetwork.dispose())
  const landings = roadNetwork.samples.flatMap((s) => [s.points[0], s.points[s.points.length - 1]])

  for (const layout of layouts) {
    const holder = new THREE.Group()
    holder.position.set(layout.center.x, 0, layout.center.z)
    holders.push({ holder, district: layout.name })
    city.add(holder)
    // The plinth lives in the holder at the district's place; its top
    // face lands on PLINTH_TOP (see ground.ts).
    const local = landings.map((p) => ({ x: p.x - layout.center.x, z: p.z - layout.center.z }))
    const plinth = buildPlinth(holder, layout.form, layout.halfW, layout.halfD, districtGlow(palette, layout.bucket), layout.name, palette, ground.lines, local)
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

  // Dim registry, generic over district content: building groups dim by
  // part id, district-level meshes (plinth, terrace planting, arcology
  // props) dim by district. Builders hand over full strength; the first
  // frame already sits at the built view's dim.
  const dims: DimEntry[] = []
  const register = (district: string, id: string | null, child: THREE.Object3D): void => {
    const mesh = child as THREE.Mesh
    if (mesh.isMesh !== true && (child as THREE.LineSegments).isLineSegments !== true) return
    if ((child.userData as { noDim?: boolean }).noDim === true) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const initial = dimFor(builtView, district, id) || 1
    for (const mat of materials) {
      if (mat === null || mat === undefined) continue
      if (mat === (darkBase as THREE.Material) || mat === (hitMat as THREE.Material)) continue
      const m = mat as DimEntry['mat']
      const pulse = (child.userData as { beacon?: boolean }).beacon === true
      if (typeof m.emissiveIntensity === 'number' && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial === true) {
        dims.push({ district, id, mat: m, base: m.emissiveIntensity, level: initial * m.emissiveIntensity, kind: 'emissive', pulse })
      } else if (m.transparent === true && typeof m.opacity === 'number') {
        dims.push({ district, id, mat: m, base: m.opacity, level: initial * m.opacity, kind: 'opacity', pulse })
      }
    }
  }
  for (const entry of holders) {
    entry.holder.traverse((child) => {
      if (child === entry.holder) return
      // Nearest building scope above the mesh, if any.
      let scope: THREE.Object3D | null = child
      let buildingId: string | null = null
      while (scope !== null && scope !== entry.holder) {
        const bid = (scope.userData as { buildingId?: string }).buildingId
        if (bid !== undefined) { buildingId = bid; break }
        scope = scope.parent
      }
      register(buildingId !== null ? (districtOf.get(buildingId) ?? entry.district) : entry.district, buildingId, child)
    })
  }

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
      ground.tickAir(isReduced ? 0 : t)
    },
    dispose: () => {
      roadNetwork.dispose()
      linkNetwork.dispose()
      scene.remove(city)
      scene.remove(ground.group)
      const skips = new Set<THREE.Material>([darkBase as THREE.Material, hitMat as THREE.Material])
      disposeObjectTree(city, skips)
      disposeObjectTree(ground.group)
      darkBase.dispose()
      hitMat.dispose()
      for (const dispose of disposers) dispose()
      disposeShared()
    }
  }
}
