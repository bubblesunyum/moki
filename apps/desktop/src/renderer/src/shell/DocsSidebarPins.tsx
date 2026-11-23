import { useEffect, useState } from 'react'
import type { DocItem } from '../../../../../../packages/protocol/src/index'
import { ContextMenu, Text } from '../ui'
import type { ContextMenuItem } from '../ui'
import { clampMenuPosition } from '../ui/ContextMenu'
import { DocMark } from '../lenses/docs/DocMark'
import {
  readLastDocId,
  requestDocOpen,
  sidebarPinStore,
  subscribeDocSelected,
  usePinStore
} from '../lenses/docs/docsPins'
import { useShell } from './ShellProvider'

/* Pinned docs under the Docs lens row (mok-29k): rendered only while docs
 * is the active lens and the sidebar is expanded (the collapsed rail shows
 * no pins — LensList renders this in its expanded branch only). One line
 * each: the doc's mark plus title, quiet like the lens rows, one indent
 * step in. Clicking opens the doc in the docs preview — selecting the lens
 * first when another is active; the pending-open key carries the open
 * across the lens remount. Right-click offers Unpin. The store holds
 * snapshots refreshed from live list data by the lens, so a vanished doc
 * stays openable from its snapshot until unpinned. */
export function DocsSidebarPins(): React.JSX.Element | null {
  const pins = usePinStore(sidebarPinStore)
  const { activeLens, selectLens } = useShell()
  const [selectedId, setSelectedId] = useState<string | null>(() => readLastDocId() ?? null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)

  useEffect(() => subscribeDocSelected((id) => setSelectedId(id)), [])

  function openPin(pin: DocItem): void {
    requestDocOpen(pin.id)
    if (activeLens !== 'docs') selectLens('docs')
  }

  if (pins.length === 0) return null

  const menuItems: ContextMenuItem[] =
    menu === null
      ? []
      : [
          {
            id: 'unpin-sidebar',
            label: 'Unpin from sidebar',
            icon: 'pin',
            onSelect: () => sidebarPinStore.unpin(menu.id)
          }
        ]

  return (
    <div className="moki-docs-sidebar-pins" data-testid="docs-sidebar-pins">
      {pins.map((pin) => {
        const selected = pin.id === selectedId
        return (
          <button
            key={pin.id}
            type="button"
            className={selected ? 'moki-docs-sidebar-pin selected-lit' : 'moki-docs-sidebar-pin'}
            data-testid={`docs-sidebar-pin-${pin.id}`}
            aria-current={selected}
            onClick={() => openPin(pin)}
            onContextMenu={(e) => {
              e.preventDefault()
              const { x, y } = clampMenuPosition(e.clientX, e.clientY)
              setMenu({ id: pin.id, x, y })
            }}
          >
            <DocMark doc={pin} />
            <Text variant={selected ? 'control-selected' : 'control'} className="moki-lens-label">
              {pin.title}
            </Text>
          </button>
        )
      })}
      {menu !== null && (
        <ContextMenu
          label="Sidebar pin options"
          items={menuItems}
          onClose={() => setMenu(null)}
          style={{ position: 'fixed', left: menu.x, top: menu.y, zIndex: 20 }}
        />
      )}
    </div>
  )
}
