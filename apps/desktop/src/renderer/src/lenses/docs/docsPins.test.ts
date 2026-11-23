import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DocItem } from '../../../../../../../packages/protocol/src/index'
import {
  clearPendingOpen,
  DocPinStore,
  loadPendingOpenId,
  loadPins,
  notifyDocSelected,
  PENDING_OPEN_KEY,
  readLastDocId,
  requestDocOpen,
  resolvePinnedDocs,
  SIDEBAR_PINS_KEY,
  subscribeDocOpen,
  subscribeDocSelected,
  TOP_PINS_KEY
} from './docsPins'

let keySeq = 0
function freshKey(): string {
  keySeq += 1
  return `moki.docs.test.pins.${keySeq}`
}

function doc(id: string, title: string, overrides?: Partial<DocItem>): DocItem {
  return {
    id,
    title,
    source: 'notion',
    updatedAt: '2026-11-22T10:00:00.000Z',
    openUrl: `https://www.notion.so/${id}`,
    ...overrides
  }
}

afterEach(() => {
  window.localStorage.clear()
})

describe('loadPins', () => {
  it('reads an empty list when nothing is stored', () => {
    expect(loadPins(freshKey())).toEqual([])
  })

  it('parses stored snapshots and drops invalid entries and id dupes', () => {
    const key = freshKey()
    const valid = doc('a', 'A')
    window.localStorage.setItem(
      key,
      JSON.stringify([valid, { id: 'b' }, 'nope', { ...valid, title: 'A again' }, 42, null])
    )
    // The dupe id keeps its first occurrence only.
    expect(loadPins(key)).toEqual([valid])
  })

  it('reads an empty list for corrupt JSON or a non-array', () => {
    const bad = freshKey()
    window.localStorage.setItem(bad, '{oops')
    expect(loadPins(bad)).toEqual([])
    const obj = freshKey()
    window.localStorage.setItem(obj, JSON.stringify({ id: 'a' }))
    expect(loadPins(obj)).toEqual([])
  })
})

describe('DocPinStore', () => {
  it('pins a snapshot, dedupes by id, and unpins', () => {
    const store = new DocPinStore(freshKey())
    const item = doc('a', 'A', { icon: '🗺️', deepLink: 'craftdocs://open?x=1' })
    store.pin(item)
    store.pin({ ...item, title: 'A changed' })
    expect(store.getSnapshot()).toEqual([item])
    expect(store.isPinned('a')).toBe(true)
    expect(store.byId('a')).toEqual(item)
    store.unpin('missing')
    expect(store.getSnapshot()).toHaveLength(1)
    store.unpin('a')
    expect(store.getSnapshot()).toEqual([])
    expect(store.isPinned('a')).toBe(false)
  })

  it('persists across instances, so pins survive a reload', () => {
    const key = freshKey()
    const first = new DocPinStore(key)
    first.pin(doc('a', 'A'))
    first.pin(doc('b', 'B', { source: 'drive', openUrl: 'https://drive.google.com/file/d/b/view' }))
    const second = new DocPinStore(key)
    expect(second.getSnapshot()).toEqual(first.getSnapshot())
  })

  it('refresh merges live fields into snapshots and stays quiet when unchanged', () => {
    const store = new DocPinStore(freshKey())
    store.pin(doc('a', 'Stale'))
    const listener = vi.fn()
    const release = store.subscribe(listener)
    // Unknown ids never touch the store — no write, no notify.
    store.refresh([doc('zzz', 'Elsewhere')])
    expect(listener).not.toHaveBeenCalled()
    expect(store.byId('a')?.title).toBe('Stale')
    // A live row with the same fields is a no-op too.
    store.refresh([doc('a', 'Stale')])
    expect(listener).not.toHaveBeenCalled()
    // Changed title/icon/openUrl fold into the snapshot and notify once.
    store.refresh([doc('a', 'Fresh', { icon: '✅', openUrl: 'https://www.notion.so/a-new' })])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.byId('a')).toEqual(doc('a', 'Fresh', { icon: '✅', openUrl: 'https://www.notion.so/a-new' }))
    release()
  })
})

describe('resolvePinnedDocs', () => {
  it('prefers the live row, falls back to the snapshot, keeps pin order', () => {
    const live = [doc('b', 'B live')]
    const pins = [doc('a', 'A snap'), doc('b', 'B stale'), doc('c', 'C snap')]
    const resolved = resolvePinnedDocs(live, pins)
    expect(resolved.map((d) => d.id)).toEqual(['a', 'b', 'c'])
    expect(resolved[0].title).toBe('A snap')
    expect(resolved[1].title).toBe('B live')
    expect(resolved[2].title).toBe('C snap')
  })

  it('narrows to one source for that source grid', () => {
    const pins = [
      doc('a', 'A', { source: 'notion' }),
      doc('b', 'B', { source: 'drive', openUrl: 'https://drive.google.com/file/d/b/view' })
    ]
    expect(resolvePinnedDocs([], pins, 'notion').map((d) => d.id)).toEqual(['a'])
    expect(resolvePinnedDocs([], pins).map((d) => d.id)).toEqual(['a', 'b'])
  })
})

describe('pending open', () => {
  it('requestDocOpen persists the id and dispatches it; clear drops it', () => {
    const seen: string[] = []
    const release = subscribeDocOpen((id) => seen.push(id))
    requestDocOpen('doc-1')
    expect(window.localStorage.getItem(PENDING_OPEN_KEY)).toBe('doc-1')
    expect(loadPendingOpenId()).toBe('doc-1')
    expect(seen).toEqual(['doc-1'])
    clearPendingOpen()
    expect(loadPendingOpenId()).toBeNull()
    release()
  })
})

describe('selection notice', () => {
  it('notifies subscribers and reads the stored last doc', () => {
    const seen: Array<string | null> = []
    const release = subscribeDocSelected((id) => seen.push(id))
    notifyDocSelected('doc-9')
    notifyDocSelected(null)
    expect(seen).toEqual(['doc-9', null])
    release()
    window.localStorage.setItem('moki.docs.lastDoc', 'doc-9')
    expect(readLastDocId()).toBe('doc-9')
    window.localStorage.removeItem('moki.docs.lastDoc')
    expect(readLastDocId()).toBeUndefined()
  })
})

describe('pin key contract', () => {
  it('keeps the sidebar, top, and pending keys the lens and sidebar share', () => {
    expect(SIDEBAR_PINS_KEY).toBe('moki.docs.sidebarPins')
    expect(TOP_PINS_KEY).toBe('moki.docs.topPins')
    expect(PENDING_OPEN_KEY).toBe('moki.docs.pendingOpen')
  })
})
