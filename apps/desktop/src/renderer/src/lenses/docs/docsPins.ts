import { useSyncExternalStore } from 'react'
import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'

/* Docs pins (mok-29k sidebar pins, mok-2d0 top pins): DocItem snapshots in
 * localStorage, one array per flavor, deduped by id. A pin is a snapshot —
 * it stays openable after its doc leaves the recents — but live rows win
 * for display whenever the doc appears in any loaded list (store.refresh,
 * called by the lens; the sidebar reads the refreshed store even though
 * the lens owns the live data).
 *
 * Cross-component seam (no prop-drilling through Shell): two module
 * singletons (sidebarPinStore, topPinStore) with subscribe/getSnapshot for
 * useSyncExternalStore, plus two CustomEvents —
 * - 'moki:docs-open' (sidebar -> lens): requestDocOpen writes the pending
 *   id to localStorage AND dispatches it. A mounted lens selects at once;
 *   a remounting lens (lens switch in the same click) picks the pending id
 *   up on mount, so the open survives the mount.
 * - 'moki:docs-selected' (lens -> sidebar): the lens notifies on every
 *   selection change so sidebar pins can light the open doc. */

export const SIDEBAR_PINS_KEY = 'moki.docs.sidebarPins'
export const TOP_PINS_KEY = 'moki.docs.topPins'
export const PENDING_OPEN_KEY = 'moki.docs.pendingOpen'
export const DOCS_LAST_DOC_KEY = 'moki.docs.lastDoc'

export const DOC_OPEN_EVENT = 'moki:docs-open'
export const DOC_SELECTED_EVENT = 'moki:docs-selected'

export type DocPin = DocItem

const PIN_SOURCES: ReadonlySet<string> = new Set(['drive', 'notion', 'craft'])

function isPin(value: unknown): value is DocPin {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item['id'] === 'string' &&
    typeof item['title'] === 'string' &&
    typeof item['source'] === 'string' &&
    PIN_SOURCES.has(item['source'] as string) &&
    typeof item['updatedAt'] === 'string' &&
    typeof item['openUrl'] === 'string'
  )
}

export function loadPins(key: string): DocPin[] {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const pins: DocPin[] = []
    for (const value of parsed) {
      if (!isPin(value) || seen.has(value.id)) continue
      seen.add(value.id)
      pins.push(value)
    }
    return pins
  } catch {
    return []
  }
}

function savePins(key: string, pins: DocPin[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(pins))
  } catch {
    /* Private-mode storage: keep the in-memory pins, skip persistence. */
  }
}

/* Snapshot only the display/open fields — a pin never carries anything
 * the live row doesn't already have. */
function snapshotOf(doc: DocItem): DocPin {
  return {
    id: doc.id,
    title: doc.title,
    source: doc.source,
    updatedAt: doc.updatedAt,
    openUrl: doc.openUrl,
    ...(doc.deepLink === undefined ? {} : { deepLink: doc.deepLink }),
    ...(doc.icon === undefined || doc.icon === null ? {} : { icon: doc.icon })
  }
}

const REFRESH_FIELDS: ReadonlyArray<'title' | 'icon' | 'openUrl' | 'deepLink' | 'updatedAt'> = [
  'title',
  'icon',
  'openUrl',
  'deepLink',
  'updatedAt'
]

export class DocPinStore {
  private pins: DocPin[]
  private listeners = new Set<() => void>()

  constructor(private readonly key: string) {
    this.pins = loadPins(key)
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  /* Stable ref while unchanged — safe as a useSyncExternalStore snapshot. */
  getSnapshot = (): DocPin[] => this.pins

  private commit(next: DocPin[]): void {
    this.pins = next
    savePins(this.key, next)
    for (const fn of [...this.listeners]) fn()
  }

  pin(doc: DocItem): void {
    if (this.pins.some((pin) => pin.id === doc.id)) return
    this.commit([...this.pins, snapshotOf(doc)])
  }

  unpin(id: string): void {
    if (!this.pins.some((pin) => pin.id === id)) return
    this.commit(this.pins.filter((pin) => pin.id !== id))
  }

  isPinned(id: string): boolean {
    return this.pins.some((pin) => pin.id === id)
  }

  byId(id: string): DocPin | undefined {
    return this.pins.find((pin) => pin.id === id)
  }

  /* Merge live fields into snapshots whose doc appears in a loaded list.
   * No-op (no write, no notify) when nothing changed. */
  refresh(live: DocItem[]): void {
    const byId = new Map(live.map((doc) => [doc.id, doc]))
    let changed = false
    const next = this.pins.map((pin) => {
      const doc = byId.get(pin.id)
      if (doc === undefined) return pin
      if (!REFRESH_FIELDS.some((field) => (pin[field] ?? undefined) !== (doc[field] ?? undefined))) {
        return pin
      }
      changed = true
      return { ...pin, ...snapshotOf(doc) }
    })
    if (changed) this.commit(next)
  }

  /* Re-read localStorage (cross-tab storage events, test resets). */
  reload(): void {
    this.commit(loadPins(this.key))
  }

  /** Test-only: drop in-memory + persisted pins back to empty. */
  resetForTests(): void {
    this.commit([])
    try {
      localStorage.removeItem(this.key)
    } catch {
      /* Private-mode storage: the in-memory reset above is enough. */
    }
  }
}

export const sidebarPinStore = new DocPinStore(SIDEBAR_PINS_KEY)
export const topPinStore = new DocPinStore(TOP_PINS_KEY)

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === SIDEBAR_PINS_KEY) sidebarPinStore.reload()
    else if (e.key === TOP_PINS_KEY) topPinStore.reload()
  })
}

export function usePinStore(store: DocPinStore): DocPin[] {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

/* Display resolution: the live row when the doc appears in any loaded
 * list, else the pin's own snapshot. `source` narrows to one list's grid;
 * omitted, every pin resolves (the All grid). Pin order is kept. */
export function resolvePinnedDocs(
  live: DocItem[],
  pins: DocPin[],
  source?: DocSource
): DocItem[] {
  const byId = new Map(live.map((doc) => [doc.id, doc]))
  return (source === undefined ? pins : pins.filter((pin) => pin.source === source)).map(
    (pin) => byId.get(pin.id) ?? pin
  )
}

/* Sidebar -> lens open request. Writes the pending id (survives the lens
 * remount when the click also switches lenses) and dispatches it (a
 * mounted lens selects at once). */
export function requestDocOpen(id: string): void {
  try {
    localStorage.setItem(PENDING_OPEN_KEY, id)
  } catch {
    /* Private-mode storage: the dispatched event still reaches a mounted lens. */
  }
  try {
    window.dispatchEvent(new CustomEvent<string>(DOC_OPEN_EVENT, { detail: id }))
  } catch {
    /* Non-DOM environment: the pending key still reaches the next mount. */
  }
}

export function loadPendingOpenId(): string | null {
  try {
    const raw = localStorage.getItem(PENDING_OPEN_KEY)?.trim()
    return raw === null || raw === undefined || raw === '' ? null : raw
  } catch {
    return null
  }
}

export function clearPendingOpen(): void {
  try {
    localStorage.removeItem(PENDING_OPEN_KEY)
  } catch {
    /* Private-mode storage: nothing persisted to clear. */
  }
}

export function subscribeDocOpen(fn: (id: string) => void): () => void {
  const handler = (e: Event): void => {
    const id = (e as CustomEvent<string>).detail
    if (typeof id === 'string' && id !== '') fn(id)
  }
  window.addEventListener(DOC_OPEN_EVENT, handler)
  return () => window.removeEventListener(DOC_OPEN_EVENT, handler)
}

/* Lens -> sidebar selection notice, so sidebar pins light the open doc. */
export function notifyDocSelected(id: string | null): void {
  try {
    window.dispatchEvent(new CustomEvent<string | null>(DOC_SELECTED_EVENT, { detail: id }))
  } catch {
    /* Non-DOM environment: no sidebar to notify. */
  }
}

export function subscribeDocSelected(fn: (id: string | null) => void): () => void {
  const handler = (e: Event): void => {
    const id = (e as CustomEvent<string | null>).detail
    fn(typeof id === 'string' ? id : null)
  }
  window.addEventListener(DOC_SELECTED_EVENT, handler)
  return () => window.removeEventListener(DOC_SELECTED_EVENT, handler)
}

export function readLastDocId(): string | undefined {
  try {
    const raw = localStorage.getItem(DOCS_LAST_DOC_KEY)?.trim()
    return raw === null || raw === undefined || raw === '' ? undefined : raw
  } catch {
    return undefined
  }
}
