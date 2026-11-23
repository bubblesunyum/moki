import { describe, expect, it, vi } from 'vitest'
import { GUEST_POOL_CAP, activatePoolEntry } from './guestPool'

interface Entry {
  origin: string
  src: string
}

function entry(origin: string, src = `${origin}/doc`): Entry {
  return { origin, src }
}

function origins(entries: Entry[]): string[] {
  return entries.map((e) => e.origin)
}

describe('guestPool', () => {
  it('mounts fresh on an empty pool', () => {
    const made = entry('https://a.example.com')
    const transition = activatePoolEntry([], (e) => e.origin, 'https://a.example.com', () => made)
    expect(transition).not.toBeNull()
    expect(transition?.fresh).toBe(true)
    expect(transition?.entries).toEqual([made])
  })

  it('returns null without calling make when the key is already front', () => {
    const make = vi.fn(() => entry('https://a.example.com'))
    const existing = [entry('https://a.example.com'), entry('https://b.example.com')]
    expect(activatePoolEntry(existing, (e) => e.origin, 'https://a.example.com', make)).toBeNull()
    expect(make).not.toHaveBeenCalled()
  })

  it('moves a deeper hit to the front, keeping the rest in order', () => {
    const pooled = [entry('https://a.example.com'), entry('https://b.example.com'), entry('https://c.example.com')]
    const make = vi.fn(() => entry('https://c.example.com'))
    const transition = activatePoolEntry(pooled, (e) => e.origin, 'https://c.example.com', make)
    expect(make).not.toHaveBeenCalled()
    expect(transition?.fresh).toBe(false)
    expect(origins(transition?.entries ?? [])).toEqual([
      'https://c.example.com',
      'https://a.example.com',
      'https://b.example.com'
    ])
    // The hit entry is reused, not re-created — the guest keeps its state.
    expect(transition?.entries[0]).toBe(pooled[2])
    expect(transition?.entries[1]).toBe(pooled[0])
  })

  it('prepends a miss and keeps LRU order', () => {
    const pooled = [entry('https://b.example.com'), entry('https://a.example.com')]
    const transition = activatePoolEntry(pooled, (e) => e.origin, 'https://c.example.com', () =>
      entry('https://c.example.com')
    )
    expect(transition?.fresh).toBe(true)
    expect(origins(transition?.entries ?? [])).toEqual([
      'https://c.example.com',
      'https://b.example.com',
      'https://a.example.com'
    ])
  })

  it('evicts the LRU tail past the 10-cap', () => {
    expect(GUEST_POOL_CAP).toBe(10)
    let pooled: Entry[] = []
    for (let n = 0; n < 10; n += 1) {
      const next = activatePoolEntry(pooled, (e) => e.origin, `https://pool${n}.example.com`, () =>
        entry(`https://pool${n}.example.com`)
      )
      pooled = next?.entries ?? pooled
    }
    expect(pooled).toHaveLength(10)
    expect(origins(pooled)[0]).toBe('https://pool9.example.com')
    const transition = activatePoolEntry(pooled, (e) => e.origin, 'https://pool10.example.com', () =>
      entry('https://pool10.example.com')
    )
    expect(transition?.fresh).toBe(true)
    expect(transition?.entries).toHaveLength(10)
    expect(origins(transition?.entries ?? [])[0]).toBe('https://pool10.example.com')
    // The tail — the least-recently-picked origin — unmounts.
    expect(origins(transition?.entries ?? [])).not.toContain('https://pool0.example.com')
    expect(origins(transition?.entries ?? [])).toContain('https://pool1.example.com')
  })

  it('reactivation refreshes recency so the revisited origin survives eviction', () => {
    let pooled: Entry[] = []
    for (const n of [0, 1, 2]) {
      const next = activatePoolEntry(pooled, (e) => e.origin, `https://pool${n}.example.com`, () =>
        entry(`https://pool${n}.example.com`)
      )
      pooled = next?.entries ?? pooled
    }
    // Touch the tail; it moves to the front.
    const touched = activatePoolEntry(pooled, (e) => e.origin, 'https://pool0.example.com', () =>
      entry('https://pool0.example.com')
    )
    expect(origins(touched?.entries ?? [])).toEqual([
      'https://pool0.example.com',
      'https://pool2.example.com',
      'https://pool1.example.com'
    ])
  })

  it('honours a smaller cap, down to a single guest', () => {
    const pooled = [entry('https://a.example.com')]
    const transition = activatePoolEntry(
      pooled,
      (e) => e.origin,
      'https://b.example.com',
      () => entry('https://b.example.com'),
      1
    )
    expect(transition?.fresh).toBe(true)
    expect(origins(transition?.entries ?? [])).toEqual(['https://b.example.com'])
  })

  it('falls back to the default cap on a non-positive or non-finite cap', () => {
    const pooled = [entry('https://a.example.com')]
    for (const cap of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      const transition = activatePoolEntry(pooled, (e) => e.origin, 'https://b.example.com', () =>
        entry('https://b.example.com')
      , cap)
      expect(transition?.entries).toHaveLength(2)
    }
  })

  it('never mutates the input array', () => {
    const pooled = [entry('https://a.example.com'), entry('https://b.example.com')]
    const snapshot = [...pooled]
    activatePoolEntry(pooled, (e) => e.origin, 'https://c.example.com', () => entry('https://c.example.com'))
    activatePoolEntry(pooled, (e) => e.origin, 'https://b.example.com', () => entry('https://b.example.com'))
    expect(pooled).toEqual(snapshot)
  })

  it('keys identity by origin string, so same-origin docs share one guest', () => {
    const pooled = [
      entry('https://b.example.com'),
      entry('https://docs.craft.do', 'https://docs.craft.do/editor/d/s/first')
    ]
    // A second doc on the same origin reactivates — no fresh mount, and
    // the shared entry keeps its committed src.
    const transition = activatePoolEntry(pooled, (e) => e.origin, 'https://docs.craft.do', () =>
      entry('https://docs.craft.do', 'https://docs.craft.do/editor/d/s/second')
    )
    expect(transition?.fresh).toBe(false)
    expect(transition?.entries).toHaveLength(2)
    expect(transition?.entries[0]).toBe(pooled[1])
    expect(transition?.entries[0].src).toBe('https://docs.craft.do/editor/d/s/first')
  })
})
