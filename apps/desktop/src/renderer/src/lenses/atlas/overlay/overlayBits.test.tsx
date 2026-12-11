import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AtlasHud } from './AtlasHud'
import { AtlasKey } from './AtlasKey'

afterEach(cleanup)

describe('AtlasHud', () => {
  it('shows the title and one quiet totals line', () => {
    render(
      <AtlasHud
        title="GREATER beta"
        areaName={null}
        onBack={() => undefined}
        decisions={4}
        movedThisWeek={3}
        notStarted={1}
      />
    )
    expect(screen.getByTestId('atlas-hud').textContent).toContain('GREATER beta')
    const totals = screen.getByTestId('atlas-hud-totals')
    expect(totals.textContent).toContain('4 decisions waiting')
    expect(totals.textContent).toContain('3 parts moved this week')
    expect(totals.textContent).toContain('1 not started')
  })

  it('breadcrumbs back when zoomed', () => {
    const onBack = vi.fn()
    render(
      <AtlasHud
        title="GREATER beta"
        areaName="Product"
        onBack={onBack}
        decisions={2}
        movedThisWeek={1}
        notStarted={0}
      />
    )
    expect(screen.getByTestId('atlas-hud').textContent).toContain('Product')
    fireEvent.click(screen.getByRole('button', { name: 'GREATER beta' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('omits zero items instead of printing amber zeroes', () => {
    render(
      <AtlasHud
        title="GREATER beta"
        areaName={null}
        onBack={() => undefined}
        decisions={0}
        movedThisWeek={5}
        notStarted={0}
      />
    )
    const totals = screen.getByTestId('atlas-hud-totals')
    expect(totals.textContent).toBe('5 parts moved this week')
    expect(totals.textContent).not.toContain('decision')
    expect(totals.textContent).not.toContain('not started')
    expect(totals.textContent).not.toContain('·')
  })

  it('hides the totals line when nothing waits anywhere', () => {
    render(
      <AtlasHud
        title="GREATER beta"
        areaName={null}
        onBack={() => undefined}
        decisions={0}
        movedThisWeek={0}
        notStarted={0}
      />
    )
    expect(screen.queryByTestId('atlas-hud-totals')).toBeNull()
    expect(screen.getByTestId('atlas-hud').textContent).toContain('GREATER beta')
  })

  it('says edit times are unavailable when activity is unknown', () => {
    render(
      <AtlasHud
        title="GREATER beta"
        areaName={null}
        onBack={() => undefined}
        decisions={0}
        movedThisWeek={null}
        notStarted={2}
      />
    )
    expect(screen.getByTestId('atlas-hud-totals').textContent).toContain('edit times unavailable')
    expect(screen.getByTestId('atlas-hud-totals').textContent).not.toContain('moved this week')
  })
})

describe('AtlasKey', () => {
  it('renders the entries in one row when wide', () => {
    render(<AtlasKey stageWidth={1200} />)
    const list = screen.getByTestId('atlas-key-list')
    expect(list.textContent).toContain('built · to build')
    expect(list.textContent).toContain('waiting on a decision')
    expect(list.textContent).toContain('moving · waiting · done')
    expect(list.textContent).toContain('critical path')
    expect(list.textContent).toContain('recent edits')
  })

  it('collapses to an icon button under 900px', () => {
    render(<AtlasKey stageWidth={800} />)
    expect(screen.queryByTestId('atlas-key-list')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show map key' }))
    expect(screen.getByTestId('atlas-key-list').textContent).toContain('critical path')
  })
})
