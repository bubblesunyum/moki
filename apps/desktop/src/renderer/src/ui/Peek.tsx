import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { SHELL_CONTENT_CLASS } from './shellContent'
import './Peek.css'

export interface PeekProps extends HTMLAttributes<HTMLDivElement> {
  /* Accessible name for the dialog (the card carries role="dialog"). */
  label: string
  onDismiss(): void
  /* The opener to restore focus to on dismiss. When the opener sits under
   * an ancestor that goes inert in the same commit (the feed board), the
   * browser blurs it before this mounts — so the opener records
   * document.activeElement synchronously on open and hands the ref over;
   * without one this falls back to sampling at mount. */
  returnFocusRef?: RefObject<HTMLElement | null>
  /* Where focus lands on open. Defaults to the card (the Day peek keeps
   * it); the feed peek hands its close button so the ring is visible on
   * open. The Tab trap treats the card itself as outside, so entry from
   * here still cycles forward through the card's controls and wraps. */
  initialFocusRef?: RefObject<HTMLElement | null>
  children: ReactNode
}

/* One content-column surface for the feed thread preview and the Web Peek:
 * identical geometry in every lens. Owns the portal-to-shell-content
 * lookup, the dim backdrop (no blur), left-button backdrop dismiss,
 * Esc dismiss, the Tab trap and focus restore — both callers render only
 * their own head/body inside. Composition, not a screen. */
function peekPortalTarget(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  try {
    return document.querySelector<HTMLElement>(`.${SHELL_CONTENT_CLASS}`) ?? document.body
  } catch {
    return document.body
  }
}

export function Peek({
  label,
  onDismiss,
  returnFocusRef,
  initialFocusRef,
  className,
  children,
  ...rest
}: PeekProps): React.JSX.Element | null {
  const cardRef = useRef<HTMLDivElement | null>(null)
  /* Resolved once in a mount effect and kept stable: a render-phase
   * lookup would run pre-commit (nothing mounted yet), so a cold-open
   * Peek would pin the body fallback forever and cover the sidebar.
   * Post-commit the shell exists in every path, and the target never
   * moves after — moving it would destroy a live guest mid-load.
   * The first commit renders nothing (one frame, invisible on open). */
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setPortalTarget(peekPortalTarget())
  }, [])

  /* Prop callbacks ride refs so this mount-only effect never goes stale or
   * re-runs mid-peek (which would steal and restore focus every render). */
  const dismissRef = useRef(onDismiss)
  useEffect(() => {
    dismissRef.current = onDismiss
  })

  /* Dialog semantics: focus the entry point on open, trap Tab inside
   * it, restore the opener on dismiss. Esc closes. Re-runs when the
   * portal target resolves so the card exists — the target is set once,
   * so this still runs exactly once per mount. */
  useEffect(() => {
    if (portalTarget === null) return
    const restoreTarget = returnFocusRef?.current ?? (document.activeElement as HTMLElement | null)
    try {
      ;(initialFocusRef?.current ?? cardRef.current)?.focus()
    } catch {
      /* Focus is best-effort — Esc still works via the window listener. */
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        dismissRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const card = cardRef.current
      if (!card) return
      const focusables = Array.from(
        card.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      )
      if (focusables.length === 0) {
        e.preventDefault()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      /* Focus on the card itself counts as outside — it is the entry
       * point, not a control. */
      const onControl = active !== null && active !== card && card.contains(active)
      if (e.shiftKey && (!onControl || active === first)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (!onControl || active === last)) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      try {
        restoreTarget?.focus()
      } catch {
        /* The opener may be gone — leaving focus where it landed is fine. */
      }
    }
  }, [portalTarget])

  if (typeof document === 'undefined' || portalTarget === null) return null
  return createPortal(
    <div
      className="moki-peek-backdrop"
      onMouseDown={(e) => {
        /* Left button only: right-click is not a dismiss. */
        if (e.button !== 0 || e.target !== e.currentTarget) return
        dismissRef.current()
      }}
      /* Portal events bubble through the React tree, not the DOM: without
       * this, right-clicks in the Peek would reach the tile's toggle
       * handler behind the overlay and flip its hidden toolbar. */
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div
        {...rest}
        ref={cardRef}
        className={['moki-peek-card', className].filter(Boolean).join(' ')}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>,
    portalTarget
  )
}
