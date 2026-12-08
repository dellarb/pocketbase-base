// APP-OWNED FILE. Your app's frontend structure: branding, nav and routes.
//
// The app name and the role ladder come from the server (APP_NAME and
// pb_hooks/app_config.js), so they are not repeated here. `minRole` hides nav
// items and guards routes in the UI only; enforce access in API rules/hooks.
//
// Core adds Home ("/" -> `home`), Settings and, for admins, Accounts.
import { HomePage } from './app/pages/HomePage'
import { NotesPage } from './app/pages/NotesPage'
import type { AppDefinition } from './core/lib/types'

export const app: AppDefinition = {
  tagline: 'Invitation only',
  logo: '/brand/logo.svg',
  home: HomePage,
  nav: [{ to: '/notes', label: 'Notes', icon: 'table', minRole: 'staff' }],
  routes: [{ path: 'notes', component: NotesPage, minRole: 'staff' }],
}
