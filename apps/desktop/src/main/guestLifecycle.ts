// Hidden webview guests stop costing CPU without reloading. The docs
// preview pool keeps up to 10 guests attached with inactive ones only
// visibility:hidden, so Chromium never throttles them — and window-level
// hiding is already handled by Chromium, so only per-guest state matters.
// This module freezes hidden `standard` guests through the debugger's
// Page.setWebLifecycleState (page state is kept, nothing reloads) and
// resumes them on show. `live` guests (mail, chat, calendar) never freeze,
// so their notifications keep arriving. The same policy also serves future
// sidebar browser tabs: they report the same state shape.
//
// The policy core is Electron-free and unit-testable with fake timers: one
// record per guest ({visible, tier, frozen, timer}), driven by report() from
// IPC. Only setupGuestLifecycle touches Electron (lookup + handle).

import { ipcMain, webContents } from 'electron'
import type { WebContents } from 'electron'
import type { GuestStateParams, GuestTier } from '../../../../packages/protocol/src/index'

/* Grace between a guest hiding and its freeze: a quick flip (Peek, swipe)
 * never pays the freeze/thaw round-trip, but a guest left in the pool
 * stops burning CPU within half a minute. */
export const FREEZE_GRACE_MS = 30_000

/* Side effects the policy needs, injected so unit tests use fakes. Prod
 * implements them by looking the guest up with webContents.fromId. */
export interface GuestLifecycleEffects {
  isAudible(guestId: number): boolean
  freeze(guestId: number): void
  resume(guestId: number): void
}

/* Timer source, injected so unit tests run on fake timers. The default
 * closes over the globals lazily, so vi.useFakeTimers still intercepts. */
export interface GuestLifecycleClock {
  setTimeout(cb: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const defaultClock: GuestLifecycleClock = {
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
}

interface GuestRecord {
  visible: boolean
  tier: GuestTier
  frozen: boolean
  timer: unknown
}

export interface GuestLifecycle {
  report(state: GuestStateParams): void
  destroyed(guestId: number): void
}

export function createGuestLifecycle(
  effects: GuestLifecycleEffects,
  clock: GuestLifecycleClock = defaultClock
): GuestLifecycle {
  const guests = new Map<number, GuestRecord>()

  const clearTimer = (record: GuestRecord): void => {
    if (record.timer === null) return
    try {
      clock.clearTimeout(record.timer)
    } catch {
      // A broken clock must never wedge a guest visible.
    }
    record.timer = null
  }

  const scheduleFreeze = (guestId: number, record: GuestRecord): void => {
    /* One deadline per hiding: repeat hidden reports do not push it out,
     * or a chatty renderer would keep a background guest alive forever. */
    if (record.timer !== null || record.frozen) return
    record.timer = clock.setTimeout(() => onGraceElapsed(guestId), FREEZE_GRACE_MS)
  }

  const onGraceElapsed = (guestId: number): void => {
    const record = guests.get(guestId)
    if (!record) return
    record.timer = null
    /* A show or a tier flip while the timer was queued already
     * cancelled/resumed in report(), so a stale firing is a no-op. */
    if (record.visible || record.tier === 'live' || record.frozen) return
    let audible = false
    try {
      audible = effects.isAudible(guestId)
    } catch {
      audible = false
    }
    if (audible) {
      /* Playing audio stays unfrozen; another grace re-checks, so a short
       * call or video never freezes mid-stream and silence still freezes. */
      scheduleFreeze(guestId, record)
      return
    }
    try {
      effects.freeze(guestId)
    } catch {
      /* A failed freeze leaves the guest running — today's behaviour —
       * rather than retrying into a wedged loop. */
      return
    }
    record.frozen = true
  }

  return {
    report(state: GuestStateParams): void {
      let record = guests.get(state.guestId)
      if (!record) {
        record = { visible: state.visible, tier: state.tier, frozen: false, timer: null }
        guests.set(state.guestId, record)
      } else {
        record.visible = state.visible
        record.tier = state.tier
      }
      if (state.visible || state.tier === 'live') {
        /* Showing always wins, and going live resumes even while hidden:
         * nobody waits a grace for notifications to come back. */
        clearTimer(record)
        if (record.frozen) {
          try {
            effects.resume(state.guestId)
          } catch {
            // A failed resume must not wedge the record frozen.
          }
          record.frozen = false
        }
        return
      }
      scheduleFreeze(state.guestId, record)
    },

    destroyed(guestId: number): void {
      /* The guest is gone: drop its timer and record so a later id reuse
       * starts clean and no firing ever touches a dead guest. */
      const record = guests.get(guestId)
      if (!record) return
      clearTimer(record)
      guests.delete(guestId)
    }
  }
}

/* Strict shape check on the IPC payload: the renderer is untrusted, so a
 * mistyped id, a string boolean, or an unknown tier never reaches the
 * policy — it is ignored. */
export function isGuestStateParams(params: unknown): params is GuestStateParams {
  if (typeof params !== 'object' || params === null) return false
  const candidate = params as Record<string, unknown>
  return (
    typeof candidate['guestId'] === 'number' &&
    Number.isInteger(candidate['guestId']) &&
    typeof candidate['visible'] === 'boolean' &&
    (candidate['tier'] === 'live' || candidate['tier'] === 'standard')
  )
}

/* Freeze through the guest's debugger: attach (protocol 1.3) unless
 * attached, then mark the page hidden and frozen — Chromium stops its
 * timers and rendering but keeps page state, so showing resumes without a
 * reload. Attaching throws while DevTools owns the guest; freezing would
 * fight the inspector, so that guest quietly stays live. Never throws. */
function freezeContents(contents: WebContents): void {
  try {
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
  } catch {
    return
  }
  try {
    void Promise.resolve(
      contents.debugger.sendCommand('Page.setWebLifecycleState', { state: 'frozen' })
    ).catch(() => {
      // The guest died mid-freeze; nothing to resume later.
    })
  } catch {
    // Detached between attach and send; the guest simply stays live.
  }
}

/* Resume is the mirror: mark the page active, then detach the session our
 * freeze attached. Every step is guarded — a dead guest or a stolen
 * session must never throw into IPC. */
function resumeContents(contents: WebContents): void {
  try {
    void Promise.resolve(
      contents.debugger.sendCommand('Page.setWebLifecycleState', { state: 'active' })
    )
      .catch(() => {
        // The guest died mid-resume; detaching below still cleans up.
      })
      .then(() => {
        try {
          if (contents.debugger.isAttached()) contents.debugger.detach()
        } catch {
          // The inspector took the session mid-flight; leave it alone.
        }
      })
  } catch {
    // sendCommand threw synchronously (never attached); nothing to detach.
  }
}

/* Tracing: set MOKI_GUEST_LIFECYCLE_DEBUG=1 in the dev environment for
 * per-report main-process lines. Guest ids only, never URLs — navigation
 * carries single-use codes and tokens that must never reach logs. */
export function setupGuestLifecycle(): void {
  const debug = process.env['MOKI_GUEST_LIFECYCLE_DEBUG'] === '1'
  const log = (...args: unknown[]): void => {
    if (debug) console.log('[guestLifecycle]', ...args)
  }

  const lookup = (guestId: number): WebContents | undefined => {
    try {
      return webContents.fromId(guestId) ?? undefined
    } catch {
      return undefined
    }
  }

  const policy = createGuestLifecycle({
    isAudible: (guestId) => lookup(guestId)?.isCurrentlyAudible() === true,
    freeze: (guestId) => {
      const contents = lookup(guestId)
      if (contents) freezeContents(contents)
    },
    resume: (guestId) => {
      const contents = lookup(guestId)
      if (contents) resumeContents(contents)
    }
  })

  /* Guests whose 'destroyed' is already wired, so one guest never collects
   * a listener per report. The entry leaves with the guest. */
  const wiredDestroy = new Set<number>()
  log('web:guestState handler installed')

  ipcMain.handle('web:guestState', (event, params: unknown) => {
    try {
      if (!isGuestStateParams(params)) return undefined
      const contents = lookup(params.guestId)
      /* A renderer steers only its own guests: the id must resolve to a
       * live webview whose host is the sender. Windows, strangers' guests
       * and dead ids are ignored, never chased. */
      if (!contents) return undefined
      try {
        if (contents.getType() !== 'webview') return undefined
      } catch {
        return undefined
      }
      try {
        if (contents.hostWebContents !== event.sender) return undefined
      } catch {
        return undefined
      }
      log(`guest=${params.guestId} visible=${String(params.visible)} tier=${params.tier}`)
      if (!wiredDestroy.has(params.guestId)) {
        wiredDestroy.add(params.guestId)
        try {
          contents.once('destroyed', () => {
            wiredDestroy.delete(params.guestId)
            policy.destroyed(params.guestId)
          })
        } catch {
          wiredDestroy.delete(params.guestId)
        }
      }
      policy.report(params)
      return undefined
    } catch {
      return undefined
    }
  })
}
