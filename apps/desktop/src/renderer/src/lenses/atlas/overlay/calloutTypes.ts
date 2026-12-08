import type { AtlasBucket } from '../atlasModel'

/* The words that float over the city. Districts label the whole table;
 * parts label buildings; pips are parts shrunk to their anchor dot when
 * a part is open — only the open part and its direct relations keep full
 * callouts, so faded boxes stop covering buildings. The name returns on
 * hover or focus. */

export type AtlasCalloutItem =
  | {
      kind: 'district'
      key: string
      name: string
      parts: Array<{ id: string; bucket: AtlasBucket }>
      decisionCount: number
      dimmed?: boolean
      chained?: boolean
    }
  | {
      kind: 'part'
      key: string
      id: string
      title: string
      glance: string
      bucket: AtlasBucket
      /** A part waiting on decisions carries the amber mark. */
      waiting: boolean
      dimmed?: boolean
      chained?: boolean
    }
  | {
      kind: 'pip'
      key: string
      id: string
      title: string
      bucket: AtlasBucket
      dimmed?: boolean
      chained?: boolean
    }

export interface CalloutOffset {
  /** Box top-left minus anchor: the live box is `liveAnchor + offset`. */
  dx: number
  dy: number
  w: number
  h: number
}

/** A stage region callouts must stay out of: the HUD, the key, the open
 * panel. Layout treats these as immovable boxes. */
export interface ReservedRect {
  x: number
  y: number
  w: number
  h: number
}
