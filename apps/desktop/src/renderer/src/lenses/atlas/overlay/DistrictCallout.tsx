import { Text } from '../../../ui'
import type { AtlasCalloutItem, CalloutOffset } from './calloutTypes'

/* One district box: its name plus the glanceable row — status pips for
 * every part, then the decision count (or done / not started). The layout
 * hands down the exact painted size, so the leader meets the box edge. */

export function districtAccessibleName(
  name: string,
  partCount: number,
  decisionCount: number,
  allDone: boolean,
  noneStarted: boolean
): string {
  const parts = `${partCount} part${partCount === 1 ? '' : 's'}`
  if (decisionCount === 1) return `${name}, ${parts}, 1 decision`
  if (decisionCount > 1) return `${name}, ${parts}, ${decisionCount} decisions`
  if (allDone) return `${name}, ${parts}, done`
  if (noneStarted) return `${name}, ${parts}, not started`
  return `${name}, ${parts}`
}

export function DistrictCallout({
  item,
  offset,
  onOpen,
  onHover,
  onFocusVisible
}: {
  item: Extract<AtlasCalloutItem, { kind: 'district' }>
  offset: CalloutOffset
  onOpen: (item: AtlasCalloutItem) => void
  onHover?: (item: AtlasCalloutItem | null) => void
  onFocusVisible?: (target: Element) => void
}): React.JSX.Element {
  const allDone = item.parts.length > 0 && item.parts.every((part) => part.bucket === 'done')
  const noneStarted =
    item.parts.length > 0 && item.parts.every((part) => part.bucket === 'notStarted')
  return (
    <button
      type="button"
      className="moki-atlas-callout-box moki-atlas-callout-district"
      style={{ width: offset.w, height: offset.h }}
      onClick={() => onOpen(item)}
      onMouseEnter={() => onHover?.(item)}
      onMouseLeave={() => onHover?.(null)}
      onFocus={(event) => onFocusVisible?.(event.currentTarget)}
      onBlur={() => onHover?.(null)}
      aria-label={districtAccessibleName(item.name, item.parts.length, item.decisionCount, allDone, noneStarted)}
      data-testid={`atlas-callout-${item.key}-button`}
    >
      <Text variant="title" as="span" className="moki-atlas-callout-name">
        {item.name}
      </Text>
      <span className="moki-atlas-callout-sub">
        <span className="moki-atlas-pips" aria-hidden="true">
          {item.parts.map((part) => (
            <span key={part.id} className={`moki-atlas-pip moki-atlas-pip--${part.bucket}`} />
          ))}
        </span>
        {item.decisionCount > 0 ? (
          <Text variant="control-selected" as="span" className="moki-atlas-decisions">
            {item.decisionCount} decision{item.decisionCount === 1 ? '' : 's'}
          </Text>
        ) : allDone ? (
          <Text variant="small" as="span" className="moki-atlas-state-word">
            done
          </Text>
        ) : noneStarted ? (
          <Text variant="small" as="span" className="moki-atlas-state-word">
            not started
          </Text>
        ) : null}
      </span>
    </button>
  )
}
