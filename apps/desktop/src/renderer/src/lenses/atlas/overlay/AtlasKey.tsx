import { useState } from 'react'
import { IconButton, Text } from '../../../ui'
import './AtlasKey.css'

/* The map key, bottom left: what the city's marks mean. Small inline SVG
 * glyphs drawn to match the scene — solid/outline pair, amber decision
 * mark, hue dots, double critical line, lit-windows mark. One quiet row
 * on a soft glass strip; collapses to an icon button under 900px of
 * stage width. */

export const ATLAS_KEY_COLLAPSE_WIDTH = 900

/* Solid iso block, every face filled. */
function SolidGlyph(): React.JSX.Element {
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true" className="moki-atlas-key-glyph">
      <path d="M9 1.5 16.5 5 9 8.5 1.5 5Z" fill="currentColor" />
      <path d="M1.5 5.6 9 9.1 9 12.6 1.5 9.1Z" fill="currentColor" opacity="0.8" />
      <path d="M16.5 5.6 9 9.1 9 12.6 16.5 9.1Z" fill="currentColor" opacity="0.45" />
    </svg>
  )
}

/* Outline iso block: the hologram half, edges only. */
function OutlineGlyph(): React.JSX.Element {
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true" className="moki-atlas-key-glyph">
      <path d="M9 1.5 16.5 5 9 8.5 1.5 5Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M1.5 5.6 9 9.1 9 12.6 1.5 9.1Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M16.5 5.6 9 9.1 9 12.6 16.5 9.1Z" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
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

/* Lit windows over a traffic line: recent edits read as lights moving. */
function TrafficGlyph(): React.JSX.Element {
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true" className="moki-atlas-key-glyph">
      <rect x="2" y="1.5" width="4" height="4" rx="0.8" fill="currentColor" />
      <rect x="8" y="1.5" width="4" height="4" rx="0.8" fill="currentColor" opacity="0.35" />
      <rect x="14" y="1.5" width="4" height="4" rx="0.8" fill="currentColor" opacity="0.7" />
      <path d="M1 11.5h18" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.75" />
    </svg>
  )
}

/* Status hue dots, reusing the callout pip tokens: in progress, waiting,
 * done. */
function HueDots(): React.JSX.Element {
  return (
    <span className="moki-atlas-key-dots" aria-hidden="true">
      <span className="moki-atlas-pip moki-atlas-pip--progress" />
      <span className="moki-atlas-pip moki-atlas-pip--parked" />
      <span className="moki-atlas-pip moki-atlas-pip--done" />
    </span>
  )
}

function BuiltGlyphs(): React.JSX.Element {
  return (
    <span className="moki-atlas-key-glyphs" aria-hidden="true">
      <SolidGlyph />
      <OutlineGlyph />
    </span>
  )
}

const ENTRIES: Array<{ glyph: () => React.JSX.Element; label: string; testid: string }> = [
  { glyph: BuiltGlyphs, label: 'built · to build', testid: 'atlas-key-built' },
  { glyph: DecisionGlyph, label: 'waiting on a decision', testid: 'atlas-key-decision' },
  { glyph: HueDots, label: 'moving · waiting · done', testid: 'atlas-key-hues' },
  { glyph: CriticalGlyph, label: 'critical path', testid: 'atlas-key-critical' },
  { glyph: TrafficGlyph, label: 'recent edits', testid: 'atlas-key-traffic' }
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
