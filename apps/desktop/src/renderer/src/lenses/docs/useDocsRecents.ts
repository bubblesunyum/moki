import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'
import { useRpcQuery } from '../../rpc/hooks'
import { getBridge } from '../../rpc/bridge'
import { DOC_FIXTURES } from './fixtures'
import { readDocsCache, writeDocsCache } from './docsCache'

/* One source's recents: three parallel calls (Drive, Notion, Craft) each
 * keyed by source. Fixtures are the data only with no bridge (tests, plain
 * browser); with a bridge, a live result wins and an RPC error empties the
 * section into the partial state — never fixture rows posing as the user's
 * docs. Signed-out empties the section into its sign-in state instead of
 * showing stale rows.
 *
 * With a bridge, the last good live listing seeds the query from
 * localStorage so reopening paints instantly; the seed is stale by
 * definition, so a background refetch still runs on the cold mount and a
 * failed refetch keeps the seeded rows under the partial notice.
 *
 * Status drives the per-section copy: loading skeletons, quiet ready rows,
 * one-line partial/unreachable notices, and the signed-out prompt. */

export type DocsSectionStatus = 'loading' | 'ready' | 'partial' | 'signed-out' | 'unreachable'

export interface DocsRecents {
  items: DocItem[]
  status: DocsSectionStatus
}

export function useDocsRecents(source: DocSource): DocsRecents {
  const hasBridge = getBridge() !== null
  const seed = hasBridge ? readDocsCache(source) : undefined
  const queryClient = useQueryClient()
  const query = useRpcQuery(
    'docs.listRecents',
    { source },
    {
      enabled: hasBridge,
      retry: false,
      staleTime: Infinity,
      ...(seed === undefined
        ? {}
        : {
            initialData: { items: seed.items, signedOut: false, unreachable: false },
            initialDataUpdatedAt: seed.timestamp
          })
    }
  )

  /* A seed must never freeze the list: the seeded mount carries no fresh
   * fetch (staleTime Infinity), so kick one off in the background. The
   * seed stamps dataUpdatedAt with its own timestamp, so a cold mount is
   * exactly dataUpdatedAt === seed.timestamp — an unseeded mount fetches
   * on its own, and a warm remount already holds live rows. */
  useEffect(() => {
    if (!hasBridge || seed === undefined) return
    const state = queryClient.getQueryState(['rpc', 'docs.listRecents', { source }])
    if (state === undefined || state.fetchStatus !== 'idle') return
    if (state.dataUpdatedAt !== seed.timestamp) return
    void queryClient.refetchQueries({ queryKey: ['rpc', 'docs.listRecents', { source }] })
    /* Mount-only by design: the seed is read once, the refetch fires once. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* Snapshot the last good live listing. Signed-out is not a rows-cache
   * concern — it never writes — and an empty unreachable slice writes
   * nothing, so no snapshot ever resurrects either as rows. The seed
   * itself never rewrites the snapshot: only a fetch moves dataUpdatedAt
   * past the seed's timestamp. */
  const data = query.data
  const dataUpdatedAt = query.dataUpdatedAt
  useEffect(() => {
    if (!hasBridge || data === undefined) return
    if (seed !== undefined && dataUpdatedAt === seed.timestamp) return
    if (data.signedOut) return
    if (data.unreachable && data.items.length === 0) return
    writeDocsCache(source, data.items)
  }, [data, dataUpdatedAt, hasBridge, seed, source])

  if (!hasBridge) return { items: DOC_FIXTURES[source], status: 'ready' }
  if (data !== undefined) {
    /* A failed refetch keeps whatever resolved last — seeded or live rows
     * stay up under the partial notice instead of blanking. */
    if (query.isError) return { items: data.items, status: 'partial' }
    if (data.signedOut) {
      /* Signed out but a saved list came back with the payload: keep the rows
       * up with the partial notice instead of blanking the section. Only an
       * empty list becomes the sign-in state. */
      if (data.items.length > 0) return { items: data.items, status: 'partial' }
      return { items: [], status: 'signed-out' }
    }
    if (data.unreachable) return { items: data.items, status: 'unreachable' }
    return { items: data.items, status: 'ready' }
  }
  /* With a bridge, an RPC error is empty rows plus the partial notice —
   * fixture rows must never pose as the user's docs. */
  if (query.isPending) return { items: [], status: 'loading' }
  if (query.isError) return { items: [], status: 'partial' }
  return { items: [], status: 'loading' }
}
