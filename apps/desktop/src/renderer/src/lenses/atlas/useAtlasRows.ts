import { useCallback, useEffect, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { NotionRow } from '../../../../../../../packages/protocol/src/index'
import { useRpcQuery } from '../../rpc/hooks'
import { getBridge } from '../../rpc/bridge'
import { ATLAS_FIXTURES } from './atlasFixtures'
import type { AtlasSourceConfig } from './sources'

/* Atlas rows: one `notion.queryDataSource` read per mount, refreshed on
 * lens focus/visibility and every five minutes while open. Auth states
 * travel in the envelope (`signed_out`/`auth_expired` with no rows);
 * network failures throw and surface as `unreachable`. With no bridge
 * (plain browser, captures, tests) the local fixtures carry the UX. */

export const ATLAS_REFRESH_MS = 5 * 60 * 1000

export type AtlasRowsStatus = 'loading' | 'ready' | 'signed_out' | 'auth_expired' | 'unreachable'

export interface AtlasRowsState {
  rows: NotionRow[]
  status: AtlasRowsStatus
  refetch: () => void
}

const NOOP = (): void => {}

export function useAtlasRows(config: AtlasSourceConfig): AtlasRowsState {
  const hasBridge = getBridge() !== null
  const queryClient = useQueryClient()
  const params = useMemo(
    () => ({ dataSourceId: config.dataSourceId }),
    [config.dataSourceId]
  )
  const queryKey = useMemo(() => ['rpc', 'notion.queryDataSource', params] as const, [params])
  const query = useRpcQuery('notion.queryDataSource', params, {
    enabled: hasBridge,
    retry: false,
    staleTime: ATLAS_REFRESH_MS,
    refetchInterval: ATLAS_REFRESH_MS
  })

  const refetch = useCallback(() => {
    if (!hasBridge) return
    void queryClient.invalidateQueries({ queryKey })
  }, [hasBridge, queryClient, queryKey])

  /* Refresh when the lens regains focus or the tab becomes visible — the
   * shell keeps lenses mounted, so mount alone would go stale. */
  useEffect(() => {
    if (!hasBridge) return
    const onReturn = (): void => {
      if (document.visibilityState === 'visible') refetch()
    }
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('focus', onReturn)
    return () => {
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('focus', onReturn)
    }
  }, [hasBridge, refetch])

  if (!hasBridge) return { rows: ATLAS_FIXTURES, status: 'ready', refetch: NOOP }

  const data = query.data
  if (data !== undefined) {
    /* A failed refetch keeps the last good rows under the notice instead
     * of blanking the map. A malformed payload (rows missing) degrades
     * to an empty map, never a crash. */
    const rows = data.rows ?? []
    if (query.isError) return { rows, status: 'unreachable', refetch }
    if (data.status === 'signed_out') return { rows: [], status: 'signed_out', refetch }
    if (data.status === 'auth_expired') return { rows: [], status: 'auth_expired', refetch }
    return { rows, status: 'ready', refetch }
  }
  if (query.isPending) return { rows: [], status: 'loading', refetch }
  return { rows: [], status: 'unreachable', refetch }
}
