import { useEffect, useRef } from 'react'

/* Keyboard focus lights the hover chain only when the browser says the
 * focus is keyboard-driven (:focus-visible). Mouse clicks and the panel's
 * focus return must not dim the city. Unknown selectors never throw. */

/** True while the last key pressed was Escape: the panel hands focus back
 * to its callout then, and the browser counts that as keyboard focus. */
export function useEscaped(): { readonly current: boolean } {
  const escaped = useRef(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      escaped.current = event.key === 'Escape'
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  return escaped
}

export function keyboardFocus(target: Element): boolean {
  try {
    return target.matches(':focus-visible')
  } catch {
    return false
  }
}
