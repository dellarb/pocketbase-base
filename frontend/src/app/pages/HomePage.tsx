// APP-OWNED FILE (starter example). Replace with your app's landing page.
import { Link } from 'react-router'
import { useAppName } from '../../core/lib/appName'
import { useSession } from '../../core/lib/session'
import { Icon } from '../../core/ui/Icon'
import { PageHeader } from '../../core/ui/Parts'

export function HomePage() {
  const { profile, atLeast, roleLabel } = useSession()
  const name = useAppName()
  return (
    <>
      <PageHeader
        title={`Hello, ${profile.full_name || profile.email}`}
        lead={`You’re signed in to ${name} as ${roleLabel(profile.role)}.`}
      />
      <nav className="shortcuts" aria-label="Quick links">
        {atLeast('user') && (
          <Link to="/notes">
            <Icon name="table" />
            <span><strong>Notes</strong>Read and share notes with other users.</span>
            <Icon name="chevronRight" />
          </Link>
        )}
        {atLeast('admin') && (
          <Link to="/accounts">
            <Icon name="users" />
            <span><strong>Accounts</strong>Invite people and manage access.</span>
            <Icon name="chevronRight" />
          </Link>
        )}
        <Link to="/settings">
          <Icon name="settings" />
          <span><strong>Account settings</strong>Manage your profile and sign-in options.</span>
          <Icon name="chevronRight" />
        </Link>
      </nav>
    </>
  )
}
