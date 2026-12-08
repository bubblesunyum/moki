import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { buildAtlasTiles } from '../atlasModel'
import { ATLAS_FIXTURES } from '../atlasFixtures'
import { GREATER_BETA } from '../sources'
import { ATLAS_PANEL_WIDTH, AtlasPanel, parseOwnerNames, splitLeftLines } from './AtlasPanel'

afterEach(cleanup)

const TILES = buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA)
const byId = new Map(TILES.map((tile) => [tile.id, tile]))
const VOUCHING = '41e27adf-afd7-818b-b90e-dffb6fed36c2'
const PRODUCT = '41e27adf-afd7-81d4-ace0-e8b8ff9e9110'

function renderPanel(tileId = VOUCHING): { onClose: ReturnType<typeof vi.fn>; onOpenPart: ReturnType<typeof vi.fn> } {
  const tile = byId.get(tileId) as NonNullable<ReturnType<typeof byId.get>>
  const waitsOn = tile.depIds.map((id) => byId.get(id)).filter((t) => t !== undefined)
  const unblocks = tile.dependentIds.map((id) => byId.get(id)).filter((t) => t !== undefined)
  const onClose = vi.fn()
  const onOpenPart = vi.fn()
  render(
    <AtlasPanel
      tile={tile}
      waitsOn={waitsOn}
      unblocks={unblocks}
      areaName="Product"
      onClose={onClose}
      onOpenPart={onOpenPart}
    />
  )
  return { onClose, onOpenPart }
}

describe('AtlasPanel', () => {
  it('exports a panel width that includes the margin', () => {
    expect(ATLAS_PANEL_WIDTH).toBe(372)
  })

  it('renders header, lead line, track, deps, record and footer in order', () => {
    renderPanel(PRODUCT)
    /* Header: status pip + word, title, owners. */
    expect(screen.getByTestId('atlas-panel-card').getAttribute('aria-label')).toBe('Product flows')
    expect(screen.getByTestId('atlas-panel-card').textContent).toContain('Nearly ready')
    expect(screen.getByTestId('atlas-panel-owners').textContent).toContain('bubbles')
    expect(screen.getByTestId('atlas-panel-owners').textContent).toContain('Aish')
    /* Up next is the lead line. */
    expect(screen.getByTestId('atlas-panel-next').textContent).toContain('Draw the check-out flow')
    /* 5-step track with the current step reachable by title. */
    expect(screen.getByTestId('atlas-panel-track').textContent).toBeDefined()
    /* Dependency navigation. */
    expect(screen.getByTestId('atlas-panel-waits')).toBeDefined()
    expect(screen.getByTestId('atlas-panel-unblocks')).toBeDefined()
    /* Record. */
    expect(screen.getByTestId('atlas-panel-now').textContent).toContain('65 screens')
    expect(screen.getByTestId('atlas-panel-left').textContent).toContain('waits on the vouching call')
    expect(screen.getByTestId('atlas-panel-source').textContent).toContain('Figma beta v3')
    expect(screen.getByTestId('atlas-panel-notion').textContent).toContain('Open in Notion')

    /* Order: most useful first. */
    const sequence = [
      'atlas-panel-next',
      'atlas-panel-track',
      'atlas-panel-waits',
      'atlas-panel-unblocks',
      'atlas-panel-now',
      'atlas-panel-left',
      'atlas-panel-source',
      'atlas-panel-notion'
    ]
    let prev: HTMLElement | null = null
    for (const id of sequence) {
      const el = screen.getAllByTestId(id)[0] as HTMLElement
      if (prev !== null) {
        expect(
          (prev.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          `${prev.dataset.testid} comes before ${id}`
        ).toBe(true)
      }
      prev = el
    }
  })

  it('navigates dependency rows to the other part', () => {
    const { onOpenPart } = renderPanel(PRODUCT)
    const waits = screen.getByTestId('atlas-panel-waits')
    const firstRow = waits.querySelector('button')
    expect(firstRow).not.toBeNull()
    fireEvent.click(firstRow as HTMLElement)
    expect(onOpenPart).toHaveBeenCalledTimes(1)
    expect(typeof onOpenPart.mock.calls[0][0]).toBe('string')
  })

  it('omits empty dependency groups', () => {
    renderPanel(VOUCHING)
    /* Vouching waits on nothing but unblocks Product flows. */
    expect(screen.queryByTestId('atlas-panel-waits')).toBeNull()
    expect(screen.getByTestId('atlas-panel-unblocks')).toBeDefined()
  })

  it('splits Left into separate lines at sentence ends', () => {
    renderPanel(VOUCHING)
    const left = screen.getByTestId('atlas-panel-left')
    const lines = left.querySelectorAll('p')
    expect(lines.length).toBeGreaterThan(1)
    for (const line of [...lines]) {
      expect(line.textContent?.trim()).not.toBe('')
    }
  })

  it('shows the waiting track at its stage position in amber, hollow after', () => {
    renderPanel(VOUCHING)
    const track = screen.getByTestId('atlas-panel-track')
    expect(track.className).toContain('is-waiting')
    expect(track.querySelectorAll('.is-current')).toHaveLength(0)
    expect(track.getAttribute('aria-label')).toContain('Waiting on decisions')
    /* Parked waits at the halfway mark, like buildLevel: three filled,
     * two hollow. */
    const dots = track.querySelectorAll('.moki-atlas-panel-dot')
    expect(dots).toHaveLength(5)
    expect(track.querySelectorAll('.is-lit')).toHaveLength(3)
    expect(dots[3].className).not.toContain('is-lit')
    expect(dots[4].className).not.toContain('is-lit')
  })

  it('fills the track up to its stage for settled parts', () => {
    renderPanel(PRODUCT)
    const track = screen.getByTestId('atlas-panel-track')
    expect(track.className).not.toContain('is-waiting')
    /* Nearly ready is step four of five: four filled, one hollow. */
    expect(track.querySelectorAll('.is-lit')).toHaveLength(4)
    expect(track.querySelectorAll('.is-current')).toHaveLength(1)
  })

  it('shows a lone Team as the people icon, not a person avatar', () => {
    renderPanel(VOUCHING)
    const owners = screen.getByTestId('atlas-panel-owners')
    expect(owners.textContent).toContain('Team')
    expect(owners.querySelector('.moki-avatar')).toBeNull()
    expect(owners.querySelector('svg')).not.toBeNull()
  })

  it('closes on Escape and focuses the dialog on open', () => {
    const { onClose } = renderPanel(VOUCHING)
    expect(document.activeElement?.getAttribute('data-testid')).toBe('atlas-panel-card')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('opens the row url in Notion', () => {
    const openExternal = vi.fn().mockResolvedValue(undefined)
    ;(window as unknown as { moki: unknown }).moki = {
      call: () => Promise.reject(new Error('unexpected')),
      on: () => () => {},
      openExternal
    }
    try {
      renderPanel(VOUCHING)
      fireEvent.click(screen.getByTestId('atlas-panel-notion'))
      expect(openExternal).toHaveBeenCalledWith(
        'https://app.notion.com/41e27adfafd7818bb90edffb6fed36c2'
      )
    } finally {
      delete (window as unknown as { moki?: unknown }).moki
    }
  })
})

describe('parseOwnerNames', () => {
  it('splits on commas, ampersands and parentheses', () => {
    expect(parseOwnerNames('bubbles, Aish')).toEqual(['bubbles', 'Aish'])
    expect(parseOwnerNames("Engineering (Aufstin's team)")).toEqual([
      'Engineering',
      "Aufstin's team"
    ])
    expect(parseOwnerNames('Team')).toEqual(['Team'])
    expect(parseOwnerNames('Clayton, with the lawyer')).toEqual(['Clayton', 'with the lawyer'])
    expect(parseOwnerNames('A & B')).toEqual(['A', 'B'])
  })
})

describe('splitLeftLines', () => {
  it('splits sentences onto their own lines', () => {
    const lines = splitLeftLines('First thing. Second thing! Third? Fourth')
    expect(lines).toEqual(['First thing.', 'Second thing!', 'Third?', 'Fourth'])
  })
})
