import type { AtlasEdgePath } from './atlasLayout'

/* The map's arrows: thin, unlabelled, orthogonal, with small arrowheads
 * pointing from the dependency into the dependent. The critical path draws
 * thicker and brighter at rest; the hovered chain takes the accent colour
 * while the rest of the map steps back (critical edges keep a legibility
 * floor even off-chain). */

const MARKERS = [
  { id: 'atlas-arrow', pathClass: 'moki-atlas-arrowhead', width: 8, height: 7 },
  { id: 'atlas-arrow-critical', pathClass: 'moki-atlas-arrowhead--critical', width: 10, height: 8 },
  { id: 'atlas-arrow-hot', pathClass: 'moki-atlas-arrowhead--hot', width: 9, height: 8 }
] as const

export function AtlasEdges({
  width,
  height,
  edges,
  hotEdges
}: {
  width: number
  height: number
  edges: AtlasEdgePath[]
  hotEdges: Set<string>
}): React.JSX.Element {
  return (
    <svg
      className="moki-atlas-edges"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      data-testid="atlas-edges"
    >
      <defs>
        {MARKERS.map((marker) => (
          <marker
            key={marker.id}
            id={marker.id}
            viewBox="0 0 8 7"
            refX="7"
            refY="3.5"
            markerWidth={marker.width}
            markerHeight={marker.height}
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M0,0 L8,3.5 L0,7 z" className={marker.pathClass} />
          </marker>
        ))}
      </defs>
      {edges.map((edge) => {
        const key = `${edge.from}>${edge.to}`
        const classes = [
          'moki-atlas-edge',
          edge.critical ? 'moki-atlas-edge--critical' : null,
          hotEdges.has(key) ? 'moki-atlas-edge--hot' : null
        ]
          .filter(Boolean)
          .join(' ')
        return <path key={key} d={edge.d} className={classes} data-edge={key} />
      })}
    </svg>
  )
}
