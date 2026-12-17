import { useEffect, useState } from 'react'
import { callApi, getApi } from '../lib/pb'
import { startOidc } from '../lib/oidc'
import { Field } from '../ui/Field'
import { Notice } from '../ui/Parts'

type Config = {
  enabled: boolean; displayName: string; issuer: string; clientId: string
  clientSecret?: string; autoRedirect: boolean; autoLink: boolean; trustProviderMfa: boolean
  sessionMaxMinutes: number
}
type View = { values: Config; managed: Record<string, boolean>; hasSecret: boolean; errors: string[]
  validationErrors: string[]; callbackURL: string; releaseReady: boolean; active: boolean }
const standard: Array<[keyof Config, string]> = [
  ['displayName', 'Provider name'], ['issuer', 'Issuer URL'], ['clientId', 'Client ID'],
]
const flags: Array<[keyof Config, string]> = [
  ['enabled', 'Enable OIDC when available'], ['autoRedirect', 'Automatically initiate SSO'],
  ['autoLink', 'Automatically link verified email accounts'], ['trustProviderMfa', 'Trust identity provider MFA'],
]

export function OidcSettings() {
  const [view, setView] = useState<View | null>(null)
  const [changes, setChanges] = useState<Partial<Config>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let live = true
    void getApi<View>('/api/app/admin/oidc').then(r => { if (live) setView(r) }).catch(() => { if (live) setError('Could not load SSO settings.') })
    return () => { live = false }
  }, [])
  if (!view) return error ? <section className="panel"><Notice tone="error">{error}</Notice></section> : null
  const values = { ...view.values, ...changes }
  function change<K extends keyof Config>(key: K, value: Config[K]) {
    setChanges(old => ({ ...old, [key]: value })); setSaved(false)
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setSaved(false); setError('')
    try {
      const result = await callApi<View>('/api/app/admin/oidc', changes)
      setView(result); setChanges({}); setSaved(true)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save SSO settings.') }
    finally { setBusy(false) }
  }
  const managed = (key: keyof Config) => view.managed[key] ? ' (managed by environment)' : ''
  const field = ([key, label]: [keyof Config, string]) =>
    <Field key={key} label={label + managed(key)}>
      <input value={String(values[key] ?? '')} disabled={view.managed[key]} onChange={e => change(key, e.target.value)} />
    </Field>
  return <section className="panel" aria-labelledby="oidc-settings-h">
    <h2 id="oidc-settings-h">Single sign-on (OIDC)</h2>
    {!view.releaseReady && <Notice tone="info">Configuration can be staged. Login is available only in a disposable development UAT instance.</Notice>}
    <form className="form-stack" onSubmit={save}>
      {flags.map(([key, label]) => <label key={key}><input type="checkbox" checked={Boolean(values[key])} disabled={view.managed[key]}
        onChange={e => change(key, e.target.checked)} /> {label + managed(key)}</label>)}
      {standard.map(field)}
      <Field label={'Client secret' + managed('clientSecret')} hint={view.hasSecret ? 'A secret is configured. Leave untouched to retain it.' : 'No secret configured.'}>
        <input type="password" autoComplete="new-password" value={changes.clientSecret ?? ''} disabled={view.managed.clientSecret}
          onChange={e => change('clientSecret', e.target.value)} />
      </Field>
      <Field label="Callback URL"><input readOnly value={view.callbackURL} /></Field>
      <button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(view.callbackURL)}>Copy callback URL</button>
      <Field label={'Maximum local session (minutes)' + managed('sessionMaxMinutes')}>
        <input type="number" min={1} max={1440} required value={values.sessionMaxMinutes} disabled={view.managed.sessionMaxMinutes}
          onChange={e => change('sessionMaxMinutes', Number(e.target.value))} />
      </Field>
      {[...view.errors, ...view.validationErrors].map((message, i) => <Notice key={i} tone="error">{message}</Notice>)}
      {error && <Notice tone="error">{error}</Notice>}
      {saved && <Notice tone="ok">Configuration saved. Restart the instance to apply.</Notice>}
      <button type="submit" className="btn btn-primary" disabled={busy || Object.keys(changes).length === 0}>Save configuration</button>
      {view.active && <button type="button" className="btn" onClick={() => void startOidc(true).catch(() => setError('Sign in locally again before linking.'))}>Test SSO / link my account</button>}
    </form>
  </section>
}
