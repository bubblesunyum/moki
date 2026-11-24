import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { ThreadSummary } from '../../../../../../../packages/protocol/src/index'
import {
  Avatar,
  avatarGradient,
  clampMenuPosition,
  GlassPane,
  IconButton,
  InfiniteList,
  Peek,
  QuietButton,
  QuietState,
  SegmentGroup,
  Text,
  type SegmentOption
} from '../../ui'
import { useOverlayNavigation } from '../../shell/screenHistory'
import { useShell } from '../../shell/ShellProvider'
import { useAccounts } from '../mail/hooks/useAccounts'
import { useInboxThreads } from '../mail/hooks/useInboxThreads'
import type { ThreadSelection } from '../mail/hooks/useSelectedThread'
import { useSenderPhoto } from '../mail/useSenderPhoto'
// Boundary: the thread pane is read-only here. Feed owns only its transient
// peek selection; list workers own the persistent selection state.
import { ThreadPane } from '../mail/thread/index'
import { buildFeedSections, type FeedSection } from './feedLayout'
import { useFeedImage, useNearViewport } from './useFeedImage'
import './FeedLens.css'

export type FeedTab = 'all' | 'unread' | 'saved'

/* Capture override (dev only, via ?mokiFeedPages= on the startup URL,
 * mirroring ?mokiTab=): fetches that many feed pages on load. The compact
 * strip only exists once enough threads have arrived, so a capture below
 * the fold needs the pages upfront before ?mokiScrollTo= can pin the row.
 * A missing or bad value reads as 1 — just the first page, nothing extra
 * fetched. */
function readCaptureFeedPages(): number {
  let raw: string | undefined
  try {
    raw = new URLSearchParams(window.location.search).get('mokiFeedPages')?.trim()
  } catch {
    return 1
  }
  if (raw === undefined) return 1
  const pages = Number(raw)
  if (!Number.isInteger(pages) || pages < 1) {
    console.warn(`[capture] ignoring mokiFeedPages="${raw}" — not a positive integer`)
    return 1
  }
  return pages
}

/* Capture readers (dev only, via ?mokiFeedStatus= / ?mokiFeedPeek= on the
 * startup URL): the status knob fakes that account as unreachable and opens
 * the toolbar popover at rest; the peek knob opens that thread in the
 * overlay at rest, exactly like a card click, once the id resolves against
 * the threads that have arrived — an unknown id warns and stays shut,
 * never a blank pane. The numeric ?mokiFeedPages= reader is separate and keeps
 * its own parsing/validation. */
function readCaptureParam(name: string): string | null {
  try {
    // `|| null` (not `?? null`): an empty value must read as unset, or
    // the knob would fake an account — or open a peek — with no id.
    return new URLSearchParams(window.location.search).get(name)?.trim() || null
  } catch {
    return null
  }
}

/* Text tabs (no icons): All vs client-side unread/saved filters.
 * Saved = thread.pinned. */
const TAB_OPTIONS: SegmentOption[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'saved', label: 'Saved' }
]

/* The toolbar's quiet status: what is wrong with the feed's sources and
 * what fixes it, shown in a popover under the toolbar icon (a hover title
 * can't be reached by keyboard or touch, and its fix-it text is exactly
 * what a screen reader should hear read aloud from the dialog). The
 * popover's Retry retries only what is retryable — an unreachable account
 * or unavailable account info; a pure expired sign-in is information
 * instead (retry cannot restore a sign-in, so the line sends the user to
 * Psymail). Null when every source is healthy — the toolbar carries
 * nothing. */
function statusNote(
  unreachable: string[],
  authExpired: string[],
  accountsError: boolean
): { label: string; lines: string[]; retryable: boolean } | null {
  const lines: string[] = []
  const labelParts: string[] = []
  if (unreachable.length > 0) {
    labelParts.push(`${unreachable.length} unreachable`)
    lines.push(
      `${unreachable.join(', ')} unreachable — Moki couldn’t fetch its mail just now, usually a connection problem.`
    )
  }
  if (authExpired.length > 0) {
    labelParts.push(`${authExpired.length} sign-in${authExpired.length === 1 ? '' : 's'} expired`)
    lines.push(
      `${authExpired.join(', ')} — sign-in expired. Open Psymail and sign in again to restore it.`
    )
  }
  if (accountsError) {
    labelParts.push('account info unavailable')
    lines.push('Account info unavailable — Moki couldn’t load it just now.')
  }
  if (lines.length === 0) return null
  return {
    label: `Feed status: ${labelParts.join(' · ')}`,
    lines,
    retryable: unreachable.length > 0 || accountsError
  }
}

/* Footprint for clamping the status popover on screen — the same
 * one-pair-of-numbers contract clampMenuPosition applies to menus. */
const STATUS_POPOVER_WIDTH = 300
const STATUS_POPOVER_HEIGHT = 150

/* Place the popover under-right of the status icon, clamped on screen.
 * Both call sites measure the anchor's rect themselves — the two sites
 * differ in *when* (press time for the toggle, post-mount for the capture
 * knob), so this stays a pure function of a measured rect. */
function placeStatusPopover(rect: DOMRect): { x: number; y: number } {
  return clampMenuPosition(
    rect.right - STATUS_POPOVER_WIDTH,
    rect.bottom + 8,
    STATUS_POPOVER_WIDTH,
    STATUS_POPOVER_HEIGHT
  )
}

/* The status icon's popover: one quiet line per problem and a Retry only
 * when something is retryable. Escape and an outside press dismiss; a
 * press on the anchor button itself is not an outside press, so the
 * button's own click can toggle the popover closed. The anchor arrives as
 * a ref object (read inside the handler, never during render). */
function FeedStatusPopover({
  status,
  anchorRef,
  position,
  onRetry,
  onClose
}: {
  status: { label: string; lines: string[]; retryable: boolean }
  anchorRef: RefObject<HTMLButtonElement | null>
  position: { x: number; y: number }
  onRetry: () => void
  onClose: (refocus?: boolean) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  useEffect(() => {
    /* The container is the focus sink, so Escape works without a pointer
     * and screen readers land on the dialog itself; focus returns to the
     * icon when the caller closes. The outside-press listener attaches
     * post-commit, after the opening press has already happened; only a
     * primary press returns focus — a right-click dismisses without
     * yanking focus to the icon. */
    rootRef.current?.focus()
    const onPointerDown = (e: MouseEvent): void => {
      const target = e.target as Node
      if (target !== anchorRef.current && !rootRef.current?.contains(target)) {
        closeRef.current(e.button === 0)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [anchorRef])
  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={status.label}
      tabIndex={-1}
      className="moki-feed-status-popover"
      style={{ left: position.x, top: position.y }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          closeRef.current()
        }
      }}
    >
      {status.lines.map((line) => (
        <Text key={line} variant="small" as="div" className="moki-feed-status-line">
          {line}
        </Text>
      ))}
      {status.retryable ? (
        <QuietButton
          className="moki-feed-status-retry"
          onClick={() => {
            onRetry()
            closeRef.current()
          }}
        >
          Retry
        </QuietButton>
      ) : null}
    </div>
  )
}

function senderNameOf(thread: ThreadSummary): string {
  return thread.from.name.trim() || thread.from.address
}

/* psymail FeedList semantics: an empty subject reads as "(no subject)". */
function titleOf(thread: ThreadSummary): string {
  const subject = thread.subject.trim()
  return subject === '' ? '(no subject)' : subject
}

/* Deterministic cover per sender: the sender name hashed into the avatar
 * palette pairs (brief §4). An email image covers it when one enriches —
 * the gradient stays behind as the loading/empty state. */
function coverStyle(sender: string): CSSProperties {
  return { background: avatarGradient(sender) }
}

function cardLabel(thread: ThreadSummary): string {
  const sender = senderNameOf(thread)
  const title = titleOf(thread)
  return `${thread.unread ? 'Unread: ' : ''}${sender} — ${title}${thread.pinned ? ' (pinned)' : ''}`
}

/* Source line: the sender's avatar (psymail's 18px SenderAvatar with its
 * top-left unread dot) plus the sender name. Read state lives on the title,
 * never here. No timestamp — the Figma source line is the name alone. */
function FeedSource({ thread }: { thread: ThreadSummary }): React.JSX.Element {
  const sender = senderNameOf(thread)
  const photo = useSenderPhoto(thread.from.address)
  return (
    <span className="moki-feed-source">
      <Avatar
        name={sender}
        size={18}
        photo={photo}
        indicator={
          thread.unread ? <span className="moki-avatar-indicator" aria-hidden="true" /> : undefined
        }
      />
      <Text variant="control" className="moki-feed-source-name">
        {sender}
      </Text>
    </span>
  )
}

/* Email image over the sender gradient: the gradient is always behind (so a
 * card never flashes empty), the photo covers it on decode and hides back
 * to the gradient on failure. The well enriches only once it nears the
 * viewport — mounting the feed must not fetch bodies for threads the user
 * never scrolls to. Referrer-free like the email body. */
function FeedImageWell({
  thread,
  wellClassName
}: {
  thread: ThreadSummary
  wellClassName: string
}): React.JSX.Element {
  const sender = senderNameOf(thread)
  const [ref, near] = useNearViewport<HTMLSpanElement>()
  const src = useFeedImage(thread, near)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [src])
  const showImg = src != null && !failed
  return (
    <span ref={ref} className={wellClassName} style={coverStyle(sender)} aria-hidden="true">
      {showImg ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="moki-feed-well-img"
          onError={() => setFailed(true)}
        />
      ) : null}
    </span>
  )
}

type FeedCardVariant = 'featured' | 'side' | 'spotlight' | 'compact'

/* One card in four sizes: the variant picks the well shape, the title size,
 * and whether the snippet shows. Referrer policy, the error fallback and
 * the accessible label live here once, so the sizes cannot drift. */
function FeedCard({
  thread,
  variant,
  onOpen
}: {
  thread: ThreadSummary
  variant: FeedCardVariant
  onOpen: (thread: ThreadSummary) => void
}): React.JSX.Element {
  const titleClass =
    variant === 'featured'
      ? 'moki-feed-title--featured'
      : variant === 'spotlight'
        ? 'moki-feed-title--spotlight'
        : variant === 'side'
          ? 'moki-feed-title--side'
          : 'moki-feed-title--compact'
  if (variant === 'compact') {
    return (
      <GlassPane className="moki-feed-card moki-feed-card--compact">
        <button type="button" className="moki-feed-hit moki-feed-hit--row" onClick={() => onOpen(thread)} aria-label={cardLabel(thread)}>
          <FeedImageWell thread={thread} wellClassName="moki-feed-thumb" />
          <span className="moki-feed-compact-text">
            <Text variant="title" tone={thread.unread ? 'ink' : 'muted'} className={titleClass}>
              {titleOf(thread)}
            </Text>
            <FeedSource thread={thread} />
          </span>
        </button>
      </GlassPane>
    )
  }
  if (variant === 'side') {
    return (
      <GlassPane className="moki-feed-card moki-feed-card--side">
        <button type="button" className="moki-feed-hit" onClick={() => onOpen(thread)} aria-label={cardLabel(thread)}>
          <FeedImageWell thread={thread} wellClassName="moki-feed-cover moki-feed-cover--side" />
          <span className="moki-feed-text moki-feed-text--side">
            <Text variant="title" tone={thread.unread ? 'ink' : 'muted'} className={titleClass}>
              {titleOf(thread)}
            </Text>
            <FeedSource thread={thread} />
          </span>
        </button>
      </GlassPane>
    )
  }
  const coverClass =
    variant === 'spotlight' ? 'moki-feed-cover--spotlight' : 'moki-feed-cover--featured'
  const textClass =
    variant === 'spotlight' ? 'moki-feed-text--spotlight' : 'moki-feed-text--featured'
  return (
    <GlassPane className="moki-feed-card moki-feed-card--large">
      <button type="button" className="moki-feed-hit" onClick={() => onOpen(thread)} aria-label={cardLabel(thread)}>
        <FeedImageWell thread={thread} wellClassName={`moki-feed-cover ${coverClass}`} />
        <span className={`moki-feed-text ${textClass}`}>
          <Text variant="title" tone={thread.unread ? 'ink' : 'muted'} className={titleClass}>
            {titleOf(thread)}
          </Text>
          <Text variant="body" tone="muted" className="moki-feed-snippet">
            {thread.snippet}
          </Text>
          <FeedSource thread={thread} />
        </span>
      </button>
    </GlassPane>
  )
}

function FeedSectionView({
  section,
  index,
  onOpen
}: {
  section: FeedSection
  index: number
  onOpen: (thread: ThreadSummary) => void
}): React.JSX.Element | null {
  const [a, b, c] = section.threads
  switch (section.kind) {
    case 'lead':
      if (a === undefined) return null
      return (
        <div className="moki-feed-top">
          <FeedCard thread={a} variant="featured" onOpen={onOpen} />
          <div className="moki-feed-side">
            {b === undefined ? null : <FeedCard thread={b} variant="side" onOpen={onOpen} />}
            {c === undefined ? null : <FeedCard thread={c} variant="side" onOpen={onOpen} />}
          </div>
        </div>
      )
    case 'lead-flip':
      if (a === undefined || c === undefined) return null
      return (
        <div className="moki-feed-top moki-feed-top--flip">
          <div className="moki-feed-side">
            <FeedCard thread={a} variant="side" onOpen={onOpen} />
            {b === undefined ? null : <FeedCard thread={b} variant="side" onOpen={onOpen} />}
          </div>
          <FeedCard thread={c} variant="featured" onOpen={onOpen} />
        </div>
      )
    case 'trio':
      return (
        <div className="moki-feed-grid moki-feed-grid--trio">
          {section.threads.map((thread) => (
            <FeedCard key={`${thread.account}/${thread.id}`} thread={thread} variant="side" onOpen={onOpen} />
          ))}
        </div>
      )
    case 'duo':
      return (
        <div className="moki-feed-grid moki-feed-grid--duo">
          {section.threads.map((thread) => (
            <FeedCard key={`${thread.account}/${thread.id}`} thread={thread} variant="side" onOpen={onOpen} />
          ))}
        </div>
      )
    case 'spotlight':
      if (a === undefined) return null
      return (
        <div className="moki-feed-spotlight-wrap">
          <FeedCard thread={a} variant="spotlight" onOpen={onOpen} />
        </div>
      )
    case 'compact':
      return (
        <div className="moki-feed-grid moki-feed-grid--quad" data-testid={`feed-compact-row-${index}`}>
          {section.threads.map((thread) => (
            <FeedCard key={`${thread.account}/${thread.id}`} thread={thread} variant="compact" onOpen={onOpen} />
          ))}
        </div>
      )
  }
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

/* Feed lens: the psymail/feed tab as an editorial grid —
 * a content-seeded rotation of lead / lead-flip / trio / duo / spotlight
 * blocks with a single compact strip per cycle — instead of the bundle
 * two-pane. Tabs filter client-side; a card opens the read-only thread in
 * a floating peek overlay. */
export function FeedLens(): React.JSX.Element {
  const [tab, setTab] = useState<FeedTab>('all')
  const [peek, setPeek] = useState<ThreadSelection | null>(null)
  /* The thread preview is a surface over the grid, so while it is open the
   * window chrome's Back dismisses it instead of walking a feed history the
   * grid does not have. Forward has nowhere to go — the preview is not a
   * browser. */
  useOverlayNavigation(
    peek === null
      ? null
      : { canGoBack: true, canGoForward: false, goBack: () => setPeek(null) }
  )
  const toggleInspector = useToggleInspector()
  const inbox = useInboxThreads('psymail/feed')
  const accountsQuery = useAccounts()

  const visible = useMemo(() => {
    if (tab === 'unread') return inbox.threads.filter((thread) => thread.unread)
    if (tab === 'saved') return inbox.threads.filter((thread) => thread.pinned)
    return inbox.threads
  }, [tab, inbox.threads])

  const sections = useMemo(() => buildFeedSections(visible), [visible])

  /* Filtered tabs see only loaded pages, so an empty visible list with pages
   * still unfetched must not read as clear: keep advancing until a matching
   * row arrives or pages exhaust (the BundleLens unread-tab pattern). */
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = inbox

  /* The capture knob's extra pages arrive one per settle: each pass fires
   * one fetch while short of the count, parking on the error state rather
   * than re-firing against a failing page (the isError guard pattern). */
  const [feedPagesWanted] = useState(readCaptureFeedPages)
  const feedPagesFetched = useRef(0)
  useEffect(() => {
    if (feedPagesFetched.current >= feedPagesWanted - 1) return
    if (!hasNextPage || isFetchingNextPage || inbox.isError) return
    feedPagesFetched.current += 1
    void fetchNextPage()
  }, [feedPagesWanted, hasNextPage, isFetchingNextPage, inbox.isError, fetchNextPage])
  /* A persistently failing page must park on the retry state: without the
   * isError guard this re-fires forever (hasNextPage stays true while the
   * fetch keeps rejecting), spamming mail.listThreads and never showing
   * "Couldn't load more stories". */
  useEffect(() => {
    if (tab !== 'all' && visible.length === 0 && hasNextPage && !isFetchingNextPage && !inbox.isError) {
      void fetchNextPage()
    }
  }, [tab, visible.length, hasNextPage, isFetchingNextPage, inbox.isError, fetchNextPage])

  /* The shared Peek owns Esc dismiss and focus restore, so no hand-rolled
   * Esc listener lives here. open() records the opener synchronously — the
   * board goes inert in the same commit, which blurs the focused card
   * before the peek mounts — and spends the capture knob, so a later page
   * never pops a peek the user already dismissed. */
  const openerRef = useRef<HTMLElement | null>(null)
  const peekCloseRef = useRef<HTMLButtonElement | null>(null)
  const [capturePeekId] = useState(() => readCaptureParam('mokiFeedPeek'))
  const capturePeekDone = useRef(false)
  const open = (thread: ThreadSummary): void => {
    if (document.activeElement instanceof HTMLElement) openerRef.current = document.activeElement
    capturePeekDone.current = true
    setPeek({ account: thread.account, id: thread.id })
  }

  /* The capture knob opens the peek at rest once its id resolves against
   * the threads that have arrived (extra ?mokiFeedPages= pages compose —
   * a later page can still deliver the match). Unknown ids warn once the
   * listing settles — parked or errored — and stay shut; firing exactly
   * once keeps a dismissed peek closed instead of reopening it. */
  useEffect(() => {
    if (capturePeekId == null || capturePeekDone.current || peek != null) return
    const match = inbox.threads.find((thread) => thread.id === capturePeekId)
    if (match !== undefined) {
      capturePeekDone.current = true
      setPeek({ account: match.account, id: match.id })
      return
    }
    if (!inbox.isPending && !inbox.isFetchingNextPage && (!hasNextPage || inbox.isError)) {
      capturePeekDone.current = true
      console.warn(`[capture] ignoring mokiFeedPeek="${capturePeekId}" — unknown thread id`)
    }
  }, [capturePeekId, peek, inbox.threads, inbox.isPending, inbox.isFetchingNextPage, inbox.isError, hasNextPage])

  const retryAll = (): void => {
    void inbox.refetch()
    void accountsQuery.refetch()
  }
  const [captureStatusAddress] = useState(() => readCaptureParam('mokiFeedStatus'))
  const status = statusNote(
    captureStatusAddress == null
      ? inbox.unreachable
      : [...new Set([...inbox.unreachable, captureStatusAddress])],
    inbox.authExpired,
    accountsQuery.isError
  )

  /* The status popover opens under its toolbar icon; the anchor's rect is
   * captured at toggle time, so the dialog rides where the icon was when
   * pressed (it is closed by Escape, an outside press, Retry, or the peek
   * grabbing the click that opened it). */
  const [statusPosition, setStatusPosition] = useState<{ x: number; y: number } | null>(null)
  const statusButtonRef = useRef<HTMLButtonElement | null>(null)
  const statusOpen = statusPosition != null
  const closeStatusPopover = (refocus = true): void => {
    setStatusPosition(null)
    if (refocus) statusButtonRef.current?.focus()
  }
  const toggleStatusPopover = (): void => {
    if (statusPosition != null) {
      closeStatusPopover()
      return
    }
    const anchor = statusButtonRef.current
    if (anchor == null) return
    setStatusPosition(placeStatusPopover(anchor.getBoundingClientRect()))
  }
  /* A successful retry makes `status` itself go null, unmounting the
   * popover without anyone pressing Escape — the stored position must go
   * with it, or the NEXT account failure would pop the dialog open on its
   * own at the old coordinates. */
  useEffect(() => {
    if (status == null) setStatusPosition(null)
  }, [status])
  /* The popover is fixed to the viewport while its anchor rides the
   * toolbar: a resize moves the icon without moving the dialog, so
   * re-measure rather than let it drift off its anchor. */
  useEffect(() => {
    if (!statusOpen) return
    const onResize = (): void => {
      const anchor = statusButtonRef.current
      if (anchor == null) return
      setStatusPosition(placeStatusPopover(anchor.getBoundingClientRect()))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [statusOpen])
  /* The capture knob opens the popover at rest: the anchor's rect only
   * exists after the icon mounted, so this measures on mount instead of
   * at press time. */
  useEffect(() => {
    if (captureStatusAddress == null) return
    const anchor = statusButtonRef.current
    if (anchor == null) return
    setStatusPosition(placeStatusPopover(anchor.getBoundingClientRect()))
  }, [captureStatusAddress])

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
    /* Sections ride through the primitive as rows, so the sentinel,
      * loading and error rows keep working — a degenerate empty instance
      * would void the stable-key and endLabel contracts. Account problems
      * surface as the toolbar's status icon, never a banner above the grid. */
    body = (
      <InfiniteList
        items={sections}
        keyOf={(section, index) => {
          const first = section.threads[0]
          return first === undefined
            ? `empty-${index}`
            : `${section.kind}-${first.account}/${first.id}-${index}`
        }}
        renderItem={(section, index) => <FeedSectionView section={section} index={index} onOpen={open} />}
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
        className="moki-feed-sections"
        data-testid="feed-sections"
      />
    )
  }

  return (
    <div className="moki-feed-lens" data-testid="feed-lens">
      {/* Figma 348:4916: the toolbar is a bare row on the backdrop — no glass
        * surface of its own, only the segment track and icon buttons. It
        * floats over the scroll (position: absolute in the CSS), so the
        * scroll runs the full column and cards slide under it. */}
      <div className="moki-feed-toolbar" data-testid="feed-toolbar" inert={peek != null}>
        <SegmentGroup
          label="Feed filter"
          value={tab}
          options={TAB_OPTIONS}
          onChange={(value) => setTab(value as FeedTab)}
          variant="track"
        />
        <span className="moki-feed-toolbar-spacer" aria-hidden="true" />
        {status == null ? null : (
          <IconButton
            ref={statusButtonRef}
            icon="notifications"
            label={status.label}
            aria-haspopup="dialog"
            aria-expanded={statusPosition != null}
            onClick={toggleStatusPopover}
          />
        )}
        <IconButton icon="search" label="Search feed" aria-disabled="true" />
        <IconButton icon="sidebar-right" label="Toggle inspector" onClick={toggleInspector} />
      </div>
      {status != null && statusPosition != null ? (
        <FeedStatusPopover
          status={status}
          anchorRef={statusButtonRef}
          position={statusPosition}
          onRetry={retryAll}
          onClose={closeStatusPopover}
        />
      ) : null}
      <div className="moki-feed-scroll" data-testid="feed-scroll" inert={peek != null}>
        <div className="moki-feed-content">{body}</div>
      </div>
      {peek == null ? null : (
        <Peek
          label={peekThread === undefined ? 'Thread preview' : `Thread preview: ${titleOf(peekThread)}`}
          onDismiss={() => setPeek(null)}
          returnFocusRef={openerRef}
          initialFocusRef={peekCloseRef}
          data-testid="feed-peek"
        >
          <div className="moki-feed-peek-bar">
            <IconButton ref={peekCloseRef} icon="x" label="Close preview" onClick={() => setPeek(null)} />
          </div>
          <div className="moki-feed-peek-thread">
            <ThreadPane selection={peek} anchor="top" />
          </div>
        </Peek>
      )}
    </div>
  )
}
