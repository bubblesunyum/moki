import { Text } from '../../../ui'
import './AtlasHud.css'

/* The header over the stage: the map name top left, a breadcrumb back
 * when zoomed, then one quiet line of totals. Fine type, tabular
 * numbers, no boxes. */

export interface AtlasHudProps {
  title: string
  areaName: string | null
  onBack: () => void
  /** Parts waiting on a decision across the visible scope. */
  decisions: number
  /** Parts moved this week; null when edit times are unknown. */
  movedThisWeek: number | null
  notStarted: number
}

function pluralize(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`
}

export function AtlasHud({
  title,
  areaName,
  onBack,
  decisions,
  movedThisWeek,
  notStarted
}: AtlasHudProps): React.JSX.Element {
  /* Zero items read as noise next to the map, so they drop out entirely —
   * only what waits gets ink, and only the decision count gets amber. */
  const lines: React.JSX.Element[] = []
  if (decisions > 0) {
    lines.push(
      <span key="decisions" className="moki-atlas-hud-total">
        <span className="moki-atlas-hud-number is-decision">{decisions}</span>{' '}
        {decisions === 1 ? 'decision' : 'decisions'} waiting
      </span>
    )
  }
  if (movedThisWeek !== null) {
    if (movedThisWeek > 0) {
      lines.push(
        <span key="moved" className="moki-atlas-hud-total">
          <span className="moki-atlas-hud-number">{pluralize(movedThisWeek, 'part', 'parts')}</span>{' '}
          moved this week
        </span>
      )
    }
  } else {
    lines.push(
      <span key="unknown" className="moki-atlas-hud-unknown">
        edit times unavailable
      </span>
    )
  }
  if (notStarted > 0) {
    lines.push(
      <span key="idle" className="moki-atlas-hud-total">
        <span className="moki-atlas-hud-number">{notStarted}</span> not started
      </span>
    )
  }
  return (
    <div className="moki-atlas-hud" data-testid="atlas-hud">
      <div className="moki-atlas-hud-top">
        {areaName === null ? (
          <Text variant="title" as="span">
            {title}
          </Text>
        ) : (
          <nav className="moki-atlas-hud-crumb" aria-label="Atlas location">
            <button type="button" className="moki-atlas-hud-back" onClick={onBack}>
              <Text variant="title" as="span">
                {title}
              </Text>
            </button>
            <Text variant="small" tone="faint" as="span" aria-hidden="true">
              ›
            </Text>
            <Text variant="title" as="span">
              {areaName}
            </Text>
          </nav>
        )}
      </div>
      {lines.length > 0 && (
        <Text
          variant="small"
          as="p"
          className="moki-atlas-hud-totals"
          data-testid="atlas-hud-totals"
        >
          {lines.flatMap((line, index) =>
            index === 0
              ? [line]
              : [
                  <span key={`sep-${index}`} className="moki-atlas-hud-sep" aria-hidden="true">
                    ·
                  </span>,
                  line
                ]
          )}
        </Text>
      )}
    </div>
  )
}
