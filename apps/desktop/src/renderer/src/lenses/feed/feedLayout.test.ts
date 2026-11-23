import { describe, expect, it } from 'vitest'
import type { ThreadSummary } from '../../../../../../../packages/protocol/src/index'
import { buildFeedSections, feedSeedFor, hashFeedSeed } from './feedLayout'

function thread(id: string): ThreadSummary {
  return {
    id,
    account: 'bubbles@example.com',
    from: { name: `Sender ${id}`, address: `${id}@example.com` },
    subject: `Subject ${id}`,
    snippet: `Snippet ${id}`,
    date: new Date().toISOString(),
    unread: false,
    messageCount: 1,
    pinned: false,
    labelIds: ['psymail/feed']
  }
}

function threads(count: number, prefix = 't'): ThreadSummary[] {
  return Array.from({ length: count }, (_, i) => thread(`${prefix}${i + 1}`))
}

describe('feedLayout', () => {
  it('hashes deterministically', () => {
    expect(hashFeedSeed('abc')).toBe(hashFeedSeed('abc'))
    expect(hashFeedSeed('abc')).not.toBe(hashFeedSeed('abd'))
  })

  it('returns no sections for no threads', () => {
    expect(buildFeedSections([])).toEqual([])
  })

  it('covers every thread exactly once', () => {
    for (const count of [1, 2, 3, 5, 8, 13, 21]) {
      const input = threads(count)
      const sections = buildFeedSections(input)
      const covered = sections.flatMap((s) => s.threads.map((t) => t.id))
      expect(covered.sort()).toEqual(input.map((t) => t.id).sort())
    }
  })

  it('shows at most one compact strip per cycle and never back-to-back', () => {
    const sections = buildFeedSections(threads(30))
    const kinds = sections.map((s) => s.kind)
    // No two compact strips adjacent.
    for (let i = 1; i < kinds.length; i += 1) {
      expect(kinds[i] === 'compact' && kinds[i - 1] === 'compact').toBe(false)
    }
    // A long feed still leans editorial: compacts are a minority.
    const compacts = kinds.filter((k) => k === 'compact').length
    expect(compacts).toBeGreaterThan(0)
    expect(compacts).toBeLessThan(kinds.length / 2)
    // Each compact strip is a single full row (the Figma "More" row is four
    // cards across): at most four, and never a stranded sliver — a
    // starved tail of one or two earns the spotlight/duo instead.
    for (const section of sections) {
      if (section.kind === 'compact') {
        expect(section.threads.length).toBeGreaterThanOrEqual(3)
        expect(section.threads.length).toBeLessThanOrEqual(4)
      }
    }
  })

  it('downgrades a starved tail instead of leaving a lead wingless', () => {
    // A lone thread wants the spotlight; a pair wants the duo — never a
    // lead with a missing wing, regardless of the shuffled order.
    expect(buildFeedSections(threads(1))[0]?.kind).toBe('spotlight')
    expect(buildFeedSections(threads(2))[0]?.kind).toBe('duo')
    // And across many lengths no wide block ever runs short.
    for (const count of [3, 4, 5, 6, 7, 9, 12]) {
      for (const section of buildFeedSections(threads(count))) {
        if (section.kind === 'lead' || section.kind === 'lead-flip' || section.kind === 'trio') {
          expect(section.threads.length).toBe(3)
        }
        if (section.kind === 'duo') expect(section.threads.length).toBe(2)
        if (section.kind === 'spotlight') expect(section.threads.length).toBe(1)
      }
    }
  })

  it('re-cuts the grid when new content arrives at the top', () => {
    const before = buildFeedSections(threads(10)).map((s) => s.kind)
    const after = buildFeedSections([thread('fresh'), ...threads(10)]).map((s) => s.kind)
    // Different head ids -> different seed -> different pattern order.
    expect(feedSeedFor([thread('fresh'), ...threads(10)])).not.toBe(feedSeedFor(threads(10)))
    expect(after).not.toEqual(before)
  })

  it('extends without re-cutting when an older page appends', () => {
    // Heads already full (>= 8): appending older threads leaves the seed —
    // and therefore the opening sections — untouched.
    const first = threads(10)
    const extended = [...first, ...threads(3, 'old')]
    expect(feedSeedFor(extended)).toBe(feedSeedFor(first))
    const firstSections = buildFeedSections(first)
    const extendedSections = buildFeedSections(extended)
    expect(extendedSections.slice(0, firstSections.length).map((s) => s.kind)).toEqual(
      firstSections.map((s) => s.kind)
    )
  })
})
