import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { disposeObjectTree } from './material'

/* The city sweep frees everything a build allocates: geometry, material
 * textures (every *Map slot) and materials, Line2 registrations, Points
 * clouds, and InstancedMesh instance buffers. */

describe('disposeObjectTree', () => {
  it('frees geometry, textures, materials, points and instances', () => {
    const root = new THREE.Group()
    const flags = { geo: 0, map: 0, mat: 0, inst: 0, pointsGeo: 0 }
    const geo = new THREE.BoxGeometry(1, 1, 1)
    const origGeo = geo.dispose.bind(geo)
    geo.dispose = () => {
      flags.geo += 1
      origGeo()
    }
    const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
    tex.dispose = () => {
      flags.map += 1
    }
    const mat = new THREE.MeshBasicMaterial({ map: tex })
    const origMat = mat.dispose.bind(mat)
    mat.dispose = () => {
      flags.mat += 1
      origMat()
    }
    root.add(new THREE.Mesh(geo, mat))

    const pgeo = new THREE.BufferGeometry()
    pgeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
    const origPoints = pgeo.dispose.bind(pgeo)
    pgeo.dispose = () => {
      flags.pointsGeo += 1
      origPoints()
    }
    root.add(new THREE.Points(pgeo, new THREE.PointsMaterial()))

    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 2)
    const origInst = inst.dispose.bind(inst)
    inst.dispose = () => {
      flags.inst += 1
      origInst()
    }
    root.add(inst)

    disposeObjectTree(root)
    expect(flags).toEqual({ geo: 1, map: 1, mat: 1, inst: 1, pointsGeo: 1 })
  })

  it('leaves skipped materials alone', () => {
    const root = new THREE.Group()
    let freed = 0
    const kept = new THREE.MeshBasicMaterial()
    const mat = new THREE.MeshBasicMaterial()
    const orig = mat.dispose.bind(mat)
    mat.dispose = () => {
      freed += 1
      orig()
    }
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), kept))
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat))
    disposeObjectTree(root, new Set([kept]))
    expect(freed).toBe(1)
    kept.dispose()
  })
})
