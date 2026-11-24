import { useEffect, useMemo, useRef, useState } from 'react'
import { GlassPane, SegmentGroup, type SegmentOption } from '../../ui'
import { resetScreen, useScreenSelection } from '../../shell/screenHistory'
import { ThreadList } from '../mail/ThreadList'
import { useInboxThreads } from '../mail/hooks/useInboxThreads'
import {
  sameThreadSelection,
  useSelectedThread,
  type ThreadSelection
} from '../mail/hooks/useSelectedThread'
// Boundary: the thread pane is owned by the mok-ayu.4 worker (thread/**).
import { ThreadPane } from '../mail/thread/index'
import '../mail/InboxLayout.css'

export type BundleTab = 'all' | 'unread'

/* Text tabs (no icons): All vs client-side unread filter. */
const TAB_OPTIONS: SegmentOption[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' }
]

export interface BundleLensProps {
  /* Gmail label, e.g. 'psymail/commerce'. The helper maps psymail/<name>
   * to engine tabs; mail.listThreads already takes a label. */
  label: string
  /* Lens title, used for the tab bar's accessible name. */
  title: string
  /* Lens id, used for the pane test ids (`<id>-list-pane`, `<id>-thread-pane`). */
  lensId: string
}

/* Shared Feed / Notifications / Commerce layout: the same inbox interface
 * as Messages (toolbar + thread list beside the read-only thread pane),
 * differing only in label + titles. The Unread tab is a client-side
 * `thread.unread` filter; an empty unread view reuses the list empty state. */
export function BundleLens({ label, title, lensId }: BundleLensProps): React.JSX.Element {
  const [tab, setTab] = useState<BundleTab>('all')
  const inbox = useInboxThreads(label)
  const visible = useMemo(
    () => (tab === 'unread' ? inbox.threads.filter((thread) => thread.unread) : inbox.threads),
    [tab, inbox.threads]
  )
  const { selection, select } = useSelectedThread(visible)
  /* Each bundle lens is its own screen: Commerce's Back never walks
   * Notifications' threads. Only a row click is a user navigation; the
   * filter's automatic re-anchor below rewrites the current step instead. */
  const { select: selectFromUser, replace: replaceHistory } = useScreenSelection<
    ThreadSelection | null
  >(lensId, selection, select, sameThreadSelection)

  /* A filter defines the frame for the steps around it: steps recorded under
   * another tab can point at threads this tab hides, and walking into one
   * would show nothing (Back silently changing nothing). Restart the lens's
   * history on a tab change and seed the frame it is showing now. */
  const lastTab = useRef(tab)
  useEffect(() => {
    if (lastTab.current === tab) return
    lastTab.current = tab
    resetScreen(lensId)
    if (selection !== null) replaceHistory(selection)
  }, [tab, lensId, selection, replaceHistory])

  /* Re-anchor a selection the filter hides: when the selected thread is not
   * among the visible rows, fall back to the first visible thread (or clear
   * the pane when the filter leaves nothing). The history's current step
   * follows the re-anchor, or Forward would keep pointing at a thread the
   * filter hides and visibly snap back after the press. */
  useEffect(() => {
    if (selection == null) return
    const stillVisible = visible.some(
      (thread) => thread.account === selection.account && thread.id === selection.id
    )
    if (!stillVisible) {
      /* The filter may still be paging toward its first matching row: keep
       * the selection until pages exhaust or one arrives, or the history
       * records an empty step while the real selection is on its way. */
      if (
        visible.length === 0 &&
        !inbox.isError &&
        (inbox.hasNextPage || inbox.isFetchingNextPage)
      ) {
        return
      }
      const first = visible[0]
      const next = first === undefined ? null : { account: first.account, id: first.id }
      select(next)
      replaceHistory(next)
    }
  }, [
    visible,
    selection,
    select,
    replaceHistory,
    inbox.isError,
    inbox.hasNextPage,
    inbox.isFetchingNextPage
  ])

  /* The Unread filter sees only loaded pages, so an empty visible list with
   * pages still unfetched must not read as "clear": keep advancing while the
   * Unread tab is active until an unread row arrives or pages exhaust. A
   * persistently failing page must park on the retry state: without the
   * isError guard this re-fires forever (hasNextPage stays true while the
   * fetch keeps rejecting), spamming mail.listThreads and never showing the
   * error (the same guard FeedLens carries since mok-d52). */
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = inbox
  useEffect(() => {
    if (
      tab === 'unread' &&
      visible.length === 0 &&
      hasNextPage &&
      !isFetchingNextPage &&
      !inbox.isError
    ) {
      void fetchNextPage()
    }
  }, [tab, visible.length, hasNextPage, isFetchingNextPage, inbox.isError, fetchNextPage])

  return (
    <div className="moki-inbox-lens">
      <GlassPane className="moki-inbox-list" data-testid={`${lensId}-list-pane`}>
        <div className="moki-inbox-toolbar">
          <SegmentGroup
            label={`${title} filter`}
            value={tab}
            options={TAB_OPTIONS}
            onChange={(value) => setTab(value as BundleTab)}
          />
        </div>
        <ThreadList
          query={{ ...inbox, threads: visible }}
          selection={selection}
          onSelect={selectFromUser}
          title={title}
        />
      </GlassPane>
      <GlassPane className="moki-inbox-thread" data-testid={`${lensId}-thread-pane`}>
        <ThreadPane selection={selection} />
      </GlassPane>
    </div>
  )
}
