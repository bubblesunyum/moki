import { createElement, type ComponentType } from 'react'
import type { FigmaIconName } from '../ui'
import { AtlasLens } from './atlas/AtlasLens'
import { CommerceLens } from './commerce/CommerceLens'
import { DayLens } from './day/DayLens'
import { DocsLens } from './docs/DocsLens'
import { FeedLens } from './feed/FeedLens'
import { MessagesLens } from './messages/MessagesLens'
import { NotificationsLens } from './notifications/NotificationsLens'
import { PlaceholderLens } from './PlaceholderLens'
import { SwatchesApp } from './swatches/SwatchesApp'

export type LensId =
  | 'day'
  | 'atlas'
  | 'messages'
  | 'docs'
  | 'tasks'
  | 'calendar'
  | 'feed'
  | 'notifications'
  | 'commerce'
  | 'library'
  | 'files'
  | 'places'
  | 'people'
  | 'code'
  | 'swatches'

export interface LensDef {
  id: LensId
  title: string
  icon: FigmaIconName
  Component: ComponentType
}

/* Every other lens is a placeholder until its bead lands. */
function placeholderLens(title: string): ComponentType {
  function Placeholder(): React.JSX.Element {
    return createElement(PlaceholderLens, { title })
  }
  Placeholder.displayName = `${title}Lens`
  return Placeholder
}

const MESSAGES: LensDef = {
  id: 'messages',
  title: 'Messages',
  icon: 'messages',
  Component: MessagesLens
}

/* Spec order from the brief (§3 lens table). */
export const LENSES: LensDef[] = [
  { id: 'day', title: 'Day', icon: 'today', Component: DayLens },
  { id: 'atlas', title: 'Atlas', icon: 'map', Component: AtlasLens },
  MESSAGES,
  { id: 'docs', title: 'Docs', icon: 'notes', Component: DocsLens },
  { id: 'tasks', title: 'Tasks', icon: 'tasks', Component: placeholderLens('Tasks') },
  { id: 'calendar', title: 'Calendar', icon: 'calendar', Component: placeholderLens('Calendar') },
  { id: 'feed', title: 'Feed', icon: 'globe', Component: FeedLens },
  {
    id: 'notifications',
    title: 'Notifications',
    icon: 'notifications',
    Component: NotificationsLens
  },
  { id: 'commerce', title: 'Commerce', icon: 'commerce', Component: CommerceLens },
  { id: 'library', title: 'Library', icon: 'bookmarks', Component: placeholderLens('Library') },
  { id: 'files', title: 'Files', icon: 'files', Component: placeholderLens('Files') },
  { id: 'places', title: 'Places', icon: 'map-pin', Component: placeholderLens('Places') },
  { id: 'people', title: 'People', icon: 'people', Component: placeholderLens('People') },
  { id: 'code', title: 'Code', icon: 'code', Component: placeholderLens('Code') }
]

/* Apps: small tools that aren't views over a source. They route like
 * lenses but list under their own "Apps" heading in the sidebar. */
export const APPS: LensDef[] = [
  { id: 'swatches', title: 'Swatches', icon: 'palette', Component: SwatchesApp }
]

/* Everything the shell can route to: lenses, then apps. */
export const ROUTES: LensDef[] = [...LENSES, ...APPS]

export const DEFAULT_LENS_ID: LensId = 'messages'

export function lensById(id: LensId): LensDef {
  return ROUTES.find((lens) => lens.id === id) ?? MESSAGES
}
