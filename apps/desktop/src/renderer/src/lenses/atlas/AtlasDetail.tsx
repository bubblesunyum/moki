import { useEffect, useRef } from 'react'
import { Icon, IconButton, QuietButton, Text } from '../../ui'
import { getBridge } from '../../rpc/bridge'
import type { AtlasTile as Tile } from './atlasModel'

/* Zoomed tile detail: name, status, owner, Glance, Up next, then the
 * Now/Left/Source rows and an Open in Notion action. The card grows from
 * the tile (originRect from the lens) with a quick scale-in.
 *
 * Hand-rolled overlay, not ui/Peek: the scrim must stay inside
 * .moki-atlas-view so the map stays visible around the card — the lens
 * zooms into a tile and all the way back out, never leaving the map. */

export function AtlasDetail({
  tile,
  originRect,
  onClose
}: {
  tile: Tile
  /** Tile box in viewport coordinates — the card grows out of it. */
  originRect: { x: number; y: number; w: number; h: number } | null
  onClose: () => void
}): React.JSX.Element {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const originRectRef = useRef(originRect)
  useEffect(() => {
    const card = cardRef.current
    card?.focus()
    /* Grow from the tile: invert the tile→card delta, then play to
     * identity. Transform-only, ~150ms. Anything unmeasurable (tests,
     * no animation engine) keeps the CSS fade. */
    if (card === null || typeof card.animate !== 'function') return
    const overlay = card.parentElement
    const last = card.getBoundingClientRect()
    const start = originRectRef.current
    if (overlay === null || last.width === 0 || start === null || start.w === 0) return
    const base = overlay.getBoundingClientRect()
    const first = { x: base.x + start.x, y: base.y + start.y, w: start.w, h: start.h }
    const scaleX = first.w / last.width
    const scaleY = first.h / last.height
    const dx = first.x + first.w / 2 - (last.x + last.width / 2)
    const dy = first.y + first.h / 2 - (last.y + last.height / 2)
    if (!Number.isFinite(dx + dy + scaleX + scaleY)) return
    card.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`, opacity: 0.35 },
        { transform: 'none', opacity: 1 }
      ],
      { duration: 150, easing: 'ease-out' }
    )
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
