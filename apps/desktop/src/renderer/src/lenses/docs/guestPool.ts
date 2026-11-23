/* LRU tab pool for the docs preview (mok-9lz): up to GUEST_POOL_CAP
 * webview guests stay mounted and attached, keyed by app origin,
 * most-recently-picked first. Pure order math — the pane owns the
 * per-guest state (committed src, live URL, readiness); this module only
 * decides the order, whether a pick mounts fresh or reactivates, and
 * where the eviction cut falls. Identity is the origin string (see
 * originOf in webviewShared): two docs on one origin share that
 * origin's guest, never two guests. Framework-free on purpose, so the
 * policy is unit-testable without a renderer. */

export const GUEST_POOL_CAP = 10

export interface GuestPoolTransition<E> {
  entries: E[]
  fresh: boolean
}

/* One pick against the pool. Returns null when nothing moves — the key
 * is already the most-recent entry, so the caller must not setState
 * (a render-phase caller would loop forever on a fresh array each pass).
 * A miss prepends make() (called lazily, only on a miss) and cuts the
 * tail past the cap; a deeper hit moves to the front untouched, never
 * re-created. The input array is never mutated. */
export function activatePoolEntry<E>(
  entries: readonly E[],
  keyOf: (entry: E) => string,
  key: string,
  make: () => E,
  cap: number = GUEST_POOL_CAP
): GuestPoolTransition<E> | null {
  const limit = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : GUEST_POOL_CAP
  const index = entries.findIndex((entry) => keyOf(entry) === key)
  if (index === 0) return null
  if (index > 0) {
    const hit = entries[index]
    return {
      entries: [hit, ...entries.slice(0, index), ...entries.slice(index + 1)].slice(0, limit),
      fresh: false
    }
  }
  return { entries: [make(), ...entries].slice(0, limit), fresh: true }
}
