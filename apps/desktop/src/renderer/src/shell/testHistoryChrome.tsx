import { useScreenNavigation, type ScreenId } from './screenHistory'

/* Test harness for the window-chrome pair: the same store the sidebar binds
 * to, in a suite that renders a lens without the shell. Not app code. */
export function HistoryChrome({ screen }: { screen: ScreenId }): React.JSX.Element {
  const { canGoBack, canGoForward, goBack, goForward } = useScreenNavigation(screen)
  return (
    <div>
      <button type="button" onClick={goBack} disabled={!canGoBack}>
        History back
      </button>
      <button type="button" onClick={goForward} disabled={!canGoForward}>
        History forward
      </button>
    </div>
  )
}
