import PocketBase, { type RecordModel } from 'pocketbase'

/**
 * The PocketBase client. CORE FILE.
 *
 * Same-origin by default: in dev Vite proxies /api to PocketBase, in production
 * PocketBase serves this app from pb_public. Apps use `pb` directly for their
 * own collections, and `getApi`/`callApi` for their own hook routes.
 */
export const pb = new PocketBase(import.meta.env.VITE_PB_URL ?? '/')

// Don't cancel overlapping identical requests (StrictMode double-invokes effects).
pb.autoCancellation(false)

/** The authenticated `users` record. The auth record *is* the profile. */
export interface AuthUser extends RecordModel {
  email: string
  full_name: string
  phone: string
  role: string
  suspended: boolean
  deleted_at: string
  verified: boolean
  created: string
  updated: string
}

/** The current session's user, or null. */
export function currentUser(): AuthUser | null {
  const record = pb.authStore.record
  return pb.authStore.isValid && record?.collectionName === 'users' ? (record as AuthUser) : null
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** A POST to a hook route (`/api/app/...`). Errors carry the server's message. */
export async function callApi<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

/** A GET from a hook route. */
export async function getApi<T>(path: string): Promise<T> {
  return request<T>(path, { method: 'GET' })
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (pb.authStore.token) headers.Authorization = pb.authStore.token
  const response = await fetch(baseUrl() + path, { ...init, headers })
  const text = await response.text()
  let payload: unknown = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    // non-JSON error page
  }
  if (!response.ok) {
    const p = payload as { message?: string; error?: string } | null
    throw new ApiError(response.status, p?.error ?? p?.message ?? `Request failed (${response.status})`)
  }
  return payload as T
}

function baseUrl(): string {
  return (import.meta.env.VITE_PB_URL ?? '/').replace(/\/$/, '')
}

/** A readable message from an SDK or API error. */
export function messageOf(err: unknown, fallback: string): string {
  const data = (err as { response?: { message?: string; data?: Record<string, { message?: string }> } } | null)?.response
  const field = data?.data && Object.values(data.data)[0]?.message
  if (field) return field
  if (data?.message) return data.message
  if (err instanceof Error && err.message) return err.message
  return fallback
}
