import { useEffect, useRef } from 'react'
import { Avatar, Icon, IconButton, Text } from '../../../ui'
import { getBridge } from '../../../rpc/bridge'
import type { AtlasBucket, AtlasTile } from '../atlasModel'
import './AtlasPanel.css'

/* The part detail: docked to the right edge of the stage, full height
 * minus margins, never covering the map centre. Information order is
 * deliberate — Up next first, then the status track, then dependencies,
 * then the record (Now / Left / Source), with Notion last. Focus moves
 * in on open and returns on close; Escape stays in the lens. */

/** Panel width plus its margin, so the camera can frame left of it. */
export const ATLAS_PANEL_WIDTH = 372
const PANEL_BODY_WIDTH = 360

const STATUS_STEPS = ['Not started', 'Early', 'In progress', 'Nearly ready', 'Done'] as const

/* Where each bucket sits on the five-step track: parked waits at the
 * halfway mark, exactly like `buildLevel` in scene/layout.ts (0.5). */
const STEP_BUCKET: Record<AtlasBucket, number> = {
  notStarted: 0,
  early: 1,
  progress: 2,
  nearly: 3,
  done: 4,
  parked: 2
}

/* "bubbles, Aish" → two owners; "Engineering (Aufstin's team)" → the team
 * inside the parens as well as the org outside; "Team" stays one owner. */
export function parseOwnerNames(owner: string): string[] {
  return owner
    .replace(/[()]/g, ',')
    .split(/[,&]/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

/* "Team", "Engineering" and "Aufstin's team" are groups, not people: they
 * get the people icon instead of a personal avatar. */
export function isTeamOwner(name: string): boolean {
  return /\bteam$|^engineering$/i.test(name.trim())
}

/* One sentence per line so Left scans as a checklist of open things.
 * Nothing here is editable, so these are plain lines, not checkboxes. */
export function splitLeftLines(value: string): string[] {
  const lines = value
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return lines.length === 0 ? [value.trim()].filter((part) => part !== '') : lines
}

function detailValue(tile: AtlasTile, label: string): string {
  return tile.detail.find((field) => field.label === label)?.value ?? ''
}

export interface AtlasPanelProps {
  tile: AtlasTile
  waitsOn: AtlasTile[]
  unblocks: AtlasTile[]
  areaName: string
  onClose: () => void
  onOpenPart: (id: string) => void
}

function DependencyRows({
  label,
  tiles,
  testid,
  onOpenPart
}: {
  label: string
  tiles: AtlasTile[]
  testid: string
  onOpenPart: (id: string) => void
}): React.JSX.Element | null {
  if (tiles.length === 0) return null
  return (
    <section className="moki-atlas-panel-group" data-testid={testid}>
      <h3 className="lens-small tone-faint moki-atlas-panel-heading">{label}</h3>
      <ul className="moki-atlas-panel-deps">
        {tiles.map((tile) => (
          <li key={tile.id}>
            <button
              type="button"
              className="moki-atlas-panel-dep"
              onClick={() => onOpenPart(tile.id)}
              aria-label={`Open ${tile.title}`}
              data-testid={`${testid}-row-${tile.id}`}
            >
              <span
                className={`moki-atlas-pip moki-atlas-pip--${tile.bucket}`}
                aria-hidden="true"
              />
              <Text variant="control" tone="muted" as="span" className="moki-atlas-panel-dep-name">
                {tile.title}
              </Text>
              <Icon name="chevron-right" size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function AtlasPanel({
  tile,
  waitsOn,
  unblocks,
  areaName,
  onClose,
  onOpenPart
}: AtlasPanelProps): React.JSX.Element {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const returnFocus = useRef<Element | null>(null)
  const statusWord = tile.statusLabel === '' ? 'status unknown' : tile.statusLabel
  const owners = parseOwnerNames(tile.owner)
  const now = detailValue(tile, 'Now')
  const left = detailValue(tile, 'Left')
  const source = detailValue(tile, 'Source')
  const leftLines = left === '' ? [] : splitLeftLines(left)
  const litStep = STEP_BUCKET[tile.bucket]
  const waiting = tile.bucket === 'parked'

  /* Focus in on open, back to the lens on close. */
  useEffect(() => {
    returnFocus.current = document.activeElement
    dialogRef.current?.focus()
    return () => {
      const target = returnFocus.current
      if (target !== null && typeof (target as HTMLElement).focus === 'function') {
        ;(target as HTMLElement).focus()
      }
    }
  }, [])

  /* Escape closes the panel but stays in the lens. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  function openInNotion(): void {
    if (tile.url !== '') getBridge()?.openExternal(tile.url).catch(() => undefined)
  }

  return (
    <div className="moki-atlas-panel" data-testid="atlas-panel" style={{ width: PANEL_BODY_WIDTH }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="false"
        aria-label={tile.title}
        tabIndex={-1}
        className="moki-atlas-panel-card"
        data-testid="atlas-panel-card"
      >
        <header className="moki-atlas-panel-head">
          <span className="moki-atlas-panel-status">
            <span
              className={`moki-atlas-pip moki-atlas-pip--${tile.bucket}${waiting ? ' is-waiting' : ''}`}
              aria-hidden="true"
            />
            <Text variant="small" tone="muted" as="span">
              {statusWord}
            </Text>
          </span>
          <IconButton icon="x" label="Close detail" size="sm" onClick={onClose} />
        </header>
        <div className="moki-atlas-panel-scroll">
        <h2 className="lens-title moki-atlas-panel-title">{tile.title}</h2>
        {areaName !== '' && (
          <Text variant="small" tone="faint" as="p" className="moki-atlas-panel-area">
            {areaName}
          </Text>
        )}
        {owners.length > 0 && (
          <ul className="moki-atlas-panel-owners" data-testid="atlas-panel-owners">
            {owners.map((name) => (
              <li key={name} className="moki-atlas-panel-owner">
                {isTeamOwner(name) ? (
                  <Icon name="people" size={16} aria-hidden="true" />
                ) : (
                  <Avatar name={name} size={20} />
                )}
                <Text variant="small" tone="muted" as="span">
                  {name}
                </Text>
              </li>
            ))}
          </ul>
        )}
        {tile.next !== '' && (
          <>
            <Text variant="small" tone="faint" as="p" className="moki-atlas-panel-next-label">
              Up next
            </Text>
            <Text variant="body" as="p" className="moki-atlas-panel-next" data-testid="atlas-panel-next">
              {tile.next}
            </Text>
          </>
        )}
        <div
          className={`moki-atlas-panel-track${waiting ? ' is-waiting' : ''}`}
          data-testid="atlas-panel-track"
          role="img"
          aria-label={waiting ? `Status track: ${statusWord}` : `Status: ${STATUS_STEPS[litStep]}`}
        >
          {STATUS_STEPS.map((step, index) => (
            <span key={step} className="moki-atlas-panel-step" title={step}>
              <span
                className={[
                  'moki-atlas-panel-dot',
                  index <= litStep ? 'is-lit' : null,
                  !waiting && litStep === index ? 'is-current' : null
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
              {index < STATUS_STEPS.length - 1 && <span className="moki-atlas-panel-link" />}
            </span>
          ))}
        </div>
        <DependencyRows
          label="Waits on"
          tiles={waitsOn}
          testid="atlas-panel-waits"
          onOpenPart={onOpenPart}
        />
        <DependencyRows
          label="Unblocks"
          tiles={unblocks}
          testid="atlas-panel-unblocks"
          onOpenPart={onOpenPart}
        />
        {now !== '' && (
          <section className="moki-atlas-panel-group" data-testid="atlas-panel-now">
            <h3 className="lens-small tone-faint moki-atlas-panel-heading">Now</h3>
            <Text variant="text" as="p" className="moki-atlas-panel-body">
              {now}
            </Text>
          </section>
        )}
        {leftLines.length > 0 && (
          <section className="moki-atlas-panel-group" data-testid="atlas-panel-left">
            <h3 className="lens-small tone-faint moki-atlas-panel-heading">Left</h3>
            <div className="moki-atlas-panel-left-lines">
              {leftLines.map((line, index) => (
                <Text
                  key={`${index}-${line.slice(0, 24)}`}
                  variant="text"
                  as="p"
                  className="moki-atlas-panel-body"
                >
                  {line}
                </Text>
              ))}
            </div>
          </section>
        )}
        {source !== '' && (
          <section className="moki-atlas-panel-group" data-testid="atlas-panel-source">
            <h3 className="lens-small tone-faint moki-atlas-panel-heading">Source</h3>
            <Text variant="text" tone="faint" as="p" className="moki-atlas-panel-body">
              {source}
            </Text>
          </section>
        )}
        </div>
        <footer className="moki-atlas-panel-foot">
          <button
            type="button"
            className="moki-atlas-panel-notion"
            onClick={openInNotion}
            disabled={tile.url === ''}
            data-testid="atlas-panel-notion"
          >
            <Icon name="external-link" size={14} aria-hidden="true" />
            <Text variant="control" as="span">
              Open in Notion
            </Text>
          </button>
        </footer>
      </div>
    </div>
  )
}
