import { lensById } from '../lenses/registry'
import { PrimitivesPage } from '../dev/Primitives'
import { SHELL_CONTENT_CLASS } from '../ui'
import { Inspector } from './Inspector'
import { Sidebar } from './Sidebar'
import { useShell } from './ShellProvider'
import { useCaptureScrollTo } from './useCaptureScrollTo'
import './Shell.css'

export function Shell(): React.JSX.Element {
  const { activeLens, showPrimitives } = useShell()
  const lens = lensById(activeLens)
  const showDevPage = import.meta.env.DEV && showPrimitives
  const Active = lens.Component
  useCaptureScrollTo()

  return (
    <div className="moki-shell">
      <Sidebar />
      <main className={SHELL_CONTENT_CLASS} data-testid="shell-content">
        {showDevPage ? <PrimitivesPage /> : <Active />}
      </main>
      <Inspector />
    </div>
  )
}
