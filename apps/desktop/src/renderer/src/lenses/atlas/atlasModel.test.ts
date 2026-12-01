import { describe, expect, it } from 'vitest'
import type { NotionRow } from '../../../../../../../packages/protocol/src/index'
import { buildAtlasTiles, statusBucket } from './atlasModel'
import { criticalPathIds } from './atlasLayout'
import { ATLAS_FIXTURES } from './atlasFixtures'
import { GREATER_BETA } from './sources'

function row(
  id: string,
  properties: Record<string, string | number | boolean | string[] | null> = {},
  url = `https://example.com/${id}`
): NotionRow {
  return { id, url, properties }
}

const FIELDS = GREATER_BETA.fields

function titled(
  name: string,
  order: number,
  extra: Record<string, string | number | string[] | null> = {}
): NotionRow {
  return row(`id-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, {
    [FIELDS.title]: name,
    [FIELDS.order]: order,
    ...extra
  })
}

function titlesOf(ids: string[], fixtures: NotionRow[] = ATLAS_FIXTURES): string[] {
  const byId = new Map(fixtures.map((entry) => [entry.id, entry]))
  return ids.map((id) => String(byId.get(id)?.properties[FIELDS.title] ?? id))
}

describe('statusBucket', () => {
  it('maps the decided buckets, tolerating case and padding', () => {
    expect(statusBucket('Early')).toBe('early')
    expect(statusBucket('In progress')).toBe('progress')
    expect(statusBucket('  nearly READY ')).toBe('nearly')
    expect(statusBucket('Waiting on decisions')).toBe('parked')
    expect(statusBucket('waiting')).toBe('parked')
    expect(statusBucket('Parked')).toBe('parked')
    expect(statusBucket('Not started')).toBe('notStarted')
    expect(statusBucket('Done')).toBe('done')
  })

  it('degrades unknown and missing statuses to notStarted', () => {
    expect(statusBucket('Something new')).toBe('notStarted')
    expect(statusBucket('')).toBe('notStarted')
  })
})

describe('buildAtlasTiles on the GREATER graph', () => {
  const tiles = buildAtlasTiles(ATLAS_FIXTURES, GREATER_BETA)
  const byTitle = new Map(tiles.map((tile) => [tile.title, tile]))

  it('keeps all 13 rows', () => {
    expect(tiles).toHaveLength(13)
  })

  it('assigns dependency-depth columns with Order sorting inside', () => {
    const depth = (name: string): number => byTitle.get(name)?.depth ?? -1
    expect(depth('Vouching and check-out')).toBe(0)
    expect(depth('Support stats')).toBe(0)
    expect(depth('Visual design')).toBe(0)
    expect(depth('Scope and date')).toBe(0)
    expect(depth('Metrics and analytics')).toBe(0)
    expect(depth('Product flows')).toBe(1)
    expect(depth('Partner businesses')).toBe(1)
    expect(depth('Beta testers')).toBe(1)
    expect(depth('Legal and privacy')).toBe(1)
    expect(depth('Content')).toBe(1)
    expect(depth('Redemption and rewards')).toBe(2)
    expect(depth('Engineering build')).toBe(2)
    expect(depth('Launch ops')).toBe(3)
  })

  it('marks sinks — every row nothing depends on', () => {
    const sinks = tiles
      .filter((tile) => tile.sink)
      .map((tile) => tile.title)
      .sort()
    const expected = [
      'Beta testers',
      'Content',
      'Launch ops',
      'Legal and privacy',
      'Redemption and rewards'
    ].sort()
    expect(sinks).toEqual(expected)
  })

  it('blocks tiles with any not-done dependency, transitively', () => {
    expect(byTitle.get('Vouching and check-out')?.blocked).toBe(false)
    expect(byTitle.get('Scope and date')?.blocked).toBe(false)
    expect(byTitle.get('Product flows')?.blocked).toBe(true)
    expect(byTitle.get('Engineering build')?.blocked).toBe(true)
    /* Transitively blocked through Engineering, not just directly. */
    expect(byTitle.get('Launch ops')?.blocked).toBe(true)
  })

  it('leaves nothing blocked when every dependency is Done', () => {
    const rows = [
      titled('Alpha', 1, { [FIELDS.status]: 'Done' }),
      titled('Beta', 2, { [FIELDS.status]: 'Early', [FIELDS.dependsOn]: ['id-alpha'] })
    ]
    const built = buildAtlasTiles(rows, GREATER_BETA)
    expect(built.find((tile) => tile.title === 'Beta')?.blocked).toBe(false)
  })

  it('finds the critical path into Launch ops', () => {
    expect(titlesOf(criticalPathIds(tiles))).toEqual([
      'Vouching and check-out',
      'Product flows',
      'Engineering build',
      'Launch ops'
    ])
  })

  it('breaks the Support-stats tie deterministically by Order', () => {
    /* Support stats (order 3) ties Vouching (order 2) at length 4 — the
     * lower order wins, every run. */
    for (let run = 0; run < 3; run += 1) {
      const again = buildAtlasTiles([...ATLAS_FIXTURES].reverse(), GREATER_BETA)
      expect(titlesOf(criticalPathIds(again))[0]).toBe('Vouching and check-out')
    }
  })
})

describe('buildAtlasTiles edge cases', () => {
  it('ignores cycles instead of hanging', () => {
    const rows = [
      titled('Aye', 1, { [FIELDS.dependsOn]: ['id-bee'] }),
      titled('Bee', 2, { [FIELDS.dependsOn]: ['id-aye'] })
    ]
    const built = buildAtlasTiles(rows, GREATER_BETA)
    expect(built).toHaveLength(2)
    for (const tile of built) {
      expect(Number.isFinite(tile.depth)).toBe(true)
      expect(tile.depth).toBeLessThan(3)
    }
  })

  it('ignores self, unknown and empty dependencies', () => {
    const self = row('id-self', {
      [FIELDS.title]: 'Self',
      [FIELDS.order]: 1,
      [FIELDS.dependsOn]: ['id-self', 'id-nope', '-', '']
    })
    const [tile] = buildAtlasTiles([self], GREATER_BETA)
    expect(tile.depIds).toEqual([])
    expect(tile.depth).toBe(0)
    expect(tile.blocked).toBe(false)
    expect(tile.sink).toBe(true)
  })

  it('resolves order numbers, page urls and id spellings', () => {
    const target = titled('Target', 7)
    const dashed = target.id
    const squashed = dashed.replace(/-/g, '')
    const url = `https://app.notion.com/${squashed}?pvs=204`
    const rows = [
      target,
      titled('ByOrder', 1, { [FIELDS.dependsOn]: ['7'] }),
      titled('ByUrl', 2, { [FIELDS.dependsOn]: [url] }),
      titled('ById', 3, { [FIELDS.dependsOn]: [dashed.toUpperCase()] })
    ]
    const built = buildAtlasTiles(rows, GREATER_BETA)
    for (const name of ['ByOrder', 'ByUrl', 'ById']) {
      expect(built.find((tile) => tile.title === name)?.depIds).toEqual([dashed])
    }
  })

  it('resolves titled Notion URLs by their trailing id', () => {
    const target = row('abcdef01-2345-6789-abcd-ef0123456789', {
      [FIELDS.title]: 'Target',
      [FIELDS.order]: 7
    })
    const squashed = 'abcdef0123456789abcdef0123456789'
    const rows = [
      target,
      titled('ByTitledUrl', 1, {
        [FIELDS.dependsOn]: [`https://app.notion.com/My-Page-${squashed}`]
      }),
      titled('ByTitledSlug', 2, {
        [FIELDS.dependsOn]: [`https://www.notion.so/Some-Thing-${target.id}?pvs=204`]
      })
    ]
    const built = buildAtlasTiles(rows, GREATER_BETA)
    for (const name of ['ByTitledUrl', 'ByTitledSlug']) {
      expect(built.find((tile) => tile.title === name)?.depIds).toEqual([target.id])
    }
  })

  it('degrades missing fields quietly', () => {
    const [tile] = buildAtlasTiles([row('id-bare')], GREATER_BETA)
    expect(tile.title).toBe('Untitled')
    expect(tile.bucket).toBe('notStarted')
    expect(tile.glance).toBe('')
    expect(tile.next).toBe('')
    expect(tile.owner).toBe('')
    expect(tile.ownerInitial).toBe('')
    expect(tile.depIds).toEqual([])
    expect(tile.detail).toEqual([])
  })

  it('keeps only non-empty detail fields in config order', () => {
    const [tile] = buildAtlasTiles(
      [
        row('id-rich', {
          [FIELDS.title]: 'Rich',
          [FIELDS.order]: 1,
          Now: 'doing',
          Left: '',
          Source: 'notes'
        })
      ],
      GREATER_BETA
    )
    expect(tile.detail).toEqual([
      { label: 'Now', value: 'doing' },
      { label: 'Source', value: 'notes' }
    ])
  })

  it('takes the first initial of the owner', () => {
    const [tile] = buildAtlasTiles(
      [titled('Owned', 1, { [FIELDS.owner]: 'bubbles, Aish' })],
      GREATER_BETA
    )
    expect(tile.ownerInitial).toBe('B')
  })
})
