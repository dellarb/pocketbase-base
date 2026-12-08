// APP-OWNED FILE (starter example). Replace with your app's landing page.
import { Link } from 'react-router'
import { useAppName } from '../../core/lib/appName'
import { useSession } from '../../core/lib/session'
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
      <section className="panel">
        <h2>Get started</h2>
        <ul>
          {atLeast('user') && (
            <li>
              <Link to="/notes">Notes</Link>: the starter’s example feature, for any signed-in user.
            </li>
          )}
          {atLeast('admin') && (
            <li>
              <Link to="/accounts">Accounts</Link>: invite people and manage roles.
            </li>
          )}
          <li>
            <Link to="/settings">Settings</Link>: your profile and password.
          </li>
        </ul>
      </section>
    </>
  )
}
