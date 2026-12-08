import { useCallback, useEffect, useState } from 'react'
import { currentUser, getApi, pb, type AuthUser } from './pb'
import type { Profile, ServerConfig } from './types'

export interface AuthState {
  config: ServerConfig | null
  profile: Profile | null
  loading: boolean
  /** Shown on the sign-in screen, e.g. after a session was ended server-side. */
  notice: string | null
  signOut: () => Promise<void>
  reload: () => Promise<void>
}

/**
 * Loads the public server config and tracks the session. CORE FILE.
 *
 * The stored session is re-validated against the server on load (auth-refresh),
 * so a suspended or deleted account, whose tokens the server has revoked, is
 * signed out instead of being shown a stale shell.
 */
export function useAuth(): AuthState {
  const [config, setConfig] = useState<ServerConfig | null>(null)
  const [profile, setProfile] = useState<Profile | null>(() => toProfile(currentUser()))
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<string | null>(() => takeNotice())

  const reload = useCallback(async () => {
    if (pb.authStore.isValid) {
      try {
        await pb.collection('users').authRefresh()
      } catch (err) {
        const status = (err as { status?: number }).status
        // 401/403/404: the server no longer accepts this session.
        if (status && status >= 400 && status < 500) {
          pb.authStore.clear()
          setNotice('Your session has ended. Please sign in again.')
        }
        // Network errors keep the cached session.
      }
    }
    setProfile(toProfile(currentUser()))
  }, [])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const cfg = await getApi<ServerConfig>('/api/app/config')
        if (active) setConfig(cfg)
      } catch {
        if (active) setNotice('Cannot reach the server. Try again shortly.')
      }
      await reload()
      if (active) setLoading(false)
    })()
    const unsubscribe = pb.authStore.onChange(() => {
      if (!active) return
      setProfile(toProfile(currentUser()))
      setNotice(pb.authStore.isValid ? null : takeNotice())
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [reload])

  const signOut = useCallback(async () => {
    pb.authStore.clear()
  }, [])

  return { config, profile, loading, notice, signOut, reload }
}

function toProfile(user: AuthUser | null): Profile | null {
  if (!user) return null
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name || null,
    phone: user.phone || null,
    role: user.role,
    verified: user.verified,
    created: user.created,
    updated: user.updated,
  }
}

const NOTICE_KEY = 'pbb.authNotice'

/** Leave a message for the sign-in screen (survives the sign-out that follows). */
export function leaveSignInNotice(text: string) {
  sessionStorage.setItem(NOTICE_KEY, text)
}

function takeNotice(): string | null {
  const text = sessionStorage.getItem(NOTICE_KEY)
  sessionStorage.removeItem(NOTICE_KEY)
  return text
}
