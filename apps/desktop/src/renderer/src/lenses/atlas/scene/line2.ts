import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'

/* Crisp lines: 1px GL lines turn hairline-thin and shimmer at 2x, so
 * outlines, road edges and dashes draw as Line2 at 1.25 CSS px. Width is
 * in screen pixels (worldUnits off); each city owns a registry so
 * resolution tracks its stage and disposal drops every material.
 *
 * Lines are opaque, with their alpha baked over the surface behind them
 * (`base`) — transparent additive segments double up at every joint and
 * bead on round outlines, while baked lines stay one clean stroke. */

export interface LineRegistry {
  materials: Set<LineMaterial>
  /** Surface the lines sit on: the premix target for their opacity. */
  base: THREE.Color | null
}

export function createLineRegistry(base?: THREE.Color): LineRegistry {
  return { materials: new Set(), base: base?.clone() ?? null }
}

export function setLineResolution(reg: LineRegistry, w: number, h: number): void {
  for (const mat of reg.materials) mat.resolution.set(w, h)
}

/** Alpha-over compositing toward the surface behind: the opaque line
 * reads exactly like the old translucent one, minus the joint doubling. */
export function premix(color: THREE.Color, opacity: number, base: THREE.Color): THREE.Color {
  return color.clone().lerp(base, 1 - Math.min(1, Math.max(0, opacity)))
}

export interface FlatLineOptions {
  color: THREE.Color
  opacity: number
  widthPx?: number
  dashed?: boolean
  dashSize?: number
  gapSize?: number
}

export function flatLine(
  reg: LineRegistry,
  points: THREE.Vector3[],
  opts: FlatLineOptions
): Line2 {
  const geo = new LineGeometry()
  geo.setPositions(points.flatMap((p) => [p.x, p.y, p.z]))
  const mat = new LineMaterial({
    color: reg.base !== null ? premix(opts.color, opts.opacity, reg.base) : opts.color.clone(),
    linewidth: opts.widthPx ?? 1.25,
    dashed: opts.dashed ?? false,
    dashScale: 1,
    dashSize: opts.dashSize ?? 1.2,
    gapSize: opts.gapSize ?? 1.6
  })
  reg.materials.add(mat)
  const line = new Line2(geo, mat)
  if (opts.dashed === true) line.computeLineDistances()
  line.frustumCulled = false
  const disposeLine = line.dispose.bind(line)
  line.dispose = (): void => {
    reg.materials.delete(mat)
    mat.dispose()
    disposeLine()
  }
  return line
}
