import type { ThreadSummary } from '../../../../../../../packages/protocol/src/index'

export type FeedSectionKind = 'lead' | 'lead-flip' | 'trio' | 'duo' | 'spotlight' | 'compact'

export interface FeedSection {
  kind: FeedSectionKind
  threads: ThreadSummary[]
}

/* FNV-1a over UTF-16 code units — same hash family as the avatar palette,
 * deterministic across sessions so a given inbox always lays out the same
 * until something in it changes. */
export function hashFeedSeed(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/* Seed from the content itself: the first few ids. New mail at the top moves
 * the seed, which reshuffles the pattern order — the grid reads differently
 * whenever there's new content, without storing any layout state. The length
 * stays out on purpose: appending an older page must extend the grid, never
 * re-cut the rows already on screen. */
export function feedSeedFor(threads: readonly ThreadSummary[]): number {
  const head = threads
    .slice(0, 8)
    .map((t) => `${t.account}/${t.id}`)
    .join('|')
  return hashFeedSeed(head)
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const EDITORIAL_KINDS: FeedSectionKind[] = ['lead', 'lead-flip', 'trio', 'duo', 'spotlight']

const SECTION_SIZE: Record<FeedSectionKind, number> = {
  lead: 3,
  'lead-flip': 3,
  trio: 3,
  duo: 2,
  spotlight: 1,
  compact: 4
}

function shuffledEditorials(seed: number): FeedSectionKind[] {
  const order = [...EDITORIAL_KINDS]
  const rand = mulberry32(seed)
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1))
    const a = order[i]
    const b = order[j]
    if (a !== undefined && b !== undefined) {
      order[i] = b
      order[j] = a
    }
  }
  return order
}

/* Chunk threads into editorial sections. At most one compact row per cycle:
 * after every three editorial blocks a single compact strip (up to 4) breaks
 * the rhythm, then the grid returns to large layouts — the tail never decays
 * into rows and rows of compact cards. The pattern order is shuffled by the
 * content seed, so new mail re-cuts the whole grid. */
export function buildFeedSections(threads: readonly ThreadSummary[]): FeedSection[] {
  if (threads.length === 0) return []
  const order = shuffledEditorials(feedSeedFor(threads))
  const sections: FeedSection[] = []
  let index = 0
  let sinceCompact = 0
  let orderIdx = 0
  while (index < threads.length) {
    const remaining = threads.length - index
    // A starved tail earns its exact fit instead of fragmenting: a lone
    // thread wants the spotlight, a pair wants the duo — never a lead with
    // a missing wing, never a stranded sliver of a compact row — whatever
    // the cycle counter says.
    if (remaining <= 2) {
      const kind: FeedSectionKind = remaining === 1 ? 'spotlight' : 'duo'
      sections.push({ kind, threads: [...threads.slice(index, index + remaining)] })
      index += remaining
      sinceCompact += 1
      continue
    }
    // One compact strip per three editorials — never back-to-back (the
    // counter resets on insert), never the opener (the grid should lead
    // with presence, not rows).
    if (sinceCompact >= 3) {
      const take = Math.min(SECTION_SIZE.compact, remaining)
      sections.push({ kind: 'compact', threads: [...threads.slice(index, index + take)] })
      index += take
      sinceCompact = 0
      continue
    }
    let kind = order[orderIdx % order.length] ?? 'lead'
    orderIdx += 1
    let need = SECTION_SIZE[kind] ?? 3
    if (remaining < need) {
      // Safety net (unreachable while the tail above holds): downgrade a
      // starved block to the shape its remainder earns.
      if (remaining === 1) kind = 'spotlight'
      else if (remaining === 2) kind = 'duo'
      need = remaining
    }
    sections.push({ kind, threads: [...threads.slice(index, index + need)] })
    index += need
    sinceCompact += 1
  }
  return sections
}
