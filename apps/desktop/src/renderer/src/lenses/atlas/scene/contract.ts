import type { AtlasBucket } from '../atlasModel'
import type { DistrictForm, RoadTraffic } from '../atlasAreas'

/* The seam between the rendered city and the text that floats over it.
 * The scene knows geometry, light and cameras; the overlay knows words.
 * They meet only here: the lens hands the scene a model and a view, the
 * scene hands back screen anchors. */

export interface SceneBuilding {
  id: string
  bucket: AtlasBucket
  /** Waits on an unfinished part: its light steps back. */
  blocked: boolean
  /** Edited in the last 7 days; null when the source has no edit times. */
  active: boolean | null
}

export interface SceneDistrict {
  name: string
  slug: string
  form: DistrictForm
  bucket: AtlasBucket
  decisionCount: number
  buildings: SceneBuilding[]
}

/** One dependency between parts; light runs from → to. */
export interface SceneLink {
  from: string
  to: string
}

/** One road between districts; light runs from → to. */
export interface SceneRoad {
  key: string
  from: string
  to: string
  critical: boolean
  /** 'trickle' when the source has no edit times. */
  traffic: RoadTraffic | 'trickle'
}

export interface SceneModel {
  districts: SceneDistrict[]
  roads: SceneRoad[]
  links: SceneLink[]
}

/** What the camera frames and what is lit. */
export interface SceneView {
  /** null = the whole city. */
  district: string | null
  /** The open part; the camera leans in on its building. */
  part: string | null
  /** Part ids in the lit dependency chain; null = nothing hovered. */
  chain: ReadonlySet<string> | null
  /** Pixels on the right covered by the detail panel; frame left of it. */
  insetRight: number
}

export interface StageSize {
  w: number
  h: number
}

/** Where a district or building sits on screen, in stage CSS pixels. */
export interface ScreenSilhouette {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface ScreenAnchor {
  /** Top of the building (or the district's tallest): leaders start here. */
  x: number
  y: number
  /** Foot of it on the ground. */
  groundX: number
  groundY: number
  /** False when behind the camera or off stage. */
  visible: boolean
  /** Projected bounds of the w x h x d box, plus beacon air when waiting.
   * Layout prices cards covering other parts' silhouettes; sync keeps a
   * label while any of its silhouette is on stage. */
  silhouette?: ScreenSilhouette
  /** Projected plinth footprint, district anchors only: other districts'
   * cards and parts keep off the platform rim too. */
  plinth?: ScreenSilhouette
}

/** Keyed `district:<name>` and `part:<id>`. */
export type AnchorMap = ReadonlyMap<string, ScreenAnchor>

export const districtKey = (name: string): string => `district:${name}`
export const partKey = (id: string): string => `part:${id}`

/** Live anchors, published every rendered frame. Overlay code moves DOM
 * nodes from this directly — it never goes through React state. */
export interface AnchorFeed {
  current: () => AnchorMap
  subscribe: (listener: (anchors: AnchorMap) => void) => () => void
}

/** Stage size before the host is measured, and under jsdom. */
export const ATLAS_FALLBACK_SIZE: StageSize = { w: 1000, h: 700 }
