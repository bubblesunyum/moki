import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* Electron is mocked: the policy core takes injected effects, and the IPC
 * wiring only touches ipcMain.handle plus webContents.fromId — both faked. */
const handleCalls = new Map<string, (event: unknown, params: unknown) => unknown>()
const liveGuests = new Map<number, FakeContents>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, cb: (event: unknown, params: unknown) => unknown): void => {
      handleCalls.set(channel, cb)
    }
  },
  webContents: {
    fromId: (id: number): unknown => liveGuests.get(id)
  }
}))

import {
  createGuestLifecycle,
  FREEZE_GRACE_MS,
  setupGuestLifecycle,
  type GuestLifecycleEffects
} from './guestLifecycle'

interface FakeDebugger {
  attached: boolean
  attachThrows: boolean
  attachVersion: string | null
  commands: Array<{ method: string; params: unknown }>
  detached: boolean
  isAttached(): boolean
  attach(version: string): void
  detach(): void
  sendCommand(method: string, params?: unknown): Promise<void>
}

interface FakeContents {
  id: number
  type: string
  hostWebContents: unknown
  audible: boolean
  destroyedListeners: Array<() => void>
  debugger: FakeDebugger
  getType(): string
  isCurrentlyAudible(): boolean
  once(event: string, cb: () => void): void
}

function makeDebugger(): FakeDebugger {
  const dbg: FakeDebugger = {
    attached: false,
    attachThrows: false,
    attachVersion: null,
    commands: [],
    detached: false,
    isAttached: () => dbg.attached,
    attach: (version: string) => {
      if (dbg.attachThrows) throw new Error('already attached')
      dbg.attached = true
      dbg.attachVersion = version
    },
    detach: () => {
      dbg.attached = false
      dbg.detached = true
    },
    sendCommand: (method: string, params?: unknown): Promise<void> => {
      dbg.commands.push({ method, params })
      return Promise.resolve()
    }
  }
  return dbg
}

function makeGuest(sender: unknown, opts?: { type?: string; audible?: boolean }): FakeContents {
  const guest: FakeContents = {
    id: 100 + liveGuests.size,
    type: opts?.type ?? 'webview',
    hostWebContents: sender,
    audible: opts?.audible ?? false,
    destroyedListeners: [],
    debugger: makeDebugger(),
    getType: () => guest.type,
    isCurrentlyAudible: () => guest.audible,
    once: (event: string, cb: () => void): void => {
      if (event === 'destroyed') guest.destroyedListeners.push(cb)
    }
  }
  liveGuests.set(guest.id, guest)
  return guest
}

function makeSender(): object {
  return { __sender: true }
}

function guestStateHandler(): (event: unknown, params: unknown) => unknown {
  const handler = handleCalls.get('web:guestState')
  if (!handler) throw new Error('web:guestState handler not installed')
  return handler
}

function makePolicy(): {
  policy: ReturnType<typeof createGuestLifecycle>
  calls: Array<{ op: 'freeze' | 'resume'; guestId: number }>
  audible: Set<number>
} {
  const calls: Array<{ op: 'freeze' | 'resume'; guestId: number }> = []
  const audible = new Set<number>()
  const effects: GuestLifecycleEffects = {
    isAudible: (guestId) => audible.has(guestId),
    freeze: (guestId) => {
      calls.push({ op: 'freeze', guestId })
    },
    resume: (guestId) => {
      calls.push({ op: 'resume', guestId })
    }
  }
  return { policy: createGuestLifecycle(effects), calls, audible }
}

beforeEach(() => {
  vi.useFakeTimers()
  handleCalls.clear()
  liveGuests.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('guest freeze policy', () => {
  it('freezes a hidden standard guest after the grace, not before', () => {
    const { policy, calls } = makePolicy()
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    expect(calls).toEqual([])
    vi.advanceTimersByTime(FREEZE_GRACE_MS - 1)
    expect(calls).toEqual([])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual([{ op: 'freeze', guestId: 1 }])
  })

  it('cancels the freeze when the guest shows before the grace', () => {
    const { policy, calls } = makePolicy()
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS / 2)
    policy.report({ guestId: 1, visible: true, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS * 2)
    expect(calls).toEqual([])
  })

  it('resumes when shown after a freeze, and re-freezes on the next hide', () => {
    const { policy, calls } = makePolicy()
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS)
    expect(calls).toEqual([{ op: 'freeze', guestId: 1 }])
    policy.report({ guestId: 1, visible: true, tier: 'standard' })
    expect(calls).toEqual([
      { op: 'freeze', guestId: 1 },
      { op: 'resume', guestId: 1 }
    ])
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS)
    expect(calls).toEqual([
      { op: 'freeze', guestId: 1 },
      { op: 'resume', guestId: 1 },
      { op: 'freeze', guestId: 1 }
    ])
  })

  it('never freezes live guests, and going live cancels a pending freeze', () => {
    const { policy, calls } = makePolicy()
    policy.report({ guestId: 1, visible: false, tier: 'live' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS * 2)
    expect(calls).toEqual([])
    policy.report({ guestId: 2, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS / 2)
    policy.report({ guestId: 2, visible: false, tier: 'live' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS * 2)
    expect(calls).toEqual([])
  })

  it('resumes a frozen guest that flips to live while still hidden', () => {
    const { policy, calls } = makePolicy()
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS)
    expect(calls).toEqual([{ op: 'freeze', guestId: 1 }])
    policy.report({ guestId: 1, visible: false, tier: 'live' })
    expect(calls).toEqual([
      { op: 'freeze', guestId: 1 },
      { op: 'resume', guestId: 1 }
    ])
  })

  it('defers while audible, then freezes after another grace once silent', () => {
    const { policy, calls, audible } = makePolicy()
    audible.add(1)
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS)
    expect(calls).toEqual([])
    audible.delete(1)
    vi.advanceTimersByTime(FREEZE_GRACE_MS - 1)
    expect(calls).toEqual([])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual([{ op: 'freeze', guestId: 1 }])
  })

  it('destroyed cleanup drops the timer and the record', () => {
    const { policy, calls } = makePolicy()
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    policy.destroyed(1)
    vi.advanceTimersByTime(FREEZE_GRACE_MS * 2)
    expect(calls).toEqual([])
    // A show after destroy finds no frozen record, so nothing resumes.
    policy.report({ guestId: 1, visible: true, tier: 'standard' })
    expect(calls).toEqual([])
    // Destroying an unknown id never throws.
    policy.destroyed(999)
  })

  it('a repeat hidden report does not push the deadline out', () => {
    const { policy, calls } = makePolicy()
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS / 2)
    policy.report({ guestId: 1, visible: false, tier: 'standard' })
    vi.advanceTimersByTime(FREEZE_GRACE_MS / 2)
    expect(calls).toEqual([{ op: 'freeze', guestId: 1 }])
  })
})

describe('web:guestState wiring', () => {
  it('freezes an owned hidden guest through the debugger after the grace', async () => {
    setupGuestLifecycle()
    const sender = makeSender()
    const guest = makeGuest(sender)
    const handler = guestStateHandler()
    expect(handler({ sender }, { guestId: guest.id, visible: false, tier: 'standard' })).toBeUndefined()
    expect(guest.debugger.commands).toEqual([])
    vi.advanceTimersByTime(FREEZE_GRACE_MS)
    await Promise.resolve()
    expect(guest.debugger.attachVersion).toBe('1.3')
    expect(guest.debugger.commands).toEqual([
      { method: 'Page.setWebLifecycleState', params: { state: 'frozen' } }
    ])
  })

  it('resumes through the debugger when the guest shows after a freeze', async () => {
    setupGuestLifecycle()
    const sender = makeSender()
    const guest = makeGuest(sender)
    const handler = guestStateHandler()
    expect(handler({ sender }, { guestId: guest.id, visible: false, tier: 'standard' })).toBeUndefined()
    vi.advanceTimersByTime(FREEZE_GRACE_MS)
    await Promise.resolve()
    expect(guest.debugger.commands).toEqual([
      { method: 'Page.setWebLifecycleState', params: { state: 'frozen' } }
    ])
    expect(handler({ sender }, { guestId: guest.id, visible: true, tier: 'standard' })).toBeUndefined()
    await Promise.resolve()
    await Promise.resolve()
    expect(guest.debugger.commands).toEqual([
      { method: 'Page.setWebLifecycleState', params: { state: 'frozen' } },
      { method: 'Page.setWebLifecycleState', params: { state: 'active' } }
    ])
    expect(guest.debugger.detached).toBe(true)
  })

  it('ignores invalid params without throwing', () => {
    setupGuestLifecycle()
    const sender = makeSender()
    makeGuest(sender)
    const handler = guestStateHandler()
    const invalid: unknown[] = [
      undefined,
      null,
      42,
      'guestState',
      {},
      { guestId: '1', visible: false, tier: 'standard' },
      { guestId: 1.5, visible: false, tier: 'standard' },
      { guestId: Number.NaN, visible: false, tier: 'standard' },
      { guestId: Number.POSITIVE_INFINITY, visible: false, tier: 'standard' },
      { guestId: 100, visible: 'false', tier: 'standard' },
      { guestId: 100, visible: false, tier: 'background' },
      { guestId: 100, visible: false },
      { visible: false, tier: 'standard' }
    ]
    for (const params of invalid) {
      expect(handler({ sender }, params)).toBeUndefined()
    }
  })

  it('rejects foreign-host guests, non-webviews and dead ids', () => {
    setupGuestLifecycle()
    const sender = makeSender()
    const stranger = makeSender()
    const foreign = makeGuest(stranger)
    const window = makeGuest(sender, { type: 'browser-window' })
    const handler = guestStateHandler()
    expect(handler({ sender }, { guestId: foreign.id, visible: false, tier: 'standard' })).toBeUndefined()
    expect(handler({ sender }, { guestId: window.id, visible: false, tier: 'standard' })).toBeUndefined()
    expect(handler({ sender }, { guestId: 4242, visible: false, tier: 'standard' })).toBeUndefined()
    vi.advanceTimersByTime(FREEZE_GRACE_MS * 2)
    expect(foreign.debugger.commands).toEqual([])
    expect(window.debugger.commands).toEqual([])
  })

  it('skips freezing quietly while DevTools owns the guest', () => {
    setupGuestLifecycle()
    const sender = makeSender()
    const guest = makeGuest(sender)
    guest.debugger.attachThrows = true
    const handler = guestStateHandler()
    expect(handler({ sender }, { guestId: guest.id, visible: false, tier: 'standard' })).toBeUndefined()
    vi.advanceTimersByTime(FREEZE_GRACE_MS * 2)
    expect(guest.debugger.commands).toEqual([])
  })

  it('drops the timer when the guest is destroyed', () => {
    setupGuestLifecycle()
    const sender = makeSender()
    const guest = makeGuest(sender)
    const handler = guestStateHandler()
    handler({ sender }, { guestId: guest.id, visible: false, tier: 'standard' })
    for (const cb of guest.destroyedListeners) cb()
    liveGuests.delete(guest.id)
    vi.advanceTimersByTime(FREEZE_GRACE_MS * 2)
    expect(guest.debugger.commands).toEqual([])
  })
})
