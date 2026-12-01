import type {
  AtlasAreaGraph,
  AtlasPoint,
  DistrictForm,
  RoadTraffic
} from './atlasAreas'
import { districtForm, roadTrafficLevel } from './atlasAreas'
import type { AtlasBucket, AtlasTile } from './atlasModel'

/* The city on the board: one 3D district per area with its own form, and
 * glowing roads between districts wherever a part depends on a part in
 * another. One building per part, coloured by status bucket, height ∝
 * progress; parked parts carry a slow amber beacon, blocked ones read
 * darker. Traffic particles flow dependency → dependent, busier where
 * the two districts were edited recently. Everything here lives tilted
 * on the plane — text floats above it in the label overlay. */

const BUILDING_HEIGHT: Record<AtlasBucket, number> = {
  done: 62,
  nearly: 53,
  progress: 42,
  early: 31,
  parked: 36,
  notStarted: 14
}

export interface BuildingSlot {
  tile: AtlasTile
  /** Plane-% offset from the district centre. */
  dx: number
  dy: number
  /** Footprint and height in px. */
  w: number
  d: number
  h: number
  /** Houses get a roof cap. */
  roof: boolean
}

const HOUSE_SCATTER: Array<{ dx: number; dy: number }> = [
  { dx: -2.6, dy: -1.6 },
  { dx: 2.4, dy: -1.2 },
  { dx: -0.6, dy: 1.8 },
  { dx: 3.0, dy: 1.6 },
  { dx: -3.2, dy: 0.8 },
  { dx: 0.8, dy: -2.2 }
]

/* Where each part's building stands around its district centre, shaped
 * by the district's form. Pure layout — the lens reuses it for label
 * and road anchors. Roomy spreads the district out for the zoomed view
 * so every building (and its floating dossier) has space. */
export function buildingSlots(
  form: DistrictForm,
  tiles: AtlasTile[],
  roomy = false
): BuildingSlot[] {
  const spread = roomy ? 2.2 : 1
  const ordered = [...tiles].sort(
    (a, b) => BUILDING_HEIGHT[b.bucket] - BUILDING_HEIGHT[a.bucket] || a.order - b.order
  )
  switch (form) {
    case 'tower': {
      return ordered.map((tile, index) => {
        const base = BUILDING_HEIGHT[tile.bucket]
        return {
          tile,
          dx: ((index - (ordered.length - 1) / 2) * 3.4 * spread),
          dy: (index % 2 === 0 ? -1.4 : 1.4) * spread,
          w: 38,
          d: 38,
          h: index === 0 ? Math.round(base * 1.3) : base,
          roof: false
        }
      })
    }
    case 'factory': {
      return ordered.map((tile, index) => ({
        tile,
        dx: (index - (ordered.length - 1) / 2) * 5.4 * spread,
        dy: 0,
        w: 68,
        d: 38,
        h: Math.max(17, Math.round(BUILDING_HEIGHT[tile.bucket] * 0.55)),
        roof: false
      }))
    }
    case 'houses': {
      return ordered.map((tile, index) => {
        const spot = HOUSE_SCATTER[index % HOUSE_SCATTER.length]
        return {
          tile,
          dx: spot.dx * spread,
          dy: spot.dy * spread,
          w: 28,
          d: 28,
          h: BUILDING_HEIGHT[tile.bucket],
          roof: true
        }
      })
    }
    case 'compound': {
      return ordered.map((tile, index) => ({
        tile,
        dx: (ordered.length === 1 ? 0 : index - (ordered.length - 1) / 2) * 5.2 * spread,
        dy: 0,
        w: 32,
        d: 32,
        h: BUILDING_HEIGHT[tile.bucket],
        roof: false
      }))
    }
    case 'cluster':
    default: {
      const rows = Math.max(1, Math.ceil(ordered.length / 3))
      return ordered.map((tile, index) => ({
        tile,
        dx: ((index % 3) - 1) * 3.4 * spread,
        dy: ((Math.floor(index / 3) - (rows - 1) / 2) * 3.2) * spread,
        w: 36,
        d: 36,
        h: BUILDING_HEIGHT[tile.bucket],
        roof: false
      }))
    }
  }
}

function Building({
  tile,
  pos,
  slot,
  chained,
  dimmed,
  far,
  onSelect,
  onHover
}: {
  tile: AtlasTile
  pos: AtlasPoint
  slot: BuildingSlot
  chained: boolean
  dimmed: boolean
  far: boolean
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}): React.JSX.Element {
  const classes = [
    'city-building',
    `city-building--${tile.bucket}`,
    tile.blocked ? 'is-blocked' : null,
    chained ? 'is-chain' : null,
    dimmed ? 'is-dim' : null,
    far ? 'is-far' : null
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type="button"
      className={classes}
      style={
        {
          left: `${pos.x}%`,
          top: `${pos.y}%`,
          ['--w' as string]: `${slot.w}px`,
          ['--d' as string]: `${slot.d}px`,
          ['--h' as string]: `${slot.h}px`
        } as React.CSSProperties
      }
      data-testid={`atlas-building-${tile.id}`}
      data-bucket={tile.bucket}
      aria-label={tile.title}
      onClick={() => onSelect(tile.id)}
      onMouseEnter={() => onHover(tile.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(tile.id)}
      onBlur={() => onHover(null)}
    >
      <span className="city-box" aria-hidden="true">
        <span className="city-face city-top" />
        <span className="city-face city-south" />
        <span className="city-face city-east" />
        {slot.roof && <span className="city-roof" />}
        {tile.bucket === 'parked' && <span className="city-beacon" />}
      </span>
    </button>
  )
}

export interface RoadSpec {
  key: string
  d: string
  critical: boolean
  hot: boolean
  dashed: boolean
  traffic: RoadTraffic | 'trickle'
}

const TRAFFIC_PARTICLES: Record<RoadSpec['traffic'], { count: number; dur: number }> = {
  still: { count: 0, dur: 0 },
  steady: { count: 2, dur: 7 },
  busy: { count: 5, dur: 3.5 },
  trickle: { count: 1, dur: 10 }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function arcD(from: AtlasPoint, to: AtlasPoint): string {
  const mx = (from.x + to.x) / 2
  const my = (from.y + to.y) / 2 - 9
  return `M${round1(from.x)} ${round1(from.y)} Q${round1(mx)} ${round1(my)} ${round1(to.x)} ${round1(to.y)}`
}

function lineD(from: AtlasPoint, to: AtlasPoint): string {
  return `M${round1(from.x)} ${round1(from.y)} L${round1(to.x)} ${round1(to.y)}`
}

export function CityRoads({ roads }: { roads: RoadSpec[] }): React.JSX.Element {
  return (
    <svg
      className="city-roads"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="atlas-roads"
    >
      {roads.map((road) => {
        const particles = TRAFFIC_PARTICLES[road.traffic]
        const classes = [
          'city-road',
          `city-road--${road.traffic}`,
          road.critical ? 'is-critical' : null,
          road.hot ? 'is-hot' : null,
          road.dashed ? 'is-dashed' : null
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <g key={road.key}>
            <path
              d={road.d}
              className={classes}
              data-edge={road.key}
              vectorEffect="non-scaling-stroke"
            />
            {Array.from({ length: particles.count }, (_, index) => (
              <circle
                key={index}
                className="city-particle"
                r={0.5}
                data-road={road.key}
                aria-hidden="true"
              >
                <animateMotion
                  dur={`${particles.dur}s`}
                  begin={`${(-(index * particles.dur) / particles.count).toFixed(1)}s`}
                  repeatCount="indefinite"
                  path={road.d}
                />
              </circle>
            ))}
          </g>
        )
      })}
    </svg>
  )
}

export function AtlasCity({
  graph,
  positions,
  activeName,
  chain,
  chainAreas,
  activityKnown,
  onOpenDistrict,
  onSelectTile,
  onHoverTile
}: {
  graph: AtlasAreaGraph
  positions: Map<string, AtlasPoint>
  activeName: string | null
  chain: Set<string> | null
  chainAreas: Set<string> | null
  activityKnown: boolean
  onOpenDistrict: (name: string) => void
  onSelectTile: (id: string) => void
  onHoverTile: (id: string | null) => void
}): React.JSX.Element {
  const byName = new Map(graph.areas.map((area) => [area.name, area]))
  const active = activeName === null ? null : (byName.get(activeName) ?? null)

  /* District slabs: clickable on the board, textless — names float above. */
  const districts = graph.areas.map((area) => {
    const pos = positions.get(area.name) ?? { x: 50, y: 50 }
    const form = districtForm(area.name)
    const dimmed = active !== null && area.name !== active.name
    const classes = [
      'city-district',
      `city-district--${form}`,
      `city-district--${area.bucket}`,
      dimmed ? 'is-dim' : null,
      chainAreas?.has(area.name) ? 'is-chain' : null
    ]
      .filter(Boolean)
      .join(' ')
    return (
      <button
        key={area.name}
        type="button"
        className={classes}
        style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
        data-testid={`atlas-district-${area.slug}`}
        data-bucket={area.bucket}
        aria-label={`${area.name}, ${area.statusWord}`}
        onClick={() => onOpenDistrict(area.name)}
      >
        <span className="city-slab" aria-hidden="true" />
      </button>
    )
  })

  /* Buildings: every part stands on the board, clickable through. */
  const buildings: React.JSX.Element[] = []
  const anchors = new Map<string, AtlasPoint>()
  for (const area of graph.areas) {
    const centre = positions.get(area.name) ?? { x: 50, y: 50 }
    const form = districtForm(area.name)
    const roomy = active !== null && active.name === area.name
    for (const slot of buildingSlots(form, area.tiles, roomy)) {
      const pos = { x: centre.x + slot.dx, y: centre.y + slot.dy }
      anchors.set(slot.tile.id, pos)
      const chained = chain?.has(slot.tile.id) ?? false
      const far = active !== null && active.name !== area.name
      const dimmed = chain !== null && !chained
      buildings.push(
        <Building
          key={slot.tile.id}
          tile={slot.tile}
          pos={pos}
          slot={slot}
          chained={chained}
          dimmed={dimmed}
          far={far}
          onSelect={(id) => {
            onOpenDistrict(area.name)
            onSelectTile(id)
          }}
          onHover={onHoverTile}
        />
      )
    }
  }

  /* Roads: district pairs on the table; part pairs inside the open district. */
  const roads: RoadSpec[] = []
  if (active === null) {
    for (const edge of graph.edges) {
      const from = positions.get(edge.from)
      const to = positions.get(edge.to)
      if (from === undefined || to === undefined) continue
      const key = `${edge.from}>${edge.to}`
      const fromArea = byName.get(edge.from)
      const toArea = byName.get(edge.to)
      const activeParts = (fromArea?.activeCount ?? 0) + (toArea?.activeCount ?? 0)
      roads.push({
        key,
        d: arcD(from, to),
        critical: graph.criticalEdges.includes(key),
        hot: chainAreas !== null && chainAreas.has(edge.from) && chainAreas.has(edge.to),
        dashed: false,
        traffic: activityKnown ? roadTrafficLevel(activeParts) : 'trickle'
      })
    }
  } else {
    const inDistrict = new Set(active.tiles.map((tile) => tile.id))
    for (const tile of active.tiles) {
      const from = anchors.get(tile.id)
      if (from === undefined) continue
      for (const dep of tile.depIds) {
        const to = anchors.get(dep)
        if (to === undefined) continue
        if (inDistrict.has(dep)) {
          roads.push({
            key: `${dep}>${tile.id}`,
            d: lineD(to, from),
            critical: false,
            hot: chain !== null && chain.has(dep) && chain.has(tile.id),
            dashed: false,
            traffic: activityKnown
              ? active.activeCount > 0
                ? 'steady'
                : 'still'
              : 'trickle'
          })
        } else {
          /* Cross-district dependency: a dashed stub toward that
           * district's centre, which floats its own label. */
          const target = positions.get(
            graph.areas.find((area) => area.tiles.some((part) => part.id === dep))?.name ?? ''
          )
          if (target === undefined) continue
          const dx = target.x - from.x
          const dy = target.y - from.y
          const dist = Math.hypot(dx, dy) || 1
          const end = { x: from.x + (dx / dist) * 9, y: from.y + (dy / dist) * 9 }
          roads.push({
            key: `${tile.id}~${dep}`,
            d: lineD(from, end),
            critical: false,
            hot: false,
            dashed: true,
            traffic: 'still'
          })
        }
      }
    }
  }

  return (
    <>
      {districts}
      <CityRoads roads={roads} />
      {buildings}
    </>
  )
}
