import { useCallback, useEffect, useRef, useState } from 'react'
import { initialSwatches, isHex, regenerate, SWATCH_COUNT, type Swatch } from './palette'

const STORAGE_KEY = 'moki.swatches'
const COPIED_MS = 1200

function readStored(): Swatch[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (
      Array.isArray(parsed) &&
      parsed.length === SWATCH_COUNT &&
      parsed.every(
        (s) => typeof s?.hex === 'string' && isHex(s.hex) && typeof s?.locked === 'boolean'
      )
    ) {
      return parsed as Swatch[]
    }
  } catch {
    /* Corrupt or unavailable storage: start fresh. */
  }
  return null
}

function writeStored(swatches: Swatch[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(swatches))
  } catch {
    /* Private-mode storage: keep the in-memory palette. */
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
  )
}

export interface SwatchesState {
  swatches: Swatch[]
  /* Index of the swatch whose hex was just copied, for a brief check mark. */
  copiedIndex: number | null
  generate: () => void
  toggleLock: (index: number) => void
  copy: (index: number) => void
}

/* The palette persists across visits; the spacebar re-rolls unlocked
 * swatches while the app is mounted (never while typing in a field). */
export function useSwatches(): SwatchesState {
  const [swatches, setSwatches] = useState<Swatch[]>(() => readStored() ?? initialSwatches())
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => writeStored(swatches), [swatches])

  const generate = useCallback(() => setSwatches((prev) => regenerate(prev)), [])

  const toggleLock = useCallback((index: number) => {
    setSwatches((prev) => prev.map((s, i) => (i === index ? { ...s, locked: !s.locked } : s)))
  }, [])

  const copy = useCallback(
    (index: number) => {
      const hex = swatches[index]?.hex
      if (hex === undefined) return
      void navigator.clipboard?.writeText(hex.toUpperCase()).catch(() => undefined)
      setCopiedIndex(index)
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopiedIndex(null), COPIED_MS)
    },
    [swatches]
  )

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.code !== 'Space' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
      if (isTypingTarget(e.target)) return
      /* Also stops a focused button from treating space as a click. */
      e.preventDefault()
      generate()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [generate])

  useEffect(
    () => () => {
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current)
    },
    []
  )

  return { swatches, copiedIndex, generate, toggleLock, copy }
}
