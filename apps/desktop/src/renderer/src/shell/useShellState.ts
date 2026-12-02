import { useCallback, useEffect, useState } from 'react'
import { DEFAULT_LENS_ID, ROUTES, type LensId } from '../lenses/registry'

const SIDEBAR_KEY = 'moki.shell.sidebarOpen'
const INSPECTOR_KEY = 'moki.shell.inspectorOpen'
const ACTIVE_LENS_KEY = 'moki.shell.activeLens'

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    return raw === 'true'
  } catch {
    return fallback
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    /* Private-mode storage: keep the in-memory state, skip persistence. */
  }
}

/* Capture override (dev only, via ?mokiSidebar=/?mokiInspector= on the
 * startup URL): forces the panel state for one run. The stored flags
 * persist across runs now that the dev origin is port-pinned, and that
 * residue must not decide what a screenshot shows. Junk values warn and
 * the stored flag stands; the override is never written back. */
function capturePanelFlag(name: string): boolean | undefined {
  try {
    const raw = new URLSearchParams(window.location.search).get(name)
    if (raw === null || raw === undefined || raw === '') return undefined
    if (raw === '1' || raw.toLowerCase() === 'true') return true
    if (raw === '0' || raw.toLowerCase() === 'false') return false
    console.warn(`[capture] unknown ${name}="${raw}", using the stored flag`)
  } catch {
    /* Non-browser environment: stored flag. */
  }
  return undefined
}

export interface ShellState {
  activeLens: LensId
  selectLens: (id: LensId) => void
  showPrimitives: boolean
  togglePrimitives: () => void
  sidebarOpen: boolean
  inspectorOpen: boolean
  toggleSidebar: () => void
  toggleInspector: () => void
}

/* Capture override (dev only, via ?mokiLens= on the startup URL, mirroring
 * MessagesLens's ?mokiSegment=): the pin always wins; an unknown id warns
 * and keeps the default. Otherwise the last lens persists across mounts. */
function initialLens(): LensId {
  try {
    const raw = new URLSearchParams(window.location.search).get('mokiLens')?.trim().toLowerCase()
    if (raw !== null && raw !== undefined && raw !== '') {
      if (ROUTES.some((lens) => lens.id === raw)) return raw as LensId
      console.warn(`[capture] unknown MOKI_LENS="${raw}", using default lens`)
      return DEFAULT_LENS_ID
    }
  } catch {
    /* Non-browser environment: default. */
  }
  return readLens() ?? DEFAULT_LENS_ID
}

function readLens(): LensId | null {
  try {
    const raw = localStorage.getItem(ACTIVE_LENS_KEY)
    if (raw === null) return null
    if (ROUTES.some((lens) => lens.id === raw)) return raw as LensId
    console.warn(`[shell] unknown stored lens "${raw}", using default lens`)
    return null
  } catch {
    return null
  }
}

function writeLens(id: LensId): void {
  try {
    localStorage.setItem(ACTIVE_LENS_KEY, id)
  } catch {
    /* Private-mode storage: keep the in-memory state, skip persistence. */
  }
}

/* Sidebar/inspector visibility (persisted) + active lens routing (session).
 * Dev-only: Cmd+Shift+P toggles the Primitives showcase. */
export function useShellState(): ShellState {
  const [activeLens, setActiveLens] = useState<LensId>(initialLens)
  const [showPrimitives, setShowPrimitives] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(
    () => capturePanelFlag('mokiSidebar') ?? readFlag(SIDEBAR_KEY, true)
  )
  const [inspectorOpen, setInspectorOpen] = useState(
    () => capturePanelFlag('mokiInspector') ?? readFlag(INSPECTOR_KEY, true)
  )

  const selectLens = useCallback((id: LensId) => {
    setActiveLens(id)
    writeLens(id)
    setShowPrimitives(false)
  }, [])

  const togglePrimitives = useCallback(() => {
    setShowPrimitives((prev) => !prev)
  }, [])

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      writeFlag(SIDEBAR_KEY, !prev)
      return !prev
    })
  }, [])

  const toggleInspector = useCallback(() => {
    setInspectorOpen((prev) => {
      writeFlag(INSPECTOR_KEY, !prev)
      return !prev
    })
  }, [])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        setShowPrimitives((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return {
    activeLens,
    selectLens,
    showPrimitives,
    togglePrimitives,
    sidebarOpen,
    inspectorOpen,
    toggleSidebar,
    toggleInspector
  }
}
