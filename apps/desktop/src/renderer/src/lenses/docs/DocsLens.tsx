import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { DocItem, DocSource } from '../../../../../../../packages/protocol/src/index'
import { GlassPane, Icon, QuietButton, QuietState, SegmentGroup, type SegmentOption, Text } from '../../ui'
import { DocPreview } from './DocPreview'
import { DOC_SOURCES, DOC_SOURCE_LABEL, isPreviewable } from './fixtures'
import { DocMark, SourceMark } from './DocMark'
import { useDocsRecents, type DocsRecents } from './useDocsRecents'
import { callBridge, getBridge } from '../../rpc/bridge'
import { NotionSignedOutExplainer } from './NotionAuth'
import { DriveSignedOutExplainer } from './GoogleAuth'
import { CraftSignedOutExplainer } from './CraftAuth'
import '../mail/InboxLayout.css'
import './DocsLens.css'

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

/* Shared sign-out affordance for the signed-in notion/craft tabs: one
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

/* Toolbar sign-out per source tab: Drive has none (its credential lives
 * in the Google flow alone), notion/craft share one button. Props only —
 * the lens renders one keyed DocsSignOutButton from them, so busy/failed
 * state never bleeds across sources. */
const TOOLBAR_SIGN_OUT: Record<
  DocSource,
  { source: DocSource; method: 'notion.signOut' | 'craftConnect.signOut' } | null
> = {
  drive: null,
  notion: { source: 'notion', method: 'notion.signOut' },
  craft: { source: 'craft', method: 'craftConnect.signOut' }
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

/* Capture override for the active tab (dev only, via ?mokiTab=, mirroring
 * the day lens's ?mokiRange=): an unknown value warns and keeps All. */
type DocsTab = 'all' | DocSource

function initialTab(): DocsTab {
  try {
    const raw = queryParam('mokiTab')?.toLowerCase()
    if (raw === undefined) return 'all'
    if (raw === 'all') return 'all'
    if (DOC_SOURCES.includes(raw as DocSource)) return raw as DocsTab
    console.warn(`[capture] unknown MOKI_TAB="${raw}", using All`)
  } catch {
    /* Non-browser environment: default. */
  }
  return 'all'
}

const TAB_OPTIONS: SegmentOption[] = [
  { value: 'all', label: 'All' },
  { value: 'notion', label: 'Notion' },
  { value: 'craft', label: 'Craft' },
  { value: 'drive', label: 'Drive' }
]

/* Recency across sources: newest first, an unparseable stamp reading as
 * the oldest. Stable, so equal stamps keep their source order. */
function byRecency(a: DocItem, b: DocItem): number {
  const ta = Date.parse(a.updatedAt)
  const tb = Date.parse(b.updatedAt)
  return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta)
}

/* Skeleton lines at the row inset, shared by a loading tab and the All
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
  onSelect
}: {
  doc: DocItem
  selected: boolean
  onSelect: (doc: DocItem) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={selected ? 'moki-docs-row selected-lit' : 'moki-docs-row'}
      data-testid={`docs-row-${doc.id}`}
      aria-current={selected}
      onClick={() => onSelect(doc)}
    >
      <DocMark doc={doc} />
      <Text variant="body" className="moki-docs-row-title">
        {doc.title}
      </Text>
    </button>
  )
}

/* One-line failure notice under a tab's rows: the app's established
 * list-failure banner shape (cf ThreadList), adapted per source. */
function SourceNotice({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="moki-thread-list-banner" role="status">
      <Icon name="notifications" size={16} />
      <Text variant="small">{text}</Text>
    </div>
  )
}

/* One source's tab content: rows when ready (newest first), skeletons
 * while loading, the full signed-out affordance when signed out, and the
 * one-line partial/unreachable notices over whatever rows survived.
 * The tab itself names the source, so there is no section head. */
function SourceList({
  source,
  query,
  selectedId,
  onSelect
}: {
  source: DocSource
  query: DocsRecents
  selectedId: string | null
  onSelect: (doc: DocItem) => void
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
      {[...query.items].sort(byRecency).map((doc) => (
        <DocRow key={doc.id} doc={doc} selected={doc.id === selectedId} onSelect={onSelect} />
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

/* All-tab stand-in for a source with nothing to show: one compact muted
 * row that hops to the source's tab, where the connect form, the failure
 * notice, or the tab's own empty state lives. Copy is the caller's —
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

/* Copy for one source's All-tab stand-in: a healthy source with rows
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

/* Docs lens: one recency-merged list beside the preview pane, mirroring
 * the Messages 2-up. The tab bar (All / Notion / Craft / Drive) filters
 * the list; All interleaves every source's rows newest-first and offers
 * a compact hop-to-tab row for any source with nothing to list. One
 * selection across the previewable rows (openUrl non-empty) replaces the
 * right pane per click; a Craft row with no validated clickableLink (empty
 * openUrl) opens in the native app via openExternal and never touches the
 * selection. Fixtures carry the UX only with no bridge (tests,
 * plain browser, captures); live listing owns every bridge session. */
export function DocsLens(): React.JSX.Element {
  const drive = useDocsRecents('drive')
  const notion = useDocsRecents('notion')
  const craft = useDocsRecents('craft')
  const [preference] = useState(preferredDocId)
  const [tab, setTab] = useState<DocsTab>(initialTab)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /* Whether the user has picked a row this mount. Gates the initial
   * auto-select: once a pick exists, a stale id clears to the empty state
   * instead of silently reassigning to another doc. */
  const [hasPicked, setHasPicked] = useState(false)

  const sections = useMemo(() => {
    const bySource: Record<DocSource, DocsRecents> = { drive, notion, craft }
    return DOC_SOURCES.map((source) => ({ source, query: bySource[source] }))
  }, [drive, notion, craft])
  const all = useMemo(() => sections.flatMap(({ query }) => query.items), [sections])
  /* The merged list, newest first across sources — what All renders.
   * A pick resolves against it regardless of the active tab, so a pick
   * made on one tab still previews on another. */
  const sorted = useMemo(() => [...all].sort(byRecency), [all])
  const previewable = useMemo(() => sorted.filter(isPreviewable), [sorted])
  /* The active tab's own rows, newest first: the auto-select walks this,
   * so before any pick the preview shows a row the list can light. */
  const activeQuery =
    tab === 'all' ? null : (sections.find(({ source }) => source === tab)?.query ?? null)
  const activeItems = useMemo(
    () => (activeQuery === null ? sorted : [...activeQuery.items].sort(byRecency)),
    [activeQuery, sorted]
  )
  const activePreviewable = useMemo(() => activeItems.filter(isPreviewable), [activeItems])

  /* A picked row that vanishes (signed-out, refetch) clears the selection —
   * the preview goes empty rather than swapping unprompted. The synthetic
   * Craft home pick is exempt: it never appears in `all`. */
  useEffect(() => {
    if (selectedId === CRAFT_HOME_DOC.id) return
    if (hasPicked && selectedId !== null && !all.some((doc) => doc.id === selectedId)) {
      setSelectedId(null)
    }
  }, [all, hasPicked, selectedId])

  const selected: DocItem | null = useMemo(() => {
    if (selectedId === CRAFT_HOME_DOC.id) return CRAFT_HOME_DOC
    if (selectedId !== null) return previewable.find((doc) => doc.id === selectedId) ?? null
    if (hasPicked) return null
    /* The capture pin names one row outright and wins across tabs; an
     * unknown pin falls back to the tab's own first row. */
    if (preference !== undefined) {
      const pinned = previewable.find((doc) => doc.id === preference)
      if (pinned !== undefined) return pinned
    }
    return activePreviewable[0] ?? null
  }, [previewable, activePreviewable, selectedId, preference, hasPicked])

  function handleSelect(doc: DocItem): void {
    /* A Craft row with no validated clickableLink (empty openUrl,
     * native-app open) never touches the selection —
     * it opens externally and the preview stays where it was. */
    if (!isPreviewable(doc)) {
      if (doc.deepLink) {
        getBridge()?.openExternal(doc.deepLink).catch(() => undefined)
      }
      return
    }
    setSelectedId(doc.id)
    setHasPicked(true)
  }

  /* Notion and Craft carry their sign-out on their own tab; Drive has
   * none. Both need the bridge; fixture mode (plain browser, captures)
   * stays clean without them. */
  const hasBridge = getBridge() !== null
  const signOutProps =
    activeQuery !== null &&
    (tab === 'notion' || tab === 'craft') &&
    hasBridge &&
    activeQuery.status !== 'loading' &&
    activeQuery.status !== 'signed-out'
      ? TOOLBAR_SIGN_OUT[tab]
      : null

  return (
    <div className="moki-inbox-lens">
      <GlassPane className="moki-inbox-list" data-testid="docs-list-pane">
        <div className="moki-docs-toolbar">
          <SegmentGroup
            label="Doc source"
            value={tab}
            options={TAB_OPTIONS}
            onChange={(next) => setTab(next as DocsTab)}
          />
          {/* Keyed by tab: the busy/failed state belongs to one source's
           * attempt and must not bleed into another source's button. */}
          {signOutProps !== null && <DocsSignOutButton key={tab} {...signOutProps} />}
        </div>
        <div className="moki-docs-scroll">
          {tab === 'all' ? (
            <div className="moki-docs-tab-content">
              {sorted.map((doc) => (
                <DocRow key={doc.id} doc={doc} selected={doc.id === selected?.id} onSelect={handleSelect} />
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
                  <SourceHopRow key={source} source={source} text={text} onOpenTab={setTab} />
                )
              })}
            </div>
          ) : (
            <SourceList
              source={tab}
              query={activeQuery ?? { items: [], status: 'loading' }}
              selectedId={selected?.id ?? null}
              onSelect={handleSelect}
            />
          )}
        </div>
      </GlassPane>
      <GlassPane className="moki-inbox-thread" data-testid="docs-preview-pane">
        <DocPreview doc={selected} />
      </GlassPane>
    </div>
  )
}
