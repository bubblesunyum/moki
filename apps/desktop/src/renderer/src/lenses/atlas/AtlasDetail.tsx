import { useEffect, useRef } from 'react'
import { Icon, IconButton, QuietButton, Text } from '../../ui'
import { getBridge } from '../../rpc/bridge'
import type { AtlasTile as Tile } from './atlasModel'

/* One part's detail: status, owner, Glance, Up next, then the Now / Left /
 * Source rows and an Open in Notion action. A glass card with a glow edge
 * over the table — Escape, outside or back returns to the area. */

export function AtlasDetail({
  tile,
  onClose
}: {
  tile: Tile
  onClose: () => void
}): React.JSX.Element {
  const cardRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    cardRef.current?.focus()
  }, [])

  function openInNotion(): void {
    if (tile.url !== '') getBridge()?.openExternal(tile.url).catch(() => undefined)
  }

  return (
    <div
      className="moki-atlas-detail"
      data-testid="atlas-detail"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-label={tile.title}
        tabIndex={-1}
        className="moki-atlas-detail-card"
        data-testid="atlas-detail-card"
      >
        <div className="moki-atlas-detail-top">
          <IconButton icon="chevron-left" label="Back to map" size="sm" onClick={onClose} />
        </div>
        <div className="moki-atlas-detail-head">
          <span className={`moki-atlas-dot moki-atlas-dot--${tile.bucket}`} aria-hidden="true" />
          <Text variant="title" as="span" className="moki-atlas-detail-title">
            {tile.title}
          </Text>
        </div>
        <Text variant="small" tone="muted" as="p" className="moki-atlas-detail-meta">
          {[tile.statusLabel, tile.owner].filter((part) => part !== '').join(' · ')}
        </Text>
        {tile.glance !== '' && (
          <div className="moki-atlas-detail-row">
            <Text variant="small" tone="faint" as="span" className="moki-atlas-detail-label">
              Glance
            </Text>
            <Text variant="text" as="p" className="moki-atlas-detail-value">
              {tile.glance}
            </Text>
          </div>
        )}
        {tile.next !== '' && (
          <div className="moki-atlas-detail-row">
            <Text variant="small" tone="faint" as="span" className="moki-atlas-detail-label">
              Up next
            </Text>
            <Text variant="text" as="p" className="moki-atlas-detail-value">
              {tile.next}
            </Text>
          </div>
        )}
        {tile.detail.map((field) => (
          <div key={field.label} className="moki-atlas-detail-row">
            <Text variant="small" tone="faint" as="span" className="moki-atlas-detail-label">
              {field.label}
            </Text>
            <Text variant="text" as="p" className="moki-atlas-detail-value">
              {field.value}
            </Text>
          </div>
        ))}
        <div className="moki-atlas-detail-actions">
          <QuietButton type="button" onClick={openInNotion} disabled={tile.url === ''}>
            <span className="moki-atlas-open">
              <Icon name="external-link" size={14} aria-hidden="true" />
              Open in Notion
            </span>
          </QuietButton>
        </div>
      </div>
    </div>
  )
}
