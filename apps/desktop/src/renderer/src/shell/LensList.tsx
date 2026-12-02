import { Fragment } from 'react'
import { Icon, IconButton, Text } from '../ui'
import { APPS, LENSES, type LensDef } from '../lenses/registry'
import { DocsSidebarPins } from './DocsSidebarPins'
import { useShell } from './ShellProvider'

function useIsSelected(): (id: LensDef['id']) => boolean {
  const { activeLens, showPrimitives } = useShell()
  return (id) => id === activeLens && !showPrimitives
}

function RailButtons({ items }: { items: LensDef[] }): React.JSX.Element {
  const { selectLens } = useShell()
  const isSelected = useIsSelected()
  return (
    <>
      {items.map((lens) => (
        <IconButton
          key={lens.id}
          icon={lens.icon}
          label={lens.title}
          iconSize={16}
          size="sm"
          onClick={() => selectLens(lens.id)}
          aria-current={isSelected(lens.id) ? 'page' : undefined}
          className={isSelected(lens.id) ? 'moki-lens-rail-active' : undefined}
        />
      ))}
    </>
  )
}

function LensRow({ lens }: { lens: LensDef }): React.JSX.Element {
  const { selectLens } = useShell()
  const selected = useIsSelected()(lens.id)
  return (
    <button
      type="button"
      onClick={() => selectLens(lens.id)}
      aria-current={selected ? 'page' : undefined}
      className={selected ? 'moki-lens-row selected-lit' : 'moki-lens-row'}
    >
      <Icon name={lens.icon} size={16} color={selected ? 'var(--moki-accent-cyan)' : undefined} />
      <Text variant={selected ? 'control-selected' : 'control'} className="moki-lens-label">
        {lens.title}
      </Text>
    </button>
  )
}

/* Built-in lens list, then the Apps section. Expanded rows hug their
 * content when selected; the collapsed rail is icon-only, with a short
 * gap marking where the apps begin (the sidebar decides via sidebarOpen). */
export function LensList(): React.JSX.Element {
  const { sidebarOpen } = useShell()
  const isSelected = useIsSelected()

  if (!sidebarOpen) {
    return (
      <nav className="moki-lens-rail" aria-label="Lenses">
        <RailButtons items={LENSES} />
        <span className="moki-rail-gap" aria-hidden="true" />
        <RailButtons items={APPS} />
      </nav>
    )
  }

  return (
    <>
      <nav className="moki-lens-list" aria-label="Lenses">
        {LENSES.map((lens) => (
          <Fragment key={lens.id}>
            <LensRow lens={lens} />
            {/* Sidebar pins (mok-29k) pop out from underneath the Docs
             * button while docs is the active lens — expanded sidebar only,
             * so the collapsed rail never shows pins. */}
            {lens.id === 'docs' && isSelected(lens.id) && <DocsSidebarPins />}
          </Fragment>
        ))}
      </nav>
      <nav className="moki-lens-list moki-app-list" aria-labelledby="moki-apps-heading">
        <Text variant="small" id="moki-apps-heading" className="moki-sidebar-heading">
          Apps
        </Text>
        {APPS.map((app) => (
          <LensRow key={app.id} lens={app} />
        ))}
      </nav>
    </>
  )
}
