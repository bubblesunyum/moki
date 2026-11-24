import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

/* Per-screen navigation history for the window-chrome Back/Forward buttons.
 *
 * Every sidebar item owns its own stack: Docs remembers picked docs,
 * Messages/Commerce/Notifications remember selected threads, and switching
 * lenses only changes WHICH stack the chrome reads — it never pushes onto
 * another screen or moves the active lens itself. The store lives at module
 * scope (like the docs pin stores) because a lens unmounts when the user
 * switches away, while its history must survive the round trip.
 *
 * A lens opts in with useScreenHistory, handing the store one way to apply an
 * entry (restore its local selection). Seeding records the lens's base state
 * without creating a back step. Back/forward move the index and apply the
 * entry they land on; only real user navigations call navigate.
 *
 * An open peek is its own surface on top of the screen: while one is mounted
 * it registers an overlay navigator, and the chrome drives that first — the
 * Web Peek walks its guest's own history (and dismisses at the guest's base),
 * while the feed's thread preview dismisses. When the overlay unmounts the
 * screen stack underneath is exactly where the user left it. */

export type ScreenId = string

/* Empty-stack marker: a stack entry may legitimately be null (docs with no
 * previewable pick), so absence needs its own value. */
const NO_ENTRY = Symbol('no-entry')

/* Browsers cap back history too; this keeps a long mail session bounded
 * without the entries the user is obviously walking back through. */
const HISTORY_LIMIT = 50

interface ScreenStack {
  entries: unknown[]
  index: number
  /* Set by the mounted lens; absent while the lens is unmounted, when the
   * stack still retains its entries for the next mount. */
  apply: ((entry: unknown) => void) | null
  version: number
  listeners: Set<() => void>
}

const stacks = new Map<ScreenId, ScreenStack>()

function stackFor(screen: ScreenId): ScreenStack {
  let stack = stacks.get(screen)
  if (stack === undefined) {
    stack = { entries: [], index: -1, apply: null, version: 0, listeners: new Set() }
    stacks.set(screen, stack)
  }
  return stack
}

function bump(stack: ScreenStack): void {
  stack.version += 1
  for (const listener of stack.listeners) listener()
}

function currentEntry(stack: ScreenStack): unknown {
  return stack.entries.length === 0 ? NO_ENTRY : stack.entries[stack.index]
}

/* Overlay navigator: one peek at a time can cover the active screen. Its
 * callbacks read the mounted component's latest props through the hook's
 * ref, so registering once is enough. */
interface OverlayRegistration {
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
}

let overlay: OverlayRegistration | null = null
let overlayVersion = 0
const overlayListeners = new Set<() => void>()

function bumpOverlay(): void {
  overlayVersion += 1
  for (const listener of overlayListeners) listener()
}

function subscribeScreen(screen: ScreenId, listener: () => void): () => void {
  const stack = stackFor(screen)
  stack.listeners.add(listener)
  return () => stack.listeners.delete(listener)
}

function subscribeOverlay(listener: () => void): () => void {
  overlayListeners.add(listener)
  return () => overlayListeners.delete(listener)
}

function screenSnapshot(screen: ScreenId): number {
  return stackFor(screen).version + overlayVersion
}

export interface ScreenNavigation {
  canGoBack: boolean
  canGoForward: boolean
  goBack(): void
  goForward(): void
}

/* What the chrome binds to: the active screen's stack, unless a peek is open,
 * in which case the peek owns the buttons. */
export function useScreenNavigation(screen: ScreenId): ScreenNavigation {
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubscribe = subscribeScreen(screen, listener)
      const unsubscribeOverlay = subscribeOverlay(listener)
      return () => {
        unsubscribe()
        unsubscribeOverlay()
      }
    },
    [screen]
  )
  const getSnapshot = useCallback(() => screenSnapshot(screen), [screen])
  useSyncExternalStore(subscribe, getSnapshot, () => 0)

  const goBack = useCallback(() => back(screen), [screen])
  const goForward = useCallback(() => forward(screen), [screen])

  return {
    canGoBack: canGoBack(screen),
    canGoForward: canGoForward(screen),
    goBack,
    goForward
  }
}

function canGoBack(screen: ScreenId): boolean {
  if (overlay !== null) return overlay.canGoBack()
  return stackFor(screen).index > 0
}

function canGoForward(screen: ScreenId): boolean {
  if (overlay !== null) return overlay.canGoForward()
  const stack = stackFor(screen)
  return stack.index >= 0 && stack.index < stack.entries.length - 1
}

function back(screen: ScreenId): void {
  if (overlay !== null) {
    overlay.goBack()
    return
  }
  const stack = stackFor(screen)
  if (stack.index <= 0) return
  stack.index -= 1
  const entry = stack.entries[stack.index]
  stack.apply?.(entry)
  bump(stack)
}

function forward(screen: ScreenId): void {
  if (overlay !== null) {
    overlay.goForward()
    return
  }
  const stack = stackFor(screen)
  if (stack.index < 0 || stack.index >= stack.entries.length - 1) return
  stack.index += 1
  const entry = stack.entries[stack.index]
  stack.apply?.(entry)
  bump(stack)
}

/* Record the lens's base state. No-op once the user has navigated (or the
 * mount restored a retained stack), so a refetch cannot add a back step. */
function seedEntry(screen: ScreenId, entry: unknown): void {
  const stack = stackFor(screen)
  if (stack.entries.length > 0) return
  stack.entries = [entry]
  stack.index = 0
  bump(stack)
}

/* A real user navigation: truncate anything forward of the cursor, append,
 * cap the retained depth, and apply the entry. */
function pushEntry(screen: ScreenId, entry: unknown): void {
  const stack = stackFor(screen)
  let entries = stack.entries.slice(0, stack.index + 1)
  entries.push(entry)
  if (entries.length > HISTORY_LIMIT) entries = entries.slice(entries.length - HISTORY_LIMIT)
  stack.entries = entries
  stack.index = entries.length - 1
  bump(stack)
}

/* Rewrite the current entry without adding a step: a picked doc that vanished
 * from its source clears its slot instead of being resurrected by Forward. */
function replaceEntry(screen: ScreenId, entry: unknown): void {
  const stack = stackFor(screen)
  if (stack.entries.length === 0) {
    seedEntry(screen, entry)
    return
  }
  if (stack.entries[stack.index] === entry) return
  stack.entries[stack.index] = entry
  bump(stack)
}

export interface ScreenHistoryControls<T> {
  /* Record the lens's base state once, when the stack is empty. */
  seed(entry: T): void
  /* A user navigation: push a step and apply it. */
  navigate(entry: T): void
  /* Rewrite the current step (e.g. a vanished selection) without moving. */
  replace(entry: T): void
}

/* The lens half of the capability: registers its restore callback, restores
 * the retained entry on mount, and records user navigations into the screen's
 * stack. `same` keeps a click on the already-current entry from adding a
 * duplicate back step. */
export function useScreenHistory<T>(
  screen: ScreenId,
  apply: (entry: T) => void,
  same?: (a: T, b: T) => boolean
): ScreenHistoryControls<T> {
  const applyRef = useRef(apply)
  const sameRef = useRef(same)
  useEffect(() => {
    applyRef.current = apply
    sameRef.current = same
  })

  useEffect(() => {
    const stack = stackFor(screen)
    const handler = (entry: unknown): void => applyRef.current(entry as T)
    stack.apply = handler
    const retained = currentEntry(stack)
    if (retained !== NO_ENTRY) applyRef.current(retained as T)
    return () => {
      if (stack.apply === handler) stack.apply = null
    }
  }, [screen])

  const seed = useCallback((entry: T) => seedEntry(screen, entry), [screen])
  const navigate = useCallback(
    (entry: T) => {
      const stack = stackFor(screen)
      const current = currentEntry(stack)
      if (current !== NO_ENTRY && sameRef.current?.(entry, current as T) === true) {
        applyRef.current(entry)
        return
      }
      pushEntry(screen, entry)
      applyRef.current(entry)
    },
    [screen]
  )
  const replace = useCallback(
    (entry: T) => {
      const stack = stackFor(screen)
      /* A re-anchor that lands back on the previous step makes the current
       * one redundant (a filter hiding a thread, a vanished doc): drop it
       * rather than leave Back/Forward walking into a hidden selection. */
      const previous = stack.index > 0 ? stack.entries[stack.index - 1] : NO_ENTRY
      if (previous !== NO_ENTRY && sameRef.current?.(entry, previous as T) === true) {
        stack.entries.splice(stack.index, 1)
        stack.index -= 1
        bump(stack)
        return
      }
      replaceEntry(screen, entry)
    },
    [screen]
  )

  return { seed, navigate, replace }
}

export interface ScreenSelection<T> {
  /* A user pick: seed whatever the pane was showing if the stack is still
   * empty, then push and apply the new step. */
  select(entry: T): void
  /* Rewrite the current step (e.g. a vanished selection, or a filter that
   * re-anchored the pane away from the entry history last landed on). */
  replace(entry: T): void
}

export interface ScreenSelectionOptions {
  /* Whether the screen's data has settled. Holds the AUTOMATIC base seed
   * until it has: sources can resolve out of order and move the auto-picked
   * selection, and seeding the first arrival would freeze a base the pane
   * never actually opened on. User picks still seed what they replaced,
   * because that is what the user was looking at when they clicked.
   * Defaults to true. */
  ready?: boolean
}

/* The lens half for a screen whose navigation is one selection at a time (a
 * picked doc, an opened thread). It owns the seed-before-the-first-click
 * dance so every selection lens cannot get it subtly different: the list
 * paints before the auto-select effect records the base, so the first real
 * click must seed the base it replaced, or Back would have nowhere to go. */
export function useScreenSelection<T>(
  screen: ScreenId,
  selection: T | null,
  apply: (entry: T) => void,
  same?: (a: T, b: T) => boolean,
  options?: ScreenSelectionOptions
): ScreenSelection<T> {
  const history = useScreenHistory(screen, apply, same)
  const ready = options?.ready ?? true

  useEffect(() => {
    if (ready && selection !== null) history.seed(selection)
  }, [ready, selection, history.seed])

  const select = useCallback(
    (entry: T) => {
      if (selection !== null) history.seed(selection)
      history.navigate(entry)
    },
    [selection, history.seed, history.navigate]
  )
  return { select, replace: history.replace }
}

export interface OverlayNavigation {
  canGoBack: boolean
  canGoForward: boolean
  goBack(): void
  /* Absent when the surface has nowhere to go forward (a static thread
   * preview). The chrome never calls it while canGoForward is false. */
  goForward?(): void
}

/* A peek claims the chrome while mounted; null releases it. The navigation
 * callbacks read `nav` through a ref so a parent re-render never needs to
 * re-register, while capability changes notify the chrome immediately. */
export function useOverlayNavigation(nav: OverlayNavigation | null): void {
  const navRef = useRef(nav)
  navRef.current = nav
  const active = nav !== null
  const canGoBack = nav?.canGoBack ?? false
  const canGoForward = nav?.canGoForward ?? false

  useEffect(() => {
    if (!active) return
    const registration: OverlayRegistration = {
      canGoBack: () => navRef.current?.canGoBack === true,
      canGoForward: () => navRef.current?.canGoForward === true,
      goBack: () => navRef.current?.goBack(),
      goForward: () => navRef.current?.goForward?.()
    }
    overlay = registration
    bumpOverlay()
    return () => {
      if (overlay === registration) {
        overlay = null
        bumpOverlay()
      }
    }
  }, [active])

  useEffect(() => {
    if (active) bumpOverlay()
  }, [active, canGoBack, canGoForward])
}

/* Drop one screen's retained steps without disturbing its mounted restore
 * callback. A lens whose view frame changed (a filter that makes prior
 * selections unreachable) restarts its history rather than leave Back/
 * Forward walking into a state the screen no longer shows. */
export function resetScreen(screen: ScreenId): void {
  const stack = stackFor(screen)
  stack.entries = []
  stack.index = -1
  bump(stack)
}

/* Test isolation: the store intentionally outlives lens mounts, so a suite
 * must start each case with no residue from the previous one. */
export function resetScreenHistory(): void {
  stacks.clear()
  overlay = null
  overlayListeners.clear()
  overlayVersion += 1
}
