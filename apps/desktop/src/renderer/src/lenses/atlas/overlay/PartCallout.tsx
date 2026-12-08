import { Text } from '../../../ui'
import type { AtlasBucket } from '../atlasModel'
import type { AtlasCalloutItem, CalloutOffset } from './calloutTypes'

/* One part box: its status pip, title and glance line. Waiting parts
 * carry the amber mark. A pip is the same part shrunk to its anchor dot
 * when another part is open — the name returns on hover or focus. */

const BUCKET_STATUS_WORD: Record<AtlasBucket, string> = {
  early: 'early',
  progress: 'in progress',
  nearly: 'nearly ready',
  parked: 'waiting on decisions',
  notStarted: 'not started',
  done: 'done'
}

export function partAccessibleName(title: string, statusWord: string, glance: string): string {
  const status = statusWord === '' ? 'status unknown' : statusWord
  return glance === '' ? `${title}, ${status}` : `${title}, ${status}, ${glance}`
}

export function PartCallout({
  item,
  offset,
  onOpen,
  onHover,
  onFocusVisible
}: {
  item: Extract<AtlasCalloutItem, { kind: 'part' }>
  offset: CalloutOffset
  onOpen: (item: AtlasCalloutItem) => void
  onHover?: (item: AtlasCalloutItem | null) => void
  onFocusVisible?: (target: Element) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`moki-atlas-callout-box moki-atlas-callout-part${item.waiting ? ' is-waiting' : ''}`}
      style={{ width: offset.w, height: offset.h }}
      onClick={() => onOpen(item)}
      onMouseEnter={() => onHover?.(item)}
      onMouseLeave={() => onHover?.(null)}
      onFocus={(event) => onFocusVisible?.(event.currentTarget)}
      onBlur={() => onHover?.(null)}
      aria-label={partAccessibleName(item.title, BUCKET_STATUS_WORD[item.bucket], item.glance)}
      data-testid={`atlas-callout-${item.key}-button`}
    >
      <span
        className={`moki-atlas-pip moki-atlas-pip--${item.bucket}${item.waiting ? ' is-waiting' : ''}`}
        aria-hidden="true"
      />
      <span className="moki-atlas-callout-texts">
        <Text
          variant="control-selected"
          as="span"
          className="moki-atlas-callout-name moki-atlas-callout-name--part"
        >
          {item.title}
        </Text>
        {item.glance !== '' && (
          <Text variant="small" as="span" className="moki-atlas-callout-glance" title={item.glance}>
            {item.glance}
          </Text>
        )}
      </span>
    </button>
  )
}

export function PipCallout({
  item,
  offset,
  onOpen,
  onHover,
  onFocusVisible
}: {
  item: AtlasCalloutItem
  offset: CalloutOffset
  onOpen: (item: AtlasCalloutItem) => void
  onHover?: (item: AtlasCalloutItem | null) => void
  onFocusVisible?: (target: Element) => void
}): React.JSX.Element {
  /* Overflow pips arrive as full parts; only the dot paints. */
  const dot =
    item.kind === 'district'
      ? { key: item.key, id: item.key, title: item.name, bucket: 'progress' as AtlasBucket }
      : { key: item.key, id: item.id, title: item.title, bucket: item.bucket }
  return (
    <button
      type="button"
      className={`moki-atlas-pip moki-atlas-callout-pip moki-atlas-pip--${dot.bucket}${dot.bucket === 'parked' ? ' is-waiting' : ''}`}
      style={{ width: offset.w, height: offset.h }}
      data-name={dot.title}
      onClick={() => onOpen(item)}
      onMouseEnter={() => onHover?.(item)}
      onMouseLeave={() => onHover?.(null)}
      onFocus={(event) => onFocusVisible?.(event.currentTarget)}
      onBlur={() => onHover?.(null)}
      aria-label={dot.title}
      data-testid={`atlas-callout-${dot.key}-button`}
    />
  )
}
