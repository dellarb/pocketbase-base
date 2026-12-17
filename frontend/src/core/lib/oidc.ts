import { markOidcSession } from './oidcSession'
import { callApi, pb, type AuthUser } from './pb'

type Pending = { state: string; verifier: string; returnPath: string }
const pendingKey = 'pbb.oidc.pending'
const skipKey = 'pbb.oidc.skipAuto'
const renewalKey = 'pbb.oidc.renew'

export function oidcCallback(): boolean {
  return window.location.hash.startsWith('#/oidc-callback?') && !!sessionStorage.getItem(pendingKey)
}

function safeReturn(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return '/'
  const url = new URL(path, window.location.origin)
  if (url.origin !== window.location.origin) return '/'
  return url.pathname + url.search + url.hash
}

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function startOidc(link = false) {
  sessionStorage.setItem(skipKey, '1')
  sessionStorage.removeItem(renewalKey)
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const result = await callApi<{ state: string; authorizationURL: string }>('/api/app/oidc/start', { challenge, link })
  const returnPath = safeReturn(window.location.pathname + window.location.search + window.location.hash)
  sessionStorage.setItem(pendingKey, JSON.stringify({ state: result.state, verifier, returnPath }))
  window.location.assign(result.authorizationURL)
}

export function shouldAutoOidc(auto: boolean) {
  return sessionStorage.getItem(renewalKey) === '1' || (auto && !sessionStorage.getItem(skipKey))
}

type Result = { token: string; record: AuthUser; meta?: { pbbOidc?: boolean } }
export type OidcResult = { mfaId?: string; returnPath: string }

function accept(result: Result, returnPath: string) {
  if (result.meta?.pbbOidc !== true || !markOidcSession(result.token)) throw new Error('Server did not issue a bounded SSO session.')
  sessionStorage.removeItem(skipKey)
  sessionStorage.removeItem(renewalKey)
  window.history.replaceState(null, '', safeReturn(returnPath))
  pb.authStore.save(result.token, result.record)
}

export async function finishOidc(callbackURL: string): Promise<OidcResult> {
  const query = new URLSearchParams(window.location.hash.slice('#/oidc-callback?'.length))
  const raw = sessionStorage.getItem(pendingKey)
  sessionStorage.removeItem(pendingKey)
  // Remove provider query parameters before any API request or navigation.
  window.history.replaceState(null, '', window.location.pathname)
  if (!raw) throw new Error('SSO sign-in was not initiated in this tab.')
  const pending = JSON.parse(raw) as Pending
  if (!pending.state || query.get('state') !== pending.state || query.has('error') || !query.get('code'))
    throw new Error('SSO was cancelled or could not be completed.')
  try {
    const result = await pb.send<Result>('/api/collections/users/auth-with-oauth2', {
      method: 'POST', headers: { 'X-PBB-OIDC-State': pending.state },
      body: { provider: 'oidc', code: query.get('code'), codeVerifier: pending.verifier, redirectURL: callbackURL },
    })
    accept(result, pending.returnPath)
    return { returnPath: pending.returnPath }
  } catch (err) {
    const mfaId = (err as { response?: { mfaId?: string } }).response?.mfaId
    if (mfaId) return { mfaId, returnPath: pending.returnPath }
    throw new Error('SSO failed. Check your local access or try another sign-in method.')
  }
}

export async function finishOidcMfa(otpId: string, code: string, mfaId: string, returnPath: string) {
  const result = await pb.send<Result>('/api/collections/users/auth-with-otp', {
    method: 'POST', body: { otpId, password: code, mfaId },
  })
  accept(result, returnPath)
}
