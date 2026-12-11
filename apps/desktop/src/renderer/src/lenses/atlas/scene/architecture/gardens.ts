import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { AtlasPalette } from '../palette'
import { lin } from './facade'
import { rng } from './massing'

/* Living garnish, cut-aware: planters, hanging vines and canopy blobs only
 * ever root below the status cut — a hologram floor has no garden yet. One
 * Dresser per building merges every soil-and-stem box into a single dusty
 * leaf mesh and instances every canopy blob, so each building adds two draw
 * calls (plus a tiny bloom cloud when it earns one). Colours stay dusty
 * leaf with a warm sun crown — never the done mint. Setback detection and
 * planting live in terraces.ts; the green itself lives here. */

export function leafMassMaterial(palette: AtlasPalette): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: lin(palette.leaf).multiplyScalar(0.22),
    roughness: 1,
    metalness: 0
  })
}

export function foliageMaterial(): THREE.MeshStandardMaterial {
  // White base so the per-instance leaf colours land exactly.
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 1, 1), roughness: 1, metalness: 0 })
}

export function bloomMaterial(palette: AtlasPalette): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: lin(palette.amber).multiplyScalar(0.85),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  })
}

interface Box {
  w: number
  h: number
  d: number
  x: number
  y: number
  z: number
  ry?: number
}

interface Spike {
  x: number
  y: number
  z: number
  r: number
  h: number
}

interface SunBox extends Box {
  rz?: number
}

/** Per-building garden collector: boxes in building-local coords (feet y=0). */
export class Dresser {
  private boxes: Box[] = []
  private spikes: Spike[] = []
  private sunlets: SunBox[] = []
  private blobs: Array<{ x: number; y: number; z: number; s: number; top: number; flat: number }> = []
  private zones: Array<{ x: number; z: number; r: number }> = []
  private rand: () => number

  constructor(
    private group: THREE.Group,
    private palette: AtlasPalette,
    private owned: THREE.Material[],
    seed: number
  ) {
    this.rand = rng(seed * 7.77 + 0.31)
  }

  /** Keep the canopy clear around a mast or rotor: beds may root there, but
   * no blob or tree grows into the blades. */
  keep(x: number, z: number, r: number): void {
    this.zones.push({ x, z, r })
  }

  private clearOf(x: number, z: number): boolean {
    return this.zones.every((p) => Math.hypot(x - p.x, z - p.z) > p.r)
  }

  /** Soil rim: a low bed box. The caller sinks it into the terrace. */
  bed(x: number, y: number, z: number, w: number, d: number, h = 0.24, ry?: number): void {
    this.boxes.push({ w, h, d, x, y, z, ry })
  }

  /** Sun-trim: a thin warm rim on a bed lip or a glowing seam under a
   * terrace. Merged into the building's one sun-glass mesh. */
  sun(x: number, y: number, z: number, w: number, d: number, h = 0.04, ry?: number, rz?: number): void {
    this.sunlets.push({ w, h, d, x, y, z, ry, rz })
  }

  /** Cypress form: an upright cone for hedgerow variety. Merged into the
   * leaf mass, so no extra draw call. */
  spike(x: number, y: number, z: number, r: number, h: number): void {
    this.spikes.push({ x, y, z, r, h })
  }

  /** Collected sun-trim for this dresser: the district lays it with
   * addSolarSlabs into the building's one sun mesh. */
  suns(): Array<{ w: number; h: number; d: number; x: number; y: number; z: number; ry?: number; rz?: number }> {
    return this.sunlets
  }

  /** Vine strip hanging down a wall face, top at (x, yTop, z). */
  vine(x: number, yTop: number, z: number, len: number, facing: 'x' | 'z'): void {
    const w = facing === 'x' ? 0.1 : 0.24
    const d = facing === 'x' ? 0.24 : 0.1
    this.boxes.push({ w, h: len, d, x, y: yTop - len / 2, z })
    this.blob(x, yTop + 0.12, z, 0.55, 0.4)
  }

  /** Canopy blob: s ~ radius in units, top 0–1 (sunlit crown). Flat
   * squashes the canopy into a hedge mound. */
  blob(x: number, y: number, z: number, s: number, top = 0.5, flat = 1): void {
    if (!this.clearOf(x, z)) return
    this.blobs.push({ x, y, z, s, top, flat })
  }

  /** A terrace tree: a wider canopy stack rooted on the step, no trunk at this scale. */
  tree(x: number, y: number, z: number, s: number): void {
    if (!this.clearOf(x, z)) return
    const n = 4 + Math.floor(this.rand() * 2)
    for (let k = 0; k < n; k += 1) {
      this.blob(
        x + (this.rand() - 0.5) * s * 0.9,
        y + s * (0.35 + this.rand() * 0.7),
        z + (this.rand() - 0.5) * s * 0.9,
        s * (0.5 + this.rand() * 0.25),
        0.55 + this.rand() * 0.45
      )
    }
  }

  get blobCount(): number {
    return this.blobs.length
  }

  finish(): { blobs: number } {
    if (this.boxes.length > 0 || this.spikes.length > 0) {
      const mat = leafMassMaterial(this.palette)
      this.owned.push(mat)
      const geos = this.boxes.map((b) => {
        const g = new THREE.BoxGeometry(Math.max(0.02, b.w), Math.max(0.02, b.h), Math.max(0.02, b.d))
        if (b.ry !== undefined) g.rotateY(b.ry)
        g.translate(b.x, b.y, b.z)
        return g.toNonIndexed()
      })
      for (const spike of this.spikes) {
        const g = new THREE.ConeGeometry(Math.max(0.05, spike.r), Math.max(0.1, spike.h), 7).toNonIndexed()
        g.translate(spike.x, spike.y + spike.h / 2, spike.z)
        geos.push(g)
      }
      const merged = mergeGeometries(geos, false)
      for (const g of geos) g.dispose()
      if (merged !== null) {
        const mesh = new THREE.Mesh(merged, mat)
        mesh.castShadow = true
        this.group.add(mesh)
      }
    }
    if (this.blobs.length > 0) {
      const mat = foliageMaterial()
      this.owned.push(mat)
      const geo = new THREE.IcosahedronGeometry(0.5, 1)
      const inst = new THREE.InstancedMesh(geo, mat, this.blobs.length)
      const m = new THREE.Matrix4()
      const q = new THREE.Quaternion()
      const up = new THREE.Vector3(0, 1, 0)
      const v = new THREE.Vector3()
      const s = new THREE.Vector3()
      const c = new THREE.Color()
      const leaf = this.palette.leaf
      const sun = this.palette.sun
      this.blobs.forEach((b, i) => {
        v.set(b.x, b.y, b.z)
        q.setFromAxisAngle(up, this.rand() * Math.PI * 2)
        const sc = b.s * (0.85 + this.rand() * 0.3)
        s.set(sc, sc * (0.8 + this.rand() * 0.4) * b.flat, sc)
        m.compose(v, q, s)
        inst.setMatrixAt(i, m)
        // Dusty leaf shade below, warmed toward sun at the crown — brighter
        // than before so it reads on dark, still nowhere near done mint.
        c.copy(lin(leaf).multiplyScalar(0.16 + this.rand() * 0.12))
        c.lerp(lin(sun).multiplyScalar(0.2), b.top * 0.45)
        inst.setColorAt(i, c)
      })
      if (inst.instanceColor !== null) inst.instanceColor.needsUpdate = true
      inst.castShadow = true
      // Honest bounds from the instances onto the base geometry: readers
      // that measure geo bounds (prop clearance) see the real spread, and
      // frustum culling stops using the origin-centred base shell.
      inst.computeBoundingBox()
      inst.computeBoundingSphere()
      if (inst.boundingBox !== null) {
        geo.boundingBox = inst.boundingBox.clone()
        geo.boundingSphere = inst.boundingSphere !== null ? inst.boundingSphere.clone() : null
      }
      this.group.add(inst)
      // Soft bioluminescent points where the planting is lush enough.
      const nBloom = Math.min(6, Math.floor(this.blobs.length / 6))
      if (nBloom > 0) {
        const bmat = bloomMaterial(this.palette)
        this.owned.push(bmat)
        const bgeo = new THREE.SphereGeometry(0.07, 8, 6)
        const binst = new THREE.InstancedMesh(bgeo, bmat, nBloom)
        for (let i = 0; i < nBloom; i += 1) {
          const b = this.blobs[Math.floor(this.rand() * this.blobs.length)]
          m.makeTranslation(b.x, b.y + 0.25, b.z)
          binst.setMatrixAt(i, m)
        }
        binst.computeBoundingBox()
        binst.computeBoundingSphere()
        if (binst.boundingBox !== null) {
          bgeo.boundingBox = binst.boundingBox.clone()
          bgeo.boundingSphere = binst.boundingSphere !== null ? binst.boundingSphere.clone() : null
        }
        this.group.add(binst)
      }
    }
    return { blobs: this.blobs.length }
  }
}

/** Plant a row of district planter boxes: one soil bed with a canopy row
 * each. For plaza strips and colonnade beds outside any building. */
export function dressPlanterRow(
  group: THREE.Group,
  spots: Array<{ x: number; z: number; w: number; d: number }>,
  bedY: number,
  blobY: number,
  palette: AtlasPalette,
  owned: THREE.Material[],
  seed: number
): void {
  if (spots.length === 0) return
  const dresser = new Dresser(group, palette, owned, seed)
  for (const p of spots) {
    dresser.bed(p.x, bedY, p.z, p.w - 0.2, p.d - 0.1, 0.3)
    const n = Math.max(2, Math.floor(p.w / 0.8))
    for (let k = 0; k < n; k += 1) {
      dresser.blob(p.x - p.w / 2 + 0.4 + (k / Math.max(1, n - 1)) * (p.w - 0.8), blobY, p.z, 0.42, 0.6)
    }
  }
  dresser.finish()
}
