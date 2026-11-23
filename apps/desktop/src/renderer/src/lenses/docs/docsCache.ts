import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'

/* Last-good listing per source: written only from live fetch results, read
 * back as the query seed so reopening the lens paints instantly and
 * refetches in the background. Sources stay the source of truth — a bad
 * read or a private-mode store just means no seed. */
export interface DocsCacheSnapshot {
  items: DocItem[]
  timestamp: number
}

export function docsCacheKey(source: DocSource): string {
  return `moki.docs.cache.${source}`
}

function isDocItem(source: DocSource, value: unknown): value is DocItem {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item['id'] === 'string' &&
    typeof item['title'] === 'string' &&
    item['source'] === source &&
    typeof item['updatedAt'] === 'string' &&
    typeof item['openUrl'] === 'string'
  )
}

export function readDocsCache(source: DocSource): DocsCacheSnapshot | undefined {
  try {
    const raw = localStorage.getItem(docsCacheKey(source))
    if (raw === null) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const { items, timestamp } = parsed as { items?: unknown; timestamp?: unknown }
    if (!Array.isArray(items) || typeof timestamp !== 'number') return undefined
    if (!items.every((item) => isDocItem(source, item))) return undefined
    return { items, timestamp }
  } catch {
    return undefined
  }
}

export function writeDocsCache(source: DocSource, items: DocItem[]): void {
  try {
    const snapshot: DocsCacheSnapshot = { items, timestamp: Date.now() }
    localStorage.setItem(docsCacheKey(source), JSON.stringify(snapshot))
  } catch {
    /* Private-mode storage: keep the live rows, skip persistence. */
  }
}
