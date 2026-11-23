import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { ThreadSummary } from '../../../../../../../packages/protocol/src/index'
import {
  avatarGradient,
  avatarPaletteIndex,
  GlassPane,
  Icon,
  IconButton,
  InfiniteList,
  QuietButton,
  QuietState,
  SegmentGroup,
  Text,
  type SegmentOption
} from '../../ui'
import { useShell } from '../../shell/ShellProvider'
import { formatListDate } from '../mail/formatListDate'
import { useAccounts } from '../mail/hooks/useAccounts'
import { useInboxThreads } from '../mail/hooks/useInboxThreads'
import type { ThreadSelection } from '../mail/hooks/useSelectedThread'
// Boundary: the thread pane is read-only here. Feed owns only its transient
// peek selection; list workers own the persistent selection state.
import { ThreadPane } from '../mail/thread/index'
import './FeedLens.css'

export type FeedTab = 'all' | 'unread' | 'saved'

/* Text tabs (no icons): All vs client-side unread/saved filters.
 * Saved = thread.pinned. */
const TAB_OPTIONS: SegmentOption[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'saved', label: 'Saved' }
]

function senderNameOf(thread: ThreadSummary): string {
  return thread.from.name.trim() || thread.from.address
}

/* psymail FeedList semantics: an empty subject reads as "(no subject)". */
function titleOf(thread: ThreadSummary): string {
  const subject = thread.subject.trim()
  return subject === '' ? '(no subject)' : subject
}

/* Deterministic cover per sender: the sender name hashed into the avatar
 * palette pairs (brief §4). ThreadSummary carries no images, so the gradient
 * stands in for the editorial art. */
function coverStyle(sender: string): CSSProperties {
  return { background: avatarGradient(sender) }
}

function dotStyle(sender: string): CSSProperties {
  return { background: `var(--moki-avatar-${avatarPaletteIndex(sender)}-a)` }
}

function cardLabel(thread: ThreadSummary): string {
  const sender = senderNameOf(thread)
  const title = titleOf(thread)
  return `${thread.unread ? 'Unread: ' : ''}${sender} — ${title}${thread.pinned ? ' (pinned)' : ''}`
}

/* Source line: an 8px dot in the sender's palette color plus the sender name
 * and the list date. Read state lives on the title, never here. */
function FeedSource({ thread }: { thread: ThreadSummary }): React.JSX.Element {
  const sender = senderNameOf(thread)
  return (
    <span className="moki-feed-source">
      <span className="moki-feed-dot" style={dotStyle(sender)} aria-hidden="true" />
      <Text variant="control" className="moki-feed-source-name">
        {sender}
      </Text>
      <Text variant="small">{formatListDate(thread.date)}</Text>
    </span>
  )
}

function FeaturedCard({
  thread,
  onOpen
}: {
  thread: ThreadSummary
  onOpen: (thread: ThreadSummary) => void
}): React.JSX.Element {
  const sender = senderNameOf(thread)
  return (
    <GlassPane className="moki-feed-featured" data-testid="feed-featured">
      <button type="button" className="moki-feed-hit" onClick={() => onOpen(thread)} aria-label={cardLabel(thread)}>
        <span className="moki-feed-cover moki-feed-cover--featured" style={coverStyle(sender)} aria-hidden="true" />
        <span className="moki-feed-text moki-feed-text--featured">
          <FeedSource thread={thread} />
          <Text variant="title" tone={thread.unread ? 'ink' : 'muted'} className="moki-feed-title--featured">
            {titleOf(thread)}
          </Text>
          <Text variant="body" tone="muted" className="moki-feed-snippet">
            {thread.snippet}
          </Text>
        </span>
      </button>
    </GlassPane>
  )
}

function SideCard({
  thread,
  onOpen
}: {
  thread: ThreadSummary
  onOpen: (thread: ThreadSummary) => void
}): React.JSX.Element {
  const sender = senderNameOf(thread)
  return (
    <GlassPane className="moki-feed-side-card">
      <button type="button" className="moki-feed-hit" onClick={() => onOpen(thread)} aria-label={cardLabel(thread)}>
        <span className="moki-feed-cover moki-feed-cover--side" style={coverStyle(sender)} aria-hidden="true" />
        <FeedSource thread={thread} />
        <Text variant="title" tone={thread.unread ? 'ink' : 'muted'} className="moki-feed-title--side">
          {titleOf(thread)}
        </Text>
      </button>
    </GlassPane>
  )
}

function CompactCard({
  thread,
  onOpen
}: {
  thread: ThreadSummary
  onOpen: (thread: ThreadSummary) => void
}): React.JSX.Element {
  const sender = senderNameOf(thread)
  return (
    <GlassPane className="moki-feed-compact">
      <button type="button" className="moki-feed-hit moki-feed-hit--row" onClick={() => onOpen(thread)} aria-label={cardLabel(thread)}>
        <span className="moki-feed-thumb" style={coverStyle(sender)} aria-hidden="true" />
        <span className="moki-feed-compact-text">
          <FeedSource thread={thread} />
          <Text variant="title" tone={thread.unread ? 'ink' : 'muted'} className="moki-feed-title--compact">
            {titleOf(thread)}
          </Text>
        </span>
      </button>
    </GlassPane>
  )
}

/* The shared bundle suite renders FeedLens without a ShellProvider; the
 * inspector toggle degrades to a no-op there instead of throwing. */
function useToggleInspector(): () => void {
  try {
    return useShell().toggleInspector
  } catch {
    return () => {}
  }
}

/* Feed lens: the psymail/feed tab as an editorial grid (Figma 348:4608) —
 * one featured story, two side cards, then compact rows — instead of the
 * bundle two-pane. Tabs filter client-side; a card opens the read-only
 * thread in a floating peek overlay. */
export function FeedLens(): React.JSX.Element {
  const [tab, setTab] = useState<FeedTab>('all')
  const [peek, setPeek] = useState<ThreadSelection | null>(null)
  /* The card that opened the peek: focus returns here when it closes. */
  const openerRef = useRef<HTMLElement | null>(null)
  const toggleInspector = useToggleInspector()
  const inbox = useInboxThreads('psymail/feed')
  const accountsQuery = useAccounts()

  const visible = useMemo(() => {
    if (tab === 'unread') return inbox.threads.filter((thread) => thread.unread)
    if (tab === 'saved') return inbox.threads.filter((thread) => thread.pinned)
    return inbox.threads
  }, [tab, inbox.threads])

  /* Filtered tabs see only loaded pages, so an empty visible list with pages
   * still unfetched must not read as clear: keep advancing until a matching
   * row arrives or pages exhaust (the BundleLens unread-tab pattern). */
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = inbox
  /* A persistently failing page must park on the retry state: without the
   * isError guard this re-fires forever (hasNextPage stays true while the
   * fetch keeps rejecting), spamming mail.listThreads and never showing
   * "Couldn't load more stories". */
  useEffect(() => {
    if (tab !== 'all' && visible.length === 0 && hasNextPage && !isFetchingNextPage && !inbox.isError) {
      void fetchNextPage()
    }
  }, [tab, visible.length, hasNextPage, isFetchingNextPage, inbox.isError, fetchNextPage])

  /* Esc closes the peek overlay and returns to the grid. Closing (by any
   * path) restores focus to the card that opened it. */
  useEffect(() => {
    if (peek == null) {
      if (openerRef.current != null) {
        openerRef.current.focus()
        openerRef.current = null
      }
      return
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') setPeek(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [peek])

  const open = (thread: ThreadSummary): void => {
    if (document.activeElement instanceof HTMLElement) openerRef.current = document.activeElement
    setPeek({ account: thread.account, id: thread.id })
  }

  const retryAll = (): void => {
    void inbox.refetch()
    void accountsQuery.refetch()
  }

  const peekThread =
    peek == null
      ? undefined
      : (visible.find((thread) => thread.account === peek.account && thread.id === peek.id) ??
        inbox.threads.find((thread) => thread.account === peek.account && thread.id === peek.id))

  let body: React.JSX.Element
  if (inbox.isPending || accountsQuery.isPending) {
    body = (
      <div className="moki-feed-state">
        <QuietState icon="globe" text="Loading your feed" label="Loading feed" />
      </div>
    )
  } else if (inbox.threads.length === 0 && !hasNextPage && (inbox.isError || accountsQuery.isError)) {
    const text = "Couldn't load the Feed inbox"
    body = (
      <div className="moki-feed-state">
        <QuietState icon="globe" text={text} label={text} alert action={<QuietButton onClick={retryAll}>Retry</QuietButton>} />
      </div>
    )
  } else if ((accountsQuery.data?.accounts ?? []).length === 0 && !accountsQuery.isError) {
    if (accountsQuery.data?.psymailImport === 'pending') {
      body = (
        <div className="moki-feed-state">
          <QuietState icon="messages" text="Waiting for access to Psymail sign-ins" label="Waiting for Psymail sign-ins" />
        </div>
      )
    } else {
      body = (
        <div className="moki-feed-state">
          <QuietState icon="globe" text="Sign in to Gmail in Psymail" label="No Gmail accounts" />
        </div>
      )
    }
  } else if (visible.length === 0 && hasNextPage && inbox.isError) {
    const text = "Couldn't load more stories"
    body = (
      <div className="moki-feed-state">
        <QuietState
          icon="globe"
          text={text}
          label={text}
          alert
          action={
            <QuietButton
              onClick={() => {
                void fetchNextPage()
              }}
            >
              Retry
            </QuietButton>
          }
        />
      </div>
    )
  } else if (visible.length === 0 && hasNextPage) {
    body = (
      <div className="moki-feed-state">
        <QuietState icon="globe" text="Loading more stories" label="Loading more stories" />
      </div>
    )
  } else if (
    visible.length === 0 &&
    inbox.threads.length === 0 &&
    (inbox.unreachable.length > 0 || inbox.authExpired.length > 0)
  ) {
    /* Nothing loaded and accounts failed: name the problem instead of
     * reading "clear" (a filter matching nothing with loaded threads still
     * falls through to the quiet empty state below). */
    const parts: string[] = []
    if (inbox.authExpired.length > 0) {
      parts.push(
        `${inbox.authExpired.length} sign-in${inbox.authExpired.length === 1 ? '' : 's'} expired`
      )
    }
    if (inbox.unreachable.length > 0) {
      parts.push(`${inbox.unreachable.length} unreachable`)
    }
    const text = parts.join(' · ')
    body = (
      <div className="moki-feed-state">
        <QuietState
          icon="globe"
          text={text}
          label={text}
          alert
          action={<QuietButton onClick={retryAll}>Retry</QuietButton>}
        />
      </div>
    )
  } else if (visible.length === 0) {
    body = (
      <div className="moki-feed-state">
        <QuietState icon="globe" text="Feed is clear" label="Feed is clear" />
      </div>
    )
  } else {
    const featured = visible[0]
    const side = visible.slice(1, 3)
    const more = visible.slice(3)
    const bannerParts: string[] = []
    if (inbox.authExpired.length > 0) {
      bannerParts.push(`${inbox.authExpired.length} sign-in${inbox.authExpired.length === 1 ? '' : 's'} expired`)
    }
    if (inbox.unreachable.length > 0) {
      bannerParts.push(`${inbox.unreachable.length} unreachable`)
    }
    if (accountsQuery.isError) {
      bannerParts.push('account info unavailable')
    }
    body = (
      <>
        {bannerParts.length > 0 ? (
          <div className="moki-feed-banner" role="note">
            <Icon name="notifications" size={16} />
            <Text variant="small">{bannerParts.join(' · ')}</Text>
          </div>
        ) : null}
        <div className="moki-feed-top">
          {featured === undefined ? null : <FeaturedCard thread={featured} onOpen={open} />}
          <div className="moki-feed-side" data-testid="feed-side">
            {side.map((thread) => (
              <SideCard key={`${thread.account}/${thread.id}`} thread={thread} onOpen={open} />
            ))}
          </div>
        </div>
        <InfiniteList
          items={more}
          keyOf={(thread) => `${thread.account}/${thread.id}`}
          renderItem={(thread) => <CompactCard thread={thread} onOpen={open} />}
          label="More stories"
          hasMore={hasNextPage}
          onLoadMore={() => {
            void fetchNextPage()
          }}
          isLoadingMore={isFetchingNextPage}
          loadMoreError={inbox.isError ? 'Couldn’t load more threads' : null}
          onRetry={() => {
            void fetchNextPage()
          }}
          className="moki-feed-more"
          data-testid="feed-more"
        />
      </>
    )
  }

  return (
    <div className="moki-feed-lens" data-testid="feed-lens">
      <GlassPane className="moki-feed-toolbar" data-testid="feed-toolbar" inert={peek != null}>
        <SegmentGroup
          label="Feed filter"
          value={tab}
          options={TAB_OPTIONS}
          onChange={(value) => setTab(value as FeedTab)}
          variant="track"
        />
        <span className="moki-feed-toolbar-spacer" aria-hidden="true" />
        <IconButton icon="search" label="Search feed" aria-disabled="true" />
        <IconButton icon="sidebar-right" label="Toggle inspector" onClick={toggleInspector} />
      </GlassPane>
      <div className="moki-feed-scroll" data-testid="feed-scroll" inert={peek != null}>
        <div className="moki-feed-content">{body}</div>
      </div>
      {peek == null ? null : (
        <div className="moki-feed-peek-backdrop" data-testid="feed-peek-backdrop" onClick={() => setPeek(null)}>
          <GlassPane
            className="moki-feed-peek"
            role="dialog"
            aria-modal="true"
            aria-label={peekThread === undefined ? 'Thread preview' : `Thread preview: ${titleOf(peekThread)}`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="moki-feed-peek-bar">
              <IconButton icon="x" label="Close preview" onClick={() => setPeek(null)} autoFocus />
            </div>
            <div className="moki-feed-peek-thread">
              <ThreadPane selection={peek} />
            </div>
          </GlassPane>
        </div>
      )}
    </div>
  )
}
