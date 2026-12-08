import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildCore, type BuildingCtx } from '../buildings'
import { PLINTH_TOP } from '../layout'
import type { DistrictForm } from '../../atlasAreas'
import type { AtlasBucket } from '../../atlasModel'
import { readPalette } from '../palette'

/* buildCore's contracts with city.ts: group carries userData.buildingId and
 * stands on PLINTH_TOP with its foot at local 0 (the rise scales group y);
 * every material under the group dims through emissiveIntensity or opacity;
 * per-building materials stay per building. */

const FORMS: DistrictForm[] = ['tower', 'cluster', 'factory', 'houses', 'compound']
const BUCKETS: AtlasBucket[] = ['progress', 'parked', 'notStarted', 'done']

function ctxOf(): BuildingCtx {
  return { palette: readPalette(), dimOf: () => 1, dark: new THREE.MeshStandardMaterial() }
}

describe('buildCore', () => {
  it('stands every form and bucket on the plinth with a building id', () => {
    for (const form of FORMS) {
      for (const bucket of BUCKETS) {
        const parent = new THREE.Group()
        const b = {
          id: `core-${form}-${bucket}`,
          bucket,
          blocked: false,
          active: null as boolean | null,
          x: 3,
          z: -2,
          w: 6,
          d: 5,
          h: 20,
          level: bucket === 'notStarted' ? 0 : bucket === 'done' ? 1 : 0.5,
          seed: 0.4
        }
        const built = buildCore(parent, b, ctxOf(), form, 0)
        expect(built.group.userData.buildingId).toBe(b.id)
        expect(built.group.position.y).toBe(PLINTH_TOP)
        expect(built.group.scale.y).toBe(1)
        if (bucket === 'notStarted') {
          expect(built.solid).toBeNull()
        } else {
          expect(built.solid).not.toBeNull()
        }
        // Every material under the group dims through the registry's paths.
        built.group.traverse((node) => {
          const mesh = node as THREE.Mesh
          const mats = mesh.material === undefined ? [] : Array.isArray(mesh.material) ? mesh.material : [mesh.material]
          for (const mat of mats) {
            const dims =
              (typeof (mat as THREE.MeshStandardMaterial).emissiveIntensity === 'number' &&
                (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial === true) ||
              ((mat as THREE.Material).transparent === true && typeof (mat as THREE.Material).opacity === 'number')
            expect(dims, `${form}/${bucket} ${(mat as THREE.Material).type} dims`).toBe(true)
          }
        })
        // Beacon only for waiting buildings, above the massing.
        const beacons: THREE.Object3D[] = []
        built.group.traverse((node) => {
          if ((node.userData as { beacon?: boolean }).beacon === true) beacons.push(node)
        })
        if (bucket === 'parked') {
          expect(beacons.length).toBeGreaterThan(0)
          expect(built.beaconY).toBeGreaterThan(0)
        } else {
          expect(beacons).toHaveLength(0)
        }
      }
    }
  })

  it('centres the waiting beacon on the part, where the leader lands', () => {
    // The dot and strip stand at the building's centre x/z over its peak —
    // the same x/z the callout leader anchors to — never beside the trim.
    const parent = new THREE.Group()
    const b = {
      id: 'beacon-centre',
      bucket: 'parked' as const,
      blocked: false,
      active: true as boolean | null,
      x: 5,
      z: -3,
      w: 7,
      d: 7,
      h: 16,
      level: 0.5,
      seed: 0.97
    }
    const built = buildCore(parent, b, ctxOf(), 'cluster', 0)
    expect(built.beaconY).toBeGreaterThan(b.h)
    const beacons: THREE.Object3D[] = []
    built.group.traverse((node) => {
      if ((node.userData as { beacon?: boolean }).beacon === true) beacons.push(node)
    })
    expect(beacons).toHaveLength(2)
    for (const beacon of beacons) {
      expect(beacon.position.x, 'beacon x at centre').toBeCloseTo(0, 9)
      expect(beacon.position.z, 'beacon z at centre').toBeCloseTo(0, 9)
      expect(beacon.position.y, 'beacon over the peak').toBeGreaterThan(b.h)
    }
  })

  it('keeps per-building materials per building', () => {
    const ctx = ctxOf()
    const mk = (seed: number): THREE.Material[] => {
      const parent = new THREE.Group()
      const built = buildCore(
        parent,
        {
          id: `mat-${seed}`,
          bucket: 'progress',
          blocked: false,
          active: true,
          x: 0,
          z: 0,
          w: 6,
          d: 5,
          h: 20,
          level: 0.5,
          seed
        },
        ctx,
        'tower',
        0
      )
      return built.owned
    }
    const a = mk(0.2)
    const b = mk(0.8)
    for (const mat of a) expect(b.includes(mat)).toBe(false)
  })
})
