import { useEffect, useState } from 'react'
import { getApi } from '../lib/pb'
import { startOidc } from '../lib/oidc'
import { Notice } from '../ui/Parts'

export function OidcAccountLink() {
  const [linked, setLinked] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void getApi<{ linked: boolean; available: boolean }>('/api/app/oidc/me').then(r => {
      if (live && r.available) setLinked(r.linked)
    }).catch(() => { if (live) setError('Could not check your SSO identity.') })
    return () => { live = false }
  }, [])
  return <section className="panel">
    <h2>Single sign-on</h2>
    {linked === true && <p>Your account is linked to the identity provider.</p>}
    {linked === false && <>
      <p>Link your identity to your existing local account. Use a local sign-in method before linking.</p>
      <button type="button" className="btn" disabled={busy} onClick={() => {
        setBusy(true); setError('')
        void startOidc(true).catch(() => { setError('Sign in locally before linking.'); setBusy(false) })
      }}>Link my account</button>
    </>}
    {error && <Notice tone="error">{error}</Notice>}
  </section>
}
