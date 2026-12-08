import { useState } from 'react'
import { IconButton, Text } from '../../../ui'
import './AtlasKey.css'

/* The map key, bottom left: what the city's marks mean. Small inline SVG
 * glyphs drawn to match the scene — hologram block, amber decision mark,
 * double critical line, edit streak. Collapses to an icon button under
 * 900px of stage width. */

export const ATLAS_KEY_COLLAPSE_WIDTH = 900

/* An isometric block: the upper diamond reads as hologram outline, the
 * two lower faces sit solid. Everything stays inside the viewBox. */
function BuiltGlyph(): React.JSX.Element {
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true" className="moki-atlas-key-glyph">
      <path d="M9 1.5 16.5 5 9 8.5 1.5 5Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M1.5 5.6 9 9.1 9 12.6 1.5 9.1Z" fill="currentColor" />
      <path d="M16.5 5.6 9 9.1 9 12.6 16.5 9.1Z" fill="currentColor" opacity="0.55" />
    </svg>
  )
}

function DecisionGlyph(): React.JSX.Element {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true" className="moki-atlas-key-glyph is-amber">
      <circle cx="6" cy="4" r="3" fill="currentColor" />
      <path d="M6 7v6" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

function CriticalGlyph(): React.JSX.Element {
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true" className="moki-atlas-key-glyph">
      <path d="M1 5h18" stroke="currentColor" strokeWidth="1.4" />
      <path d="M1 9h18" stroke="currentColor" strokeWidth="1.4" opacity="0.7" />
    </svg>
  )
}

function StreakGlyph(): React.JSX.Element {
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true" className="moki-atlas-key-glyph">
      <circle cx="15" cy="7" r="2.4" fill="currentColor" />
      <path d="M1 4.5h8M1 7h6M1 9.5h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.75" />
    </svg>
  )
}

const ENTRIES: Array<{ glyph: () => React.JSX.Element; label: string; testid: string }> = [
  { glyph: BuiltGlyph, label: 'built so far', testid: 'atlas-key-built' },
  { glyph: DecisionGlyph, label: 'waiting on a decision', testid: 'atlas-key-decision' },
  { glyph: CriticalGlyph, label: 'critical path', testid: 'atlas-key-critical' },
  { glyph: StreakGlyph, label: 'recent edits', testid: 'atlas-key-streak' }
]

export function AtlasKey({ stageWidth }: { stageWidth: number }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  if (stageWidth < ATLAS_KEY_COLLAPSE_WIDTH) {
    return (
      <div className="moki-atlas-key is-collapsed" data-testid="atlas-key">
        <IconButton
          icon="info"
          label={open ? 'Hide map key' : 'Show map key'}
          size="sm"
          onClick={() => setOpen((value) => !value)}
        />
        {open && (
          <ul className="moki-atlas-key-list is-open" data-testid="atlas-key-list">
            {ENTRIES.map((entry) => (
              <li key={entry.testid} className="moki-atlas-key-item" data-testid={entry.testid}>
                <entry.glyph />
                <Text variant="small" as="span">
                  {entry.label}
                </Text>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }
  return (
    <div className="moki-atlas-key" data-testid="atlas-key">
      <ul className="moki-atlas-key-list" data-testid="atlas-key-list">
        {ENTRIES.map((entry) => (
          <li key={entry.testid} className="moki-atlas-key-item" data-testid={entry.testid}>
            <entry.glyph />
            <Text variant="small" as="span">
              {entry.label}
            </Text>
          </li>
        ))}
      </ul>
    </div>
  )
}
