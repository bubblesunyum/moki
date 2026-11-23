import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'
import { RpcProvider } from '../../rpc/provider'
import { useDocsRecents } from './useDocsRecents'
import { docsCacheKey } from './docsCache'
import { DOC_FIXTURES } from './fixtures'

const CACHE_KEY = docsCacheKey('drive')

function seedRow(id: string): DocItem {
  return {
    id,
    title: `Seeded ${id}`,
    source: 'drive',
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
    openUrl: `https://drive.google.com/file/d/${id}/view`
  }
}

function setBridge(respond: (method: string, params?: { source?: DocSource }) => Promise<unknown>): void {
  ;(window as unknown as { moki: unknown }).moki = {
    call: (method: string, params?: { source?: DocSource }) => respond(method, params),
    on: () => () => {},
    openExternal: vi.fn().mockResolvedValue(undefined)
  }
}

function Probe(): React.JSX.Element {
  const recents = useDocsRecents('drive')
  return (
    <div data-testid="probe" data-status={recents.status}>
      {recents.items.map((item) => item.id).join(',')}
    </div>
  )
}

function renderProbe(): void {
  render(
    <RpcProvider>
      <Probe />
    </RpcProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { moki?: unknown }).moki
})

describe('useDocsRecents cache', () => {
  it('writes the live rows to a snapshot after a successful fetch', async () => {
    setBridge(() =>
      Promise.resolve({ items: DOC_FIXTURES.drive, unreachable: false, signedOut: false })
    )
    renderProbe()
    await waitFor(() => {
      expect(screen.getByTestId('probe').getAttribute('data-status')).toBe('ready')
    })
    const raw = localStorage.getItem(CACHE_KEY)
    expect(raw).not.toBeNull()
    const snapshot = JSON.parse(raw as string) as { items: DocItem[]; timestamp: number }
    expect(snapshot.items).toEqual(DOC_FIXTURES.drive)
    expect(typeof snapshot.timestamp).toBe('number')
  })

  it('a seeded mount paints rows with no loading state and still refetches', async () => {
    const seeded = [seedRow('seed-1'), seedRow('seed-2')]
    localStorage.setItem(CACHE_KEY, JSON.stringify({ items: seeded, timestamp: Date.now() - 60_000 }))
    let calls = 0
    // The background refetch hangs until released, so the first paint is
    // the assertion: seeded rows, ready, never loading.
    let release!: (value: unknown) => void
    const gate = new Promise<unknown>((resolve) => {
      release = resolve
    })
    setBridge(() => {
      calls += 1
      return gate
    })
    renderProbe()
    const probe = screen.getByTestId('probe')
    expect(probe.getAttribute('data-status')).toBe('ready')
    expect(probe.textContent).toBe('seed-1,seed-2')
    await waitFor(() => {
      expect(calls).toBe(1)
    })
    // The live result then replaces the seed.
    release({ items: DOC_FIXTURES.drive, unreachable: false, signedOut: false })
    await waitFor(() => {
      expect(screen.getByTestId('probe').textContent).toBe(
        DOC_FIXTURES.drive.map((item) => item.id).join(',')
      )
    })
  })

  it('a refetch failure after seeding keeps the seeded rows with the partial notice', async () => {
    const seeded = [seedRow('seed-1')]
    localStorage.setItem(CACHE_KEY, JSON.stringify({ items: seeded, timestamp: Date.now() - 60_000 }))
    setBridge(() => Promise.reject(new Error('down')))
    renderProbe()
    await waitFor(() => {
      expect(screen.getByTestId('probe').getAttribute('data-status')).toBe('partial')
    })
    expect(screen.getByTestId('probe').textContent).toBe('seed-1')
  })

  it('a signed-out result never writes a snapshot and never shows one as rows', async () => {
    const seeded = [seedRow('seed-1')]
    const before = JSON.stringify({ items: seeded, timestamp: 1234 })
    localStorage.setItem(CACHE_KEY, before)
    setBridge(() => Promise.resolve({ items: [], unreachable: false, signedOut: true }))
    renderProbe()
    await waitFor(() => {
      expect(screen.getByTestId('probe').getAttribute('data-status')).toBe('signed-out')
    })
    expect(screen.getByTestId('probe').textContent).toBe('')
    expect(localStorage.getItem(CACHE_KEY)).toBe(before)
  })

  it('an unreachable empty slice writes nothing', async () => {
    setBridge(() => Promise.resolve({ items: [], unreachable: true, signedOut: false }))
    renderProbe()
    await waitFor(() => {
      expect(screen.getByTestId('probe').getAttribute('data-status')).toBe('unreachable')
    })
    expect(localStorage.getItem(CACHE_KEY)).toBeNull()
  })

  it('no bridge means fixtures and no cache traffic', () => {
    const seeded = [seedRow('seed-1')]
    localStorage.setItem(CACHE_KEY, JSON.stringify({ items: seeded, timestamp: Date.now() }))
    renderProbe()
    const probe = screen.getByTestId('probe')
    expect(probe.getAttribute('data-status')).toBe('ready')
    expect(probe.textContent).toBe(DOC_FIXTURES.drive.map((item) => item.id).join(','))
  })
})
