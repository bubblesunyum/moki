import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'
import { ContextMenu, GlassPane, Icon, QuietButton, QuietState, Text } from '../../ui'
import type { ContextMenuItem } from '../../ui'
import { clampMenuPosition } from '../../ui/ContextMenu'
import { DocPreview } from './DocPreview'
import { DOC_SOURCES, DOC_SOURCE_LABEL, isPreviewable } from './fixtures'
import { DocMark, SourceMark } from './DocMark'
import { useDocsRecents, type DocsRecents } from './useDocsRecents'
import { callBridge, getBridge } from '../../rpc/bridge'
import { useScreenSelection } from '../../shell/screenHistory'
import {
  clearPendingOpen,
  DOCS_LAST_DOC_KEY,
  loadPendingOpenId,
  notifyDocSelected,
  readLastDocId,
  resolvePinnedDocs,
  sidebarPinStore,
  subscribeDocOpen,
  topPinStore,
  usePinStore
} from './docsPins'
import { NotionSignedOutExplainer } from './NotionAuth'
import { DriveSignedOutExplainer } from './GoogleAuth'
import { CraftSignedOutExplainer } from './CraftAuth'
import './DocsLens.css'
import './docsPins.css'

function queryParam(name: string): string | undefined {
  const raw = new URLSearchParams(window.location.search).get(name)?.trim()
  return raw === null || raw === undefined || raw === '' ? undefined : raw
}

/* Synthetic Craft home selection (mok-8uu.11/8uu.6): empty-unreachable
 * Craft (no credential to fix) offers Open Craft, which selects this doc
 * and loads the Craft home page in the preview pane for browsing.
 * Presentation, not contract data — it lives here, not in fixtures.ts,
 * and never appears in any tab's items (resolved by id outside
 * `all`). Signed-out Craft instead shows the paste-once Connect form; live
 * Craft rows preview in the pane like Notion, and only a row with no
 * validated clickableLink (empty openUrl, including legacy no-space
 * credentials) opens natively via its deepLink. */
const CRAFT_HOME_DOC: DocItem = {
  id: 'craft-home',
  title: 'Craft',
  source: 'craft',
  updatedAt: new Date(0).toISOString(),
  openUrl: 'https://www.craft.do'
}

function OpenCraftAction({ onSelect }: { onSelect: (doc: DocItem) => void }): React.JSX.Element {
  return (
    <QuietButton type="button" onClick={() => onSelect(CRAFT_HOME_DOC)}>
      Open Craft
    </QuietButton>
  )
}

/* Shared sign-out affordance for the signed-in notion/craft lists: one
 * button, one optimistic empty-flip, one failure one-liner. The
 * two sources differ only in method and query key, carried as props. */
export function DocsSignOutButton({
  source,
  method
}: {
  source: DocSource
  method: 'notion.signOut' | 'craftConnect.signOut'
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function signOut(): Promise<void> {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      await callBridge(method)
      queryClient.setQueryData(['rpc', 'docs.listRecents', { source }], {
        items: [],
        signedOut: true,
        unreachable: false
      })
      await queryClient.invalidateQueries({ queryKey: ['rpc', 'docs.listRecents'] })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="moki-docs-signout">
      <QuietButton type="button" onClick={() => void signOut()} disabled={busy}>
        {busy ? 'Signing out…' : 'Sign out'}
      </QuietButton>
      {failed && (
        <Text variant="small" as="span" role="status">
          Couldn't sign out
        </Text>
      )}
    </span>
  )
}

/* Popover sign-out per source list: Drive has none (its credential lives
 * in the Google flow alone), notion/craft share one button. Props only —
 * the lens renders one keyed DocsSignOutButton from them, so busy/failed
 * state never bleeds across sources. */
const LIST_SIGN_OUT: Record<
  DocSource,
  { source: DocSource; method: 'notion.signOut' | 'craftConnect.signOut' } | null
> = {
  drive: null,
  notion: { source: 'notion', method: 'notion.signOut' },
  craft: { source: 'craft', method: 'craftConnect.signOut' }
}

/* Which popover sign-out to show, if any: notion/craft carry their own
 * sign-out on their list (see above); Drive has none, fixture mode with
 * no bridge stays clean, and loading/signed-out lists show their own
 * states instead. */
function signOutFor(
  open: DocsTab | null,
  query: DocsRecents | null,
  hasBridge: boolean
): { source: DocSource; method: 'notion.signOut' | 'craftConnect.signOut' } | null {
  if (open !== 'notion' && open !== 'craft') return null
  if (!hasBridge || query === null) return null
  if (query.status === 'loading' || query.status === 'signed-out') return null
  return LIST_SIGN_OUT[open]
}

/* One signed-out geometry for every source: statement, browser-approval
 * control, one quiet note. The three differ only in copy and control. */
const SIGNED_OUT_AFFORDANCE: Record<
  DocSource,
  { text: string; label: string; auth: React.JSX.Element }
> = {
  drive: {
    text: 'Connect Drive to list docs',
    label: 'Drive needs sign-in',
    auth: <DriveSignedOutExplainer />
  },
  notion: {
    text: 'Connect Notion to list docs',
    label: 'Notion needs sign-in',
    auth: <NotionSignedOutExplainer />
  },
  craft: {
    text: 'Connect Craft to list docs',
    label: 'Craft needs sign-in',
    auth: <CraftSignedOutExplainer />
  }
}

/* Capture override (dev only, via ?mokiDoc= on the startup URL): preselects
 * the fixture row with that id once rows arrive, so screenshots can pin
 * a preview. Unknown ids fall back to the first row. */
function preferredDocId(): string | undefined {
  try {
    return queryParam('mokiDoc')
  } catch {
    return undefined
  }
}

/* Last picked doc: written on every pick, read on mount (docsPins
 * .readLastDocId) and by the sidebar pins (docsPins.DOCS_LAST_DOC_KEY) to
 * light the open doc. Restored on mount so the lens reopens where the
 * user left it. The ?mokiDoc pin still wins over it; a stored id that no
 * longer resolves falls back to auto-select. */

/* Capture override for the open list (dev only, via ?mokiTab=, mirroring
 * the day lens's ?mokiRange=): opens that list's popover on load, so
 * captures can show it. The knob never influences selection — it only
 * decides which popover is open on mount. An unknown value warns and
 * opens All. */
type DocsTab = 'all' | DocSource

function initialOpen(): DocsTab | null {
  const raw = queryParam('mokiTab')
  if (raw === undefined) return null
  const lowered = raw.toLowerCase()
  if (lowered === 'all' || DOC_SOURCES.includes(lowered as DocSource)) {
    return lowered as DocsTab
  }
  console.warn(`[capture] unknown MOKI_TAB="${lowered}", using All`)
  return 'all'
}

const NAV_ORDER: DocsTab[] = ['all', 'notion', 'craft', 'drive']

const DOC_TAB_LABEL: Record<DocsTab, string> = { all: 'All', ...DOC_SOURCE_LABEL }

/* A pick is one back/forward step: reopening the same doc (or a refetch
 * handing back a fresh row object for it) must never add a duplicate. */
function sameDoc(a: DocItem | null, b: DocItem | null): boolean {
  return a?.id === b?.id
}

/* Recency across sources: newest first, an unparseable stamp reading as
 * the oldest. Stable, so equal stamps keep their source order. */
function byRecency(a: DocItem, b: DocItem): number {
  const ta = Date.parse(a.updatedAt)
  const tb = Date.parse(b.updatedAt)
  return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta)
}

/* Skeleton lines at the row inset, shared by a loading list and the All
 * view's per-source loading rows. */
function DocsSkeletons({ lines, label }: { lines: number; label: string }): React.JSX.Element {
  return (
    <div className="moki-docs-skeletons" role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="moki-docs-skeleton" aria-hidden="true" />
      ))}
    </div>
  )
}

function DocRow({
  doc,
  selected,
  onSelect,
  onContextMenu
}: {
  doc: DocItem
  selected: boolean
  onSelect: (doc: DocItem) => void
  onContextMenu: (e: React.MouseEvent, doc: DocItem) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={selected ? 'moki-docs-row selected-lit' : 'moki-docs-row'}
      data-testid={`docs-row-${doc.id}`}
      aria-current={selected}
      onClick={() => onSelect(doc)}
      onContextMenu={(e) => {
        e.preventDefault()
        onContextMenu(e, doc)
      }}
    >
      <DocMark doc={doc} />
      <Text variant="body" className="moki-docs-row-title">
        {doc.title}
      </Text>
    </button>
  )
}

/* One pin-to-top tile (mok-2d0): the doc's mark above a single-line
 * truncated filename. Selected (picked) tiles light with the same two-class
 * idiom as rows. Right-click opens the tile menu (unpin, plus pin-to-sidebar
 * when not pinned there) — never selection. */
function DocTile({
  doc,
  selected,
  onSelect,
  onContextMenu
}: {
  doc: DocItem
  selected: boolean
  onSelect: (doc: DocItem) => void
  onContextMenu: (e: React.MouseEvent, doc: DocItem) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={selected ? 'moki-docs-tile selected-lit' : 'moki-docs-tile'}
      data-testid={`docs-tile-${doc.id}`}
      aria-current={selected}
      onClick={() => onSelect(doc)}
      onContextMenu={(e) => {
        e.preventDefault()
        onContextMenu(e, doc)
      }}
    >
      <span className="moki-docs-tile-mark" aria-hidden="true">
        <DocMark doc={doc} />
      </span>
      <Text variant="text" className="moki-docs-tile-title">
        {doc.title}
      </Text>
    </button>
  )
}

/* Pin-to-top grid: the resolved display docs (live row when the doc appears
 * in a loaded list, else the pin snapshot) as tiles. Renders nothing at all
 * when empty — no header, no gap, rows below start exactly where they do
 * today. */
function TopGrid({
  docs,
  selectedId,
  onSelect,
  onContextMenu
}: {
  docs: DocItem[]
  selectedId: string | null
  onSelect: (doc: DocItem) => void
  onContextMenu: (e: React.MouseEvent, doc: DocItem) => void
}): React.JSX.Element | null {
  if (docs.length === 0) return null
  return (
    <div className="moki-docs-top-grid" data-testid="docs-top-grid">
      {docs.map((doc) => (
        <DocTile
          key={doc.id}
          doc={doc}
          selected={doc.id === selectedId}
          onSelect={onSelect}
          onContextMenu={onContextMenu}
        />
      ))}
    </div>
  )
}

/* One-line failure notice under a list's rows: the app's established
 * list-failure banner shape (cf ThreadList), adapted per source. */
function SourceNotice({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="moki-thread-list-banner" role="status">
      <Icon name="notifications" size={16} />
      <Text variant="small">{text}</Text>
    </div>
  )
}

/* One source's list content: rows when ready (newest first), skeletons
 * while loading, the full signed-out affordance when signed out, and the
 * one-line partial/unreachable notices over whatever rows survived.
 * The popover names the source, so there is no section head. */
function SourceList({
  source,
  query,
  selectedId,
  onSelect,
  topDocs,
  onRowMenu,
  onTileMenu
}: {
  source: DocSource
  query: DocsRecents
  selectedId: string | null
  onSelect: (doc: DocItem) => void
  topDocs: DocItem[]
  onRowMenu: (e: React.MouseEvent, doc: DocItem) => void
  onTileMenu: (e: React.MouseEvent, doc: DocItem) => void
}): React.JSX.Element {
  if (query.status === 'loading') {
    return (
      <div
        className="moki-docs-tab-content"
        data-testid={`docs-tab-${source}`}
        aria-label={DOC_SOURCE_LABEL[source]}
      >
        <DocsSkeletons lines={3} label={`Loading ${DOC_SOURCE_LABEL[source]}`} />
      </div>
    )
  }
  if (query.status === 'signed-out') {
    return (
      <div
        className="moki-docs-tab-content"
        data-testid={`docs-tab-${source}`}
        aria-label={DOC_SOURCE_LABEL[source]}
      >
        <div className="moki-docs-tab-state">
          <QuietState
            icon="notes"
            text={SIGNED_OUT_AFFORDANCE[source].text}
            label={SIGNED_OUT_AFFORDANCE[source].label}
            align="start"
            padding="none"
          />
          <div className="moki-docs-auth">{SIGNED_OUT_AFFORDANCE[source].auth}</div>
        </div>
      </div>
    )
  }
  const notice =
    query.status === 'partial'
      ? "Couldn't refresh"
      : query.status === 'unreachable'
        ? `${DOC_SOURCE_LABEL[source]} is unreachable`
        : null
  return (
    <div
      className="moki-docs-tab-content"
      data-testid={`docs-tab-${source}`}
      aria-label={DOC_SOURCE_LABEL[source]}
    >
      <TopGrid docs={topDocs} selectedId={selectedId} onSelect={onSelect} onContextMenu={onTileMenu} />
      {[...query.items].sort(byRecency).map((doc) => (
        <DocRow key={doc.id} doc={doc} selected={doc.id === selectedId} onSelect={onSelect} onContextMenu={onRowMenu} />
      ))}
      {/* A healthy source with zero docs still says so — never a blank pane. */}
      {query.status === 'ready' && query.items.length === 0 && <SourceEmpty source={source} />}
      {notice !== null && <SourceNotice text={notice} />}
      {source === 'craft' && query.status === 'unreachable' && query.items.length === 0 && (
        <div className="moki-docs-tab-state">
          <OpenCraftAction onSelect={onSelect} />
        </div>
      )}
    </div>
  )
}

/* All-list stand-in for a source with nothing to show: one compact muted
 * row that hops to the source's list, where the connect form, the failure
 * notice, or the list's own empty state lives. Copy is the caller's —
 * it knows the query's status and row count. */
function SourceHopRow({
  source,
  text,
  onOpenTab
}: {
  source: DocSource
  text: string
  onOpenTab: (source: DocSource) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="moki-docs-row"
      data-testid={`docs-source-state-${source}`}
      onClick={() => onOpenTab(source)}
    >
      <SourceMark source={source} />
      <Text variant="body" tone="muted" className="moki-docs-row-title">
        {text}
      </Text>
    </button>
  )
}

/* Copy for one source's All-list stand-in: a healthy source with rows
 * renders nothing; every other state gets one honest line. */
function sourceStateText(source: DocSource, query: DocsRecents): string | null {
  if (query.status === 'ready') {
    return query.items.length === 0 ? `No recent ${DOC_SOURCE_LABEL[source]} docs` : null
  }
  if (query.status === 'signed-out') return `Connect ${DOC_SOURCE_LABEL[source]} to list docs`
  if (query.status === 'unreachable') return `${DOC_SOURCE_LABEL[source]} is unreachable`
  return `Couldn't refresh ${DOC_SOURCE_LABEL[source]}`
}

/* One quiet line when a signed-in source simply has no docs: never a
 * blank pane. */
function SourceEmpty({ source }: { source: DocSource }): React.JSX.Element {
  return (
    <div className="moki-docs-tab-state">
      <QuietState
        icon="notes"
        text="No recent docs"
        label={`No recent ${DOC_SOURCE_LABEL[source]} docs`}
        align="start"
        padding="none"
      />
    </div>
  )
}

/* Docs lens: webview-first. The preview fills the lens in its own rounded
 * container; a rounded source navbar (All / Notion / Craft / Drive) sits
 * at the lens's bottom edge. The navbar buttons are list-openers only:
 * each opens its list as a popover rising from the bar and never touches
 * the webview — All interleaves every source's rows newest-first with a
 * compact hop-to-list row for any source with nothing to list. Only
 * picking a row changes the preview. One selection across the previewable
 * rows (openUrl non-empty) replaces the preview per click; a Craft row
 * with no validated clickableLink (empty openUrl) opens in the native app
 * via openExternal and never touches the selection. Fixtures carry the UX
 * only with no bridge (tests, plain browser, captures); live listing owns
 * every bridge session. */
export function DocsLens(): React.JSX.Element {
  const drive = useDocsRecents('drive')
  const notion = useDocsRecents('notion')
  const craft = useDocsRecents('craft')
  const [preference] = useState(preferredDocId)
  const [storedId] = useState(readLastDocId)
  /* Which list's popover is open, if any. ?mokiTab= opens its list on
   * load for captures; otherwise the lens opens on the bare preview and
   * the navbar buttons toggle from there. Opening or closing a popover
   * never moves selection. */
  const [open, setOpen] = useState<DocsTab | null>(initialOpen)
  /* The picked doc, kept as the full row: the preview follows this object,
   * so a sign-out clearing its source's rows never moves the preview. */
  const [picked, setPicked] = useState<DocItem | null>(null)
  /* Whether the user has picked a row this mount. Gates the initial
   * auto-select: once a pick exists, a cleared pick stays empty instead
   * of silently reassigning to another doc. */
  const [hasPicked, setHasPicked] = useState(false)
  /* Window-chrome history for Docs: picks are browser-like page steps across
   * the preview (Back returns to the previous doc). The base step is the doc
   * the lens opens on; only a row/tile pick records a new one. */
  const restoreDoc = useCallback((entry: DocItem | null) => {
    setPicked(entry)
    setHasPicked(true)
  }, [])
  const footerRef = useRef<HTMLDivElement | null>(null)
  /* Navbar button elements by tab: the popover anchors its left edge to
   * the opened button's, and closing the popover returns focus here. */
  const navRefs = useRef(new Map<DocsTab, HTMLButtonElement>())
  const popoverRef = useRef<HTMLDivElement | null>(null)
  /* The popover's left edge in footer coordinates, measured when `open`
   * changes (see below) — null until the first measure. */
  const [anchorLeft, setAnchorLeft] = useState<number | null>(null)

  /* Pin stores (mok-29k sidebar, mok-2d0 top): module singletons with
   * subscribe, shared with the sidebar with no prop-drilling through Shell. */
  const topPins = usePinStore(topPinStore)
  const sidebarPins = usePinStore(sidebarPinStore)

  /* Sidebar pin clicks arrive as a pending id (survives the lens remount
   * when the click also switches lenses) or as a live event (the lens is
   * already mounted). */
  const [pendingId, setPendingId] = useState<string | null>(loadPendingOpenId)
  useEffect(() => subscribeDocOpen((id) => setPendingId(id)), [])

  /* A press outside the footer (navbar + popover) or Escape closes the
   * popover; a pick closes it through the row handler. */
  useEffect(() => {
    if (open === null) return
    const onPointerDown = (e: MouseEvent): void => {
      if (footerRef.current !== null && !footerRef.current.contains(e.target as Node)) {
        setOpen(null)
      }
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        /* The row/tile pin menu owns its own Escape — it closes itself and
         * must not drop the list popover underneath it. */
        if ((e.target as HTMLElement | null)?.closest?.('.moki-context-menu') != null) return
        setOpen(null)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  /* Per-button anchoring: the popover's left edge follows the opened
   * navbar button's left edge, clamped so the popover stays inside the
   * footer — its right edge never passes the navbar's right edge, its
   * left never goes negative. All naturally lands near left:0, Drive
   * naturally right-clamps. Measured on open only; window resizes keep
   * the last measure. */
  useEffect(() => {
    if (open === null) {
      setAnchorLeft(null)
      return
    }
    const footer = footerRef.current
    const button = navRefs.current.get(open)
    const popover = popoverRef.current
    if (footer === null || button === undefined || popover === null) return
    const footerBox = footer.getBoundingClientRect()
    const buttonBox = button.getBoundingClientRect()
    const popoverBox = popover.getBoundingClientRect()
    const maxLeft = Math.max(0, footerBox.width - popoverBox.width)
    setAnchorLeft(Math.max(0, Math.min(buttonBox.left - footerBox.left, maxLeft)))
  }, [open])

  /* Popover focus: opening moves focus to its first row, closing (a pick,
   * an outside press, Escape) returns it to the navbar button that
   * opened it. The popover renders after the nav in DOM order, so
   * forward Tab from the button reaches the rows natively. */
  const prevOpenRef = useRef<DocsTab | null>(null)
  useEffect(() => {
    if (open !== null) {
      popoverRef.current
        ?.querySelector<HTMLButtonElement>(
          '[data-testid^="docs-row-"], [data-testid^="docs-tile-"]'
        )
        ?.focus()
    } else if (prevOpenRef.current !== null) {
      navRefs.current.get(prevOpenRef.current)?.focus()
    }
    prevOpenRef.current = open
  }, [open])

  const sections = useMemo(() => {
    const bySource: Record<DocSource, DocsRecents> = { drive, notion, craft }
    return DOC_SOURCES.map((source) => ({ source, query: bySource[source] }))
  }, [drive, notion, craft])
  const all = useMemo(() => sections.flatMap(({ query }) => query.items), [sections])
  /* Pins are snapshots: fold live fields back into them whenever lists
   * load, so the sidebar (which has no live data of its own) shows current
   * titles and marks. No-op while nothing changed. */
  useEffect(() => {
    sidebarPinStore.refresh(all)
    topPinStore.refresh(all)
  }, [all])
  /* Capture override (dev only, via ?mokiPin= on the startup URL): pins
   * the rows with those ids (comma-separated) to the sidebar and the top
   * grids so screenshots can show the pin features. Waits for every
   * section to settle past loading so a named id is final, not merely
   * not-yet-arrived; unknown ids warn once and are skipped. Idempotent —
   * pin() no-ops for ids already pinned. */
  const [pinPreference] = useState(() => queryParam('mokiPin'))
  const capturePinnedRef = useRef(false)
  useEffect(() => {
    if (capturePinnedRef.current || pinPreference === undefined) return
    if (all.length === 0) return
    if (sections.some(({ query }) => query.status === 'loading')) return
    capturePinnedRef.current = true
    for (const id of pinPreference.split(',')) {
      const trimmed = id.trim()
      if (trimmed === '') continue
      const doc = all.find((row) => row.id === trimmed)
      if (doc === undefined) {
        console.warn(`[capture] unknown MOKI_PIN="${trimmed}", skipped`)
        continue
      }
      sidebarPinStore.pin(doc)
      topPinStore.pin(doc)
    }
  }, [all, sections, pinPreference])
  /* The merged list, newest first across sources — what All renders.
   * A pick holds its full row, so it previews regardless of which lists
   * are open. */
  const sorted = useMemo(() => [...all].sort(byRecency), [all])
  const previewable = useMemo(() => sorted.filter(isPreviewable), [sorted])
  /* Pin-to-top grids (mok-2d0): resolved display docs — the live row when
   * the doc appears in a loaded list, else the pin snapshot. The All grid
   * carries every pin; each source grid carries its own. */
  const allTopDocs = useMemo(() => resolvePinnedDocs(sorted, topPins), [sorted, topPins])
  const topDocsBySource = useMemo(() => {
    const bySource = {} as Record<DocSource, DocItem[]>
    for (const source of DOC_SOURCES) bySource[source] = resolvePinnedDocs(sorted, topPins, source)
    return bySource
  }, [sorted, topPins])
  const openQuery =
    open === null || open === 'all'
      ? null
      : (sections.find(({ source }) => source === open)?.query ?? null)

  const selected: DocItem | null = useMemo(() => {
    if (picked !== null) return picked
    if (hasPicked) return null
    /* The capture pin names one row outright and wins across lists; an
     * unknown pin falls back to the merged list's own first row. */
    if (preference !== undefined) {
      return previewable.find((doc) => doc.id === preference) ?? previewable[0] ?? null
    }
    /* Otherwise the last pick wins over auto-pick; a stored id that no
     * longer resolves falls back to the merged list's own first row. The
     * auto-select runs once on mount only — opening or closing a popover
     * never re-runs it. */
    if (storedId !== undefined) {
      const stored = previewable.find((doc) => doc.id === storedId)
      if (stored !== undefined) return stored
    }
    return previewable[0] ?? null
  }, [previewable, picked, preference, storedId, hasPicked])

  const selectedId = selected?.id ?? null

  /* Window-chrome history for Docs: picks are browser-like page steps across
   * the preview (Back returns to the previous doc). The base is the doc the
   * merged list settles on — wait for every source before recording it, or
   * a later-arriving list could move the preview after the base froze. */
  const settled = sections.every(({ query }) => query.status !== 'loading')
  const { select: selectDoc, replace: replaceDoc } = useScreenSelection<DocItem | null>(
    'docs',
    selected,
    restoreDoc,
    sameDoc,
    { ready: settled }
  )

  /* A picked row that vanishes (refetch dropping it) clears the selection —
   * the preview goes empty rather than swapping unprompted. The synthetic
   * Craft home pick is exempt: it never appears in `all`. A signed-out
   * source is exempt too: signing out clears its rows but must not move
   * the preview. Pinned docs (either flavor) are exempt as well: a pin
   * stays openable from its snapshot until unpinned. */
  useEffect(() => {
    if (picked === null || picked.id === CRAFT_HOME_DOC.id) return
    if (all.some((doc) => doc.id === picked.id)) return
    if (sidebarPins.some((pin) => pin.id === picked.id)) return
    if (topPins.some((pin) => pin.id === picked.id)) return
    /* A retained history entry restores before the lists finish loading; it
     * has not vanished merely because its source has not arrived yet. */
    if (!settled) return
    const section = sections.find(({ source }) => source === picked.source)
    if (section !== undefined && section.query.status === 'signed-out') return
    setPicked(null)
    /* Keep the history slot honest: Forward must not resurrect a doc its
     * source no longer lists. */
    replaceDoc(null)
  }, [all, picked, sections, sidebarPins, topPins, settled, replaceDoc])

  /* The lens tells the sidebar which doc the preview shows, so sidebar
   * pins light the open doc (mok-29k). */
  useEffect(() => {
    notifyDocSelected(selectedId)
  }, [selectedId])

  /* Navbar buttons are list-openers only: clicking one opens its popover
   * (or toggles it closed) and never touches the webview. */
  function handleNavClick(next: DocsTab): void {
    setOpen((current) => (current === next ? null : next))
  }

  function handleSelect(doc: DocItem): void {
    /* A Craft row with no validated clickableLink (empty openUrl,
     * native-app open) never touches the selection —
     * it opens externally and the preview stays where it was. Either way
     * the pick dismisses the list. */
    if (!isPreviewable(doc)) {
      if (doc.deepLink) {
        getBridge()?.openExternal(doc.deepLink).catch(() => undefined)
      }
      setOpen(null)
      return
    }
    /* `selectDoc` seeds what the preview was showing (if the base has not
     * recorded yet) and pushes the pick, restoring it through restoreDoc —
     * the picked object and the history entry never drift apart. */
    selectDoc(doc)
    setOpen(null)
    try {
      window.localStorage.setItem(DOCS_LAST_DOC_KEY, doc.id)
    } catch {
      /* Storage blocked — the lens still previews, it just won't restore. */
    }
  }

  /* A pending sidebar-pin open (mok-29k): resolves against the live rows
   * first, else the sidebar snapshot, so a vanished doc still opens from
   * its pin. While rows are still loading the pending id waits; once every
   * list settled without it, the id is stale and clears. Consuming the id
   * goes through handleSelect, so a pin open persists and previews exactly
   * like a pick — without the lens remount dropping it. */
  useEffect(() => {
    if (pendingId === null) return
    const target =
      all.find((doc) => doc.id === pendingId) ??
      sidebarPins.find((pin) => pin.id === pendingId) ??
      topPins.find((pin) => pin.id === pendingId)
    if (target === undefined) {
      if (sections.every(({ query }) => query.status !== 'loading')) {
        clearPendingOpen()
        setPendingId(null)
      }
      return
    }
    clearPendingOpen()
    setPendingId(null)
    handleSelect(target)
    /* handleSelect is a fresh closure every render; the pending id gates
     * re-runs, so omitting it from deps is safe. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingId, all, sidebarPins, topPins, sections])

  /* Row/tile right-click menus (mok-29k, mok-2d0): one shared menu state,
   * positioned at the press. Pin actions only touch the pin stores — they
   * never move selection or close the list popover. */
  const [menu, setMenu] = useState<{
    doc: DocItem
    origin: 'row' | 'tile'
    x: number
    y: number
  } | null>(null)

  function openPinMenu(e: React.MouseEvent, doc: DocItem, origin: 'row' | 'tile'): void {
    e.preventDefault()
    const { x, y } = clampMenuPosition(e.clientX, e.clientY)
    setMenu({ doc, origin, x, y })
  }

  function handleRowMenu(e: React.MouseEvent, doc: DocItem): void {
    openPinMenu(e, doc, 'row')
  }

  function handleTileMenu(e: React.MouseEvent, doc: DocItem): void {
    openPinMenu(e, doc, 'tile')
  }

  /* One menu, both pin flavors, honest state: an already-pinned flavor
   * flips its item to Unpin. Tiles only exist for pinned docs, so the tile
   * menu offers Unpin from top (plus Pin to sidebar when not pinned there). */
  const menuItems: ContextMenuItem[] = useMemo(() => {
    if (menu === null) return []
    const topPinned = topPins.some((pin) => pin.id === menu.doc.id)
    const sidebarPinned = sidebarPins.some((pin) => pin.id === menu.doc.id)
    if (menu.origin === 'tile') {
      const items: ContextMenuItem[] = []
      if (!sidebarPinned) {
        items.push({
          id: 'pin-sidebar',
          label: 'Pin to sidebar',
          icon: 'pin',
          onSelect: () => sidebarPinStore.pin(menu.doc)
        })
      }
      items.push({
        id: 'unpin-top',
        label: 'Unpin from top',
        icon: 'pin',
        onSelect: () => topPinStore.unpin(menu.doc.id)
      })
      return items
    }
    return [
      {
        id: 'pin-top',
        label: topPinned ? 'Unpin from top' : 'Pin to top',
        icon: 'pin',
        onSelect: () => {
          if (topPinned) topPinStore.unpin(menu.doc.id)
          else topPinStore.pin(menu.doc)
        }
      },
      {
        id: 'pin-sidebar',
        label: sidebarPinned ? 'Unpin from sidebar' : 'Pin to sidebar',
        icon: 'pin',
        onSelect: () => {
          if (sidebarPinned) sidebarPinStore.unpin(menu.doc.id)
          else sidebarPinStore.pin(menu.doc)
        }
      }
    ]
  }, [menu, topPins, sidebarPins])

  /* Notion and Craft carry their sign-out on their own list; Drive has
   * none. Both need the bridge; fixture mode (plain browser, captures)
   * stays clean without them. */
  const hasBridge = getBridge() !== null
  const signOutProps = signOutFor(open, openQuery, hasBridge)

  return (
    <div className="moki-docs-lens">
      <GlassPane className="moki-docs-stage" data-testid="docs-preview-pane">
        <DocPreview doc={selected} />
      </GlassPane>
      <div className="moki-docs-footer" ref={footerRef}>
        <nav className="moki-docs-navbar" aria-label="Doc source">
          {NAV_ORDER.map((value) => (
            <button
              key={value}
              type="button"
              data-testid={`docs-nav-${value}`}
              aria-expanded={open === value}
              aria-controls="moki-docs-popover"
              className={open === value ? 'moki-docs-nav-btn selected-lit' : 'moki-docs-nav-btn'}
              ref={(el) => {
                if (el !== null) navRefs.current.set(value, el)
                else navRefs.current.delete(value)
              }}
              onClick={() => handleNavClick(value)}
            >
              <span className="lens-text">{DOC_TAB_LABEL[value]}</span>
            </button>
          ))}
        </nav>
        {open !== null && (
          <div
            id="moki-docs-popover"
            data-testid="docs-popover"
            ref={popoverRef}
            role="dialog"
            aria-label={`${DOC_TAB_LABEL[open]} docs`}
            className="moki-docs-popover"
            style={anchorLeft === null ? undefined : { left: anchorLeft }}
          >
            <div className="moki-docs-popover-scroll">
              {/* Keyed by list: the busy/failed state belongs to one
               * source's attempt and must not bleed into another's. */}
              {signOutProps !== null && (
                <div className="moki-docs-popover-tools">
                  <DocsSignOutButton key={open} {...signOutProps} />
                </div>
              )}
              {open === 'all' ? (
                <div className="moki-docs-tab-content" data-testid="docs-tab-all" aria-label="All docs">
                  <TopGrid
                    docs={allTopDocs}
                    selectedId={selected?.id ?? null}
                    onSelect={handleSelect}
                    onContextMenu={handleTileMenu}
                  />
                  {sorted.map((doc) => (
                    <DocRow
                      key={doc.id}
                      doc={doc}
                      selected={doc.id === selected?.id}
                      onSelect={handleSelect}
                      onContextMenu={handleRowMenu}
                    />
                  ))}
                  {sections.map(({ source, query }) => {
                    if (query.status === 'loading') {
                      return (
                        <DocsSkeletons
                          key={source}
                          lines={2}
                          label={`Loading ${DOC_SOURCE_LABEL[source]}`}
                        />
                      )
                    }
                    const text = sourceStateText(source, query)
                    return text === null ? null : (
                      <SourceHopRow
                        key={source}
                        source={source}
                        text={text}
                        onOpenTab={(next) => setOpen(next)}
                      />
                    )
                  })}
                </div>
              ) : (
                <SourceList
                  source={open}
                  query={openQuery ?? { items: [], status: 'loading' }}
                  selectedId={selected?.id ?? null}
                  onSelect={handleSelect}
                  topDocs={topDocsBySource[open]}
                  onRowMenu={handleRowMenu}
                  onTileMenu={handleTileMenu}
                />
              )}
            </div>
          </div>
        )}
        {/* Row/tile pin menu: positioned at the press, inside the footer so
         * the footer's outside-press closer treats it as inside — a pin
         * action never closes the list popover. */}
        {menu !== null && (
          <ContextMenu
            label={`Pin options for ${menu.doc.title}`}
            items={menuItems}
            onClose={() => setMenu(null)}
            style={{ position: 'fixed', left: menu.x, top: menu.y, zIndex: 20 }}
          />
        )}
      </div>
    </div>
  )
}
