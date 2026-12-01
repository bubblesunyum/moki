import type { CSSProperties } from 'react'
import { Icon, Text } from '../../ui'
import type { AtlasTile as Tile } from './atlasModel'
import type { AtlasTileRect } from './atlasLayout'

/* One map tile: status-tinted card, name over two lines, Glance one-liner,
 * "next" line, owner initial. Nothing else. A tile is a native button, so
 * Enter zooms and it tabs in column order. */

export function AtlasTile({
  tile,
  rect,
  chained = false,
  onSelect,
  onHover,
  registerTileButton
}: {
  tile: Tile
  rect: AtlasTileRect
  chained?: boolean
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  registerTileButton: (id: string, el: HTMLButtonElement | null) => void
}): React.JSX.Element {
  const style: CSSProperties = { left: rect.x, top: rect.y, width: rect.w, height: rect.h }
  const classes = [
    'moki-atlas-tile',
    `moki-atlas-tile--${tile.bucket}`,
    tile.blocked ? 'moki-atlas-tile--blocked' : null,
    chained ? 'is-chain' : null
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type="button"
      className={classes}
      style={style}
      data-testid={`atlas-tile-${tile.id}`}
      data-bucket={tile.bucket}
      ref={(el) => registerTileButton(tile.id, el)}
      onClick={() => onSelect(tile.id)}
      onMouseEnter={() => onHover(tile.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(tile.id)}
      onBlur={() => onHover(null)}
    >
      <Text variant="control-selected" as="span" className="moki-atlas-name">
        {tile.title}
      </Text>
      {tile.glance !== '' && (
        <Text variant="small" as="span" tone="muted" className="moki-atlas-glance">
          {tile.glance}
        </Text>
      )}
      {tile.next !== '' && (
        <span className="moki-atlas-next">
          <Icon name="skip-forward" size={10} aria-hidden="true" />
          <Text variant="small" as="span" tone="faint" className="moki-atlas-next-text">
            {tile.next}
          </Text>
        </span>
      )}
      {tile.ownerInitial !== '' && (
        <Text
          variant="small"
          tone="muted"
          as="span"
          className="moki-atlas-owner"
          aria-hidden="true"
          title={tile.owner}
        >
          {tile.ownerInitial}
        </Text>
      )}
    </button>
  )
}

/* The destination every sink points into: a marker, not a row, so it is
 * a plain div — nothing to zoom. */
export function AtlasLaunchTile({
  rect,
  launchLabel
}: {
  rect: AtlasTileRect
  launchLabel: string
}): React.JSX.Element {
  const style: CSSProperties = { left: rect.x, top: rect.y, width: rect.w, height: rect.h }
  return (
    <div className="moki-atlas-tile moki-atlas-launch" style={style} data-testid="atlas-launch">
      <Icon name="map" size={16} aria-hidden="true" />
      <Text variant="control-selected" as="span" className="moki-atlas-launch-label">
        {launchLabel}
      </Text>
    </div>
  )
}
