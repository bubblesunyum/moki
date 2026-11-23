import { useEffect, useRef, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import './ContextMenu.css'
import { Icon, type FigmaIconName } from './Icon'

/* One menu row: an icon or short label, never a paragraph. The caller owns
 * the action; the menu closes after it runs. */
export interface ContextMenuItem {
  id: string
  label: string
  icon?: FigmaIconName
  disabled?: boolean
  onSelect: () => void
}

/* Estimated menu footprint for clamping a press-positioned menu inside
 * the viewport: the menu's own min-width plus room for a few rows. Kept
 * here so every press-positioned menu clamps against one pair of
 * numbers instead of its own magic pair. */
export const CONTEXT_MENU_WIDTH = 240
export const CONTEXT_MENU_HEIGHT = 160

/* Clamp a press point so a menu of the estimated size stays on screen —
 * the menu's left/top edge never leaves the viewport, and its right/
 * bottom edge never passes the window's. */
export function clampMenuPosition(
  x: number,
  y: number,
  width: number = CONTEXT_MENU_WIDTH,
  height: number = CONTEXT_MENU_HEIGHT
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(x, window.innerWidth - width)),
    y: Math.max(0, Math.min(y, window.innerHeight - height))
  }
}

export interface ContextMenuProps extends HTMLAttributes<HTMLDivElement> {
  label: string
  items: ContextMenuItem[]
  onClose: () => void
  header?: ReactNode
}

/* Quiet context menu: an overlaid surface (the caller positions it) with
 * menu/menuitem roles, Escape and outside-click dismiss, and arrow-key
 * movement between the enabled rows. Styling from tokens.css only. */
export function ContextMenu({
  label,
  items,
  onClose,
  header,
  className,
  style,
  ...rest
}: ContextMenuProps): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })

  /* Focus the first enabled row on open, so arrow keys and Enter work
   * without a pointer. A press outside the surface dismisses — the
   * listener attaches post-commit, so the press that opened the menu
   * never closes it. */
  useEffect(() => {
    rootRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
    const onPointerDown = (e: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(e.target as Node)) {
        closeRef.current()
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [])

  function focusRow(row: HTMLButtonElement | undefined): void {
    row?.focus()
  }

  function enabledRows(): HTMLButtonElement[] {
    return [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])]
  }

  function moveFocus(current: HTMLButtonElement, direction: 1 | -1): void {
    const rows = enabledRows()
    const index = rows.indexOf(current)
    if (index === -1) return
    focusRow(rows[(index + direction + rows.length) % rows.length])
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeRef.current()
      return
    }
    if ((e.target as HTMLElement).tagName !== 'BUTTON') return
    const rows = enabledRows()
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      moveFocus(e.target as HTMLButtonElement, 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      moveFocus(e.target as HTMLButtonElement, -1)
    } else if (e.key === 'Home') {
      e.preventDefault()
      focusRow(rows[0])
    } else if (e.key === 'End') {
      e.preventDefault()
      focusRow(rows[rows.length - 1])
    }
  }

  return (
    <div
      ref={rootRef}
      role="menu"
      aria-label={label}
      onKeyDown={handleKeyDown}
      {...rest}
      style={style}
      className={['moki-context-menu', className].filter(Boolean).join(' ')}
    >
      {header !== undefined && <div className="moki-context-menu-header">{header}</div>}
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          className="moki-context-menu-item"
          onClick={() => {
            item.onSelect()
            closeRef.current()
          }}
        >
          {item.icon !== undefined && <Icon name={item.icon} size={16} aria-hidden />}
          <span className="lens-text">{item.label}</span>
        </button>
      ))}
    </div>
  )
}
