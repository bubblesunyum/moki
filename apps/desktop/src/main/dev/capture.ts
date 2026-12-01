import { writeFile } from 'node:fs/promises'
import type { BrowserWindow } from 'electron'

export interface CaptureSelection {
  threadId: string | undefined
  segment: string | undefined
  lens: string | undefined
  doc: string | undefined
  tab: string | undefined
  pin: string | undefined
  sidebar: string | undefined
  inspector: string | undefined
  range: string | undefined
  peek: string | undefined
  feedPeek: string | undefined
  atlasDetail: string | undefined
  atlasHover: string | undefined
  atlasArea: string | undefined
  scrollTo: string | undefined
  feedPages: string | undefined
  feedStatus: string | undefined
}

function trimToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

/* Dev-only capture selection: MOKI_THREAD=<thread id> opens that thread
 * instead of the first row; MOKI_SEGMENT=<email|text|...> opens that
 * Messages segment; MOKI_LENS=<lens id> opens that lens (e.g. day);
 * MOKI_DAY_RANGE=<today|tomorrow|week> opens that Day range;
 * MOKI_DOC=<docs row id> preselects that Docs fixture row once sections
 * arrive, so screenshots pin its preview (unknown ids fall back to the
 * first row, as the lens warns); MOKI_TAB=<all|notion|craft|drive> selects
 * that Docs list and opens its popover (unknown values warn and fall back
 * to All, still opened); MOKI_PIN=<row id[,row id…]> pins those Docs rows
 * to the sidebar and the top grids once sections arrive, so screenshots
 * show the pin features (unknown ids warn and are skipped);
 * MOKI_SIDEBAR=<1|0> / MOKI_INSPECTOR=<1|0> force the panel states for
 * the capture — the stored localStorage flags (which now persist across
 * runs on the pinned dev origin) must not decide what a screenshot
 * shows; MOKI_DAY_PEEK=<https url> opens the Web
 * tile's Peek on that URL.
 * MOKI_SCROLL_TO=<test id> scrolls that data-testid into view (tall
 * lenses: e.g. the Docs sections below the fold).
 * MOKI_FEED_PAGES=<n> fetches that many feed pages on load, so
 * below-the-fold feed states (the compact strip only exists once enough
 * threads have arrived) are on screen for MOKI_SCROLL_TO to pin.
 * MOKI_FEED_STATUS=<address> fakes that account as unreachable and opens
 * the toolbar status popover at rest, so captures can pin its surface
 * without a click (the popover's own dismissal handlers stay live).
 * MOKI_FEED_PEEK=<thread id> opens that feed thread in the peek overlay
 * at rest, exactly like a card click, once the id resolves against the
 * threads that have arrived (unknown ids warn and stay shut — never a
 * blank pane).
 * MOKI_ATLAS_DETAIL=<row id> opens that Atlas tile's detail at rest,
 * exactly like a tile click, once the rows have arrived (unknown ids
 * warn and stay shut).
 * MOKI_ATLAS_HOVER=<row id> lights that Atlas tile's dependency chain at
 * rest, exactly like a hover, once the rows have arrived (unknown ids
 * warn and stay unlit).
 * MOKI_ATLAS_AREA=<area name> opens that Atlas area at rest, exactly like
 * an area click (composes with MOKI_LENS=atlas; unknown names warn and
 * stay shut).
 * Unset behaves exactly as today; unknown values fall back in the renderer
 * with a console warning, never a blank pane. */
export function captureSelectionFromEnv(env: NodeJS.ProcessEnv = process.env): CaptureSelection {
  return {
    threadId: trimToUndefined(env['MOKI_THREAD']),
    segment: trimToUndefined(env['MOKI_SEGMENT']),
    lens: trimToUndefined(env['MOKI_LENS']),
    doc: trimToUndefined(env['MOKI_DOC']),
    tab: trimToUndefined(env['MOKI_TAB']),
    pin: trimToUndefined(env['MOKI_PIN']),
    sidebar: trimToUndefined(env['MOKI_SIDEBAR']),
    inspector: trimToUndefined(env['MOKI_INSPECTOR']),
    range: trimToUndefined(env['MOKI_DAY_RANGE']),
    peek: trimToUndefined(env['MOKI_DAY_PEEK']),
    feedPeek: trimToUndefined(env['MOKI_FEED_PEEK']),
    atlasDetail: trimToUndefined(env['MOKI_ATLAS_DETAIL']),
    atlasHover: trimToUndefined(env['MOKI_ATLAS_HOVER']),
    atlasArea: trimToUndefined(env['MOKI_ATLAS_AREA']),
    scrollTo: trimToUndefined(env['MOKI_SCROLL_TO']),
    feedPages: trimToUndefined(env['MOKI_FEED_PAGES']),
    feedStatus: trimToUndefined(env['MOKI_FEED_STATUS'])
  }
}

/* Carry the selection to the renderer on the startup URL — the established
 * main->renderer channel, so no new IPC pipe. Absent values leave the URL
 * untouched. */
export function withCaptureSelection(url: string, selection: CaptureSelection): string {
  if (
    selection.threadId === undefined &&
    selection.segment === undefined &&
    selection.lens === undefined &&
    selection.doc === undefined &&
    selection.tab === undefined &&
    selection.pin === undefined &&
    selection.sidebar === undefined &&
    selection.inspector === undefined &&
    selection.range === undefined &&
    selection.peek === undefined &&
    selection.feedPeek === undefined &&
    selection.atlasDetail === undefined &&
    selection.atlasHover === undefined &&
    selection.atlasArea === undefined &&
    selection.scrollTo === undefined &&
    selection.feedPages === undefined &&
    selection.feedStatus === undefined
  )
    return url
  try {
    const parsed = new URL(url)
    if (selection.threadId !== undefined) parsed.searchParams.set('mokiThread', selection.threadId)
    if (selection.segment !== undefined) parsed.searchParams.set('mokiSegment', selection.segment)
    if (selection.lens !== undefined) parsed.searchParams.set('mokiLens', selection.lens)
    if (selection.doc !== undefined) parsed.searchParams.set('mokiDoc', selection.doc)
    if (selection.tab !== undefined) parsed.searchParams.set('mokiTab', selection.tab)
    if (selection.pin !== undefined) parsed.searchParams.set('mokiPin', selection.pin)
    if (selection.sidebar !== undefined) parsed.searchParams.set('mokiSidebar', selection.sidebar)
    if (selection.inspector !== undefined) parsed.searchParams.set('mokiInspector', selection.inspector)
    if (selection.range !== undefined) parsed.searchParams.set('mokiRange', selection.range)
    if (selection.peek !== undefined) parsed.searchParams.set('mokiPeek', selection.peek)
    if (selection.feedPeek !== undefined) parsed.searchParams.set('mokiFeedPeek', selection.feedPeek)
    if (selection.atlasDetail !== undefined) {
      parsed.searchParams.set('mokiAtlasDetail', selection.atlasDetail)
    }
    if (selection.atlasHover !== undefined) parsed.searchParams.set('mokiAtlasHover', selection.atlasHover)
    if (selection.atlasArea !== undefined) parsed.searchParams.set('mokiAtlasArea', selection.atlasArea)
    if (selection.scrollTo !== undefined) parsed.searchParams.set('mokiScrollTo', selection.scrollTo)
    if (selection.feedPages !== undefined) parsed.searchParams.set('mokiFeedPages', selection.feedPages)
    if (selection.feedStatus !== undefined) parsed.searchParams.set('mokiFeedStatus', selection.feedStatus)
    return parsed.toString()
  } catch {
    return url
  }
}

/* Query form of the selection for loadFile: file URLs carry their params
 * as load options rather than a hand-built search string. */
export function captureSelectionQuery(selection: CaptureSelection): Record<string, string> {
  const query: Record<string, string> = {}
  if (selection.threadId !== undefined) query['mokiThread'] = selection.threadId
  if (selection.segment !== undefined) query['mokiSegment'] = selection.segment
  if (selection.lens !== undefined) query['mokiLens'] = selection.lens
  if (selection.doc !== undefined) query['mokiDoc'] = selection.doc
  if (selection.tab !== undefined) query['mokiTab'] = selection.tab
  if (selection.pin !== undefined) query['mokiPin'] = selection.pin
  if (selection.sidebar !== undefined) query['mokiSidebar'] = selection.sidebar
  if (selection.inspector !== undefined) query['mokiInspector'] = selection.inspector
  if (selection.range !== undefined) query['mokiRange'] = selection.range
  if (selection.peek !== undefined) query['mokiPeek'] = selection.peek
  if (selection.feedPeek !== undefined) query['mokiFeedPeek'] = selection.feedPeek
  if (selection.atlasDetail !== undefined) query['mokiAtlasDetail'] = selection.atlasDetail
  if (selection.atlasHover !== undefined) query['mokiAtlasHover'] = selection.atlasHover
  if (selection.atlasArea !== undefined) query['mokiAtlasArea'] = selection.atlasArea
  if (selection.scrollTo !== undefined) query['mokiScrollTo'] = selection.scrollTo
  if (selection.feedPages !== undefined) query['mokiFeedPages'] = selection.feedPages
  if (selection.feedStatus !== undefined) query['mokiFeedStatus'] = selection.feedStatus
  return query
}

/* How a launch puts its window on screen. Packaged launches focus like any
 * Mac app. Dev launches never grab focus — an agent's capture or a rebuilt
 * main process reopens the window while the user may be typing in another
 * app:
 *   hidden   — a capture (MOKI_CAPTURE): the window is never shown.
 *              capturePage still works (the renderer paints while initially
 *              hidden), and a window that never appears takes neither the
 *              screen nor the focus. This is Gooey's GOOEY_HIDDEN default,
 *              and the only shape that survives a relaunch without
 *              disturbing the user.
 *   inactive — interactive `pnpm dev`: the window appears without activating
 *              Moki, so it is there to click when the human wants it.
 * Hidden stays a capture-only mode on purpose: a hidden run that did not
 * ask for a capture has no window, no Dock tile and no way to quit itself.
 * MOKI_VISIBLE=1 opts a capture back on screen (inactive) to watch it. */
export type RunVisibility = 'hidden' | 'inactive' | 'focused'

export function runVisibility(
  env: NodeJS.ProcessEnv = process.env,
  isPackaged = false
): RunVisibility {
  if (isPackaged) return 'focused'
  if (env['MOKI_VISIBLE'] === '1') return 'inactive'
  if (Boolean(env['MOKI_CAPTURE'])) return 'hidden'
  return 'inactive'
}

/**
 * Dev-only: MOKI_CAPTURE=<path.png> writes a screenshot of the page once it has
 * settled (MOKI_CAPTURE_DELAY ms, default 3000), then MOKI_CAPTURE_QUIT=1 quits.
 * The page captures itself, so it works with the display locked or asleep —
 * which OS-level screen capture does not.
 */
export function captureWhenSettled(win: BrowserWindow, quit: () => void): void {
  const path = process.env['MOKI_CAPTURE']
  if (!path) return
  const delay = Number(process.env['MOKI_CAPTURE_DELAY'] ?? 3000)
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        /* Sampled before the awaits below: a click while the PNG is being
         * written must not make this line report a focus state the capture
         * never saw. */
        const focused = win.isFocused()
        const visible = win.isVisible()
        const image = await win.webContents.capturePage()
        await writeFile(path, image.toPNG())
        console.log(`[capture] wrote ${path} (window focused: ${focused}, visible: ${visible})`)
      } catch (err) {
        console.error(`[capture] failed: ${String(err)}`)
      }
      if (process.env['MOKI_CAPTURE_QUIT'] === '1') quit()
    }, delay)
  })
}
