// CORE TEST HARNESS (pocketbase-base). Apps can reuse it for their own e2e tests.
//
// Starts throwaway containers: Mailpit, and PocketBase from the pinned upstream
// image with this checkout's pb_hooks and pb_migrations mounted, on a temp data
// dir. Needs Docker; tests skip when the images are missing.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import net from 'node:net'

export const REPO = resolve(import.meta.dirname, '..')
export const PB_IMAGE = process.env.PB_TEST_IMAGE || 'ghcr.io/muchobien/pocketbase:0.42.2'
export const MAILPIT_IMAGE = process.env.MAILPIT_IMAGE || 'axllent/mailpit:latest'
const KEY = 'e2e-encryption-key-0123456789abc' // 32 chars

const have = (img) => spawnSync('docker', ['image', 'inspect', img], { stdio: 'ignore' }).status === 0
export const SKIP = have(PB_IMAGE) && have(MAILPIT_IMAGE) ? false : `docker images ${PB_IMAGE} / ${MAILPIT_IMAGE} not available`

export function freePort() {
  return new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) })
  })
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function startMailpit() {
  const smtp = await freePort()
  const http = await freePort()
  const id = execFileSync('docker', ['run', '-d', '--rm', '--network', 'host', MAILPIT_IMAGE,
    '--smtp', `127.0.0.1:${smtp}`, '--listen', `127.0.0.1:${http}`], { encoding: 'utf8' }).trim()
  const url = `http://127.0.0.1:${http}`
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(url + '/api/v1/messages')).ok) break } catch { /* not up */ }
    await sleep(250)
  }
  return {
    smtp, url,
    stop: () => spawnSync('docker', ['rm', '-f', id], { stdio: 'ignore' }),
    /** Wait for the newest mail to `to` whose subject matches, and return its text + html. */
    async latest(to, subject = /./, afterIso = '') {
      for (let i = 0; i < 40; i++) {
        const res = await (await fetch(`${url}/api/v1/search?query=${encodeURIComponent('to:' + to)}`)).json()
        const hit = (res.messages || []).find((m) => subject.test(m.Subject) && (!afterIso || m.Created > afterIso))
        if (hit) {
          const full = await (await fetch(`${url}/api/v1/message/${hit.ID}`)).json()
          return { subject: hit.Subject, text: full.Text || '', html: full.HTML || '' }
        }
        await sleep(250)
      }
      throw new Error(`no mail to ${to} matching ${subject}`)
    },
  }
}

/**
 * A PocketBase instance. `env` is passed to the container; `dataDir` may be
 * reused across restarts. `hooksDir`/`migrationsDir` default to this checkout.
 */
export async function startPocketBase({ env = {}, dataDir, hooksDir, migrationsDir, expectFail = false } = {}) {
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const dir = dataDir || mkdtempSync(join(tmpdir(), 'pbb-e2e-'))
  chmodSync(dir, 0o777)
  const envArgs = Object.entries({ PB_ENCRYPTION_KEY: KEY, PB_PUBLIC_URL: base, ...env })
    .flatMap(([k, v]) => ['-e', `${k}=${v}`])
  const mounts = ['-v', `${dir}:/pb_data`,
    '-v', `${hooksDir || join(REPO, 'pb_hooks')}:/pb_hooks:ro`,
    '-v', `${migrationsDir || join(REPO, 'pb_migrations')}:/pb_migrations:ro`]
  const common = ['--network', 'host', '--user', `${process.getuid()}:${process.getgid()}`, ...envArgs, ...mounts,
    '--entrypoint', '/usr/local/bin/pocketbase', PB_IMAGE]
  const flags = ['--dir=/pb_data', '--migrationsDir=/pb_migrations', '--hooksDir=/pb_hooks', '--encryptionEnv=PB_ENCRYPTION_KEY']

  if (expectFail) {
    const r = spawnSync('docker', ['run', '--rm', ...common, 'serve', `--http=127.0.0.1:${port}`, ...flags],
      { encoding: 'utf8', timeout: 30000 })
    return { status: r.status, output: (r.stdout || '') + (r.stderr || ''), dataDir: dir }
  }

  execFileSync('docker', ['run', '--rm', ...common, 'superuser', 'upsert', 'su@example.com', 'su-password-123', ...flags], { stdio: 'ignore' })
  const id = execFileSync('docker', ['run', '-d', ...common, 'serve', `--http=127.0.0.1:${port}`, ...flags], { encoding: 'utf8' }).trim()
  let up = false
  for (let i = 0; i < 80 && !up; i++) {
    try { up = (await fetch(base + '/api/health')).ok } catch { /* not up */ }
    if (!up) await sleep(250)
  }
  const logs = () => spawnSync('docker', ['logs', id], { encoding: 'utf8' }).stderr
  if (!up) {
    const out = logs()
    spawnSync('docker', ['rm', '-f', id], { stdio: 'ignore' })
    throw new Error('PocketBase did not start:\n' + out)
  }

  async function api(method, path, body, token) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
    return { status: res.status, json }
  }
  const ok = async (p) => { const r = await p; assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.json)}`); return r.json }
  // null when superusers need MFA (APP_ENV=production; sign in with signIn(…, '_superusers'))
  // or the test IP is off SUPERUSER_IPS.
  const suAuth = await api('POST', '/api/collections/_superusers/auth-with-password',
    { identity: 'su@example.com', password: 'su-password-123' })
  const su = suAuth.status === 200 ? suAuth.json.token : null

  return {
    base, dataDir: dir, api, ok, su, logs,
    stop: () => spawnSync('docker', ['rm', '-f', id], { stdio: 'ignore' }),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

/**
 * Hooks and migrations with ONLY the core files, plus the core test ladder
 * (tests/fixtures/app_config.js). Core tests use this so an app's own hooks,
 * migrations and ladder can neither break nor mask them. Remove the dirs after.
 */
export function coreOnlyDirs() {
  const hooks = mkdtempSync(join(tmpdir(), 'pbb-core-hooks-'))
  const migrations = mkdtempSync(join(tmpdir(), 'pbb-core-migs-'))
  for (const f of readdirSync(join(REPO, 'pb_hooks'))) {
    if (f.startsWith('core_')) copyFileSync(join(REPO, 'pb_hooks', f), join(hooks, f))
  }
  copyFileSync(join(REPO, 'tests', 'fixtures', 'app_config.js'), join(hooks, 'app_config.js'))
  for (const f of readdirSync(join(REPO, 'pb_migrations'))) {
    const ts = Number(f.split('_')[0])
    if (ts >= 1700000000 && ts <= 1709999999) copyFileSync(join(REPO, 'pb_migrations', f), join(migrations, f))
  }
  return { hooks, migrations, cleanup: () => { rmSync(hooks, { recursive: true, force: true }); rmSync(migrations, { recursive: true, force: true }) } }
}

/**
 * Password sign-in, completing email-code MFA through Mailpit when challenged.
 * `collection` may be `_superusers` (PocketBase's own OTP mail template).
 */
export async function signIn(pb, mail, email, password, collection = 'users') {
  const since = new Date().toISOString()
  const first = await pb.api('POST', `/api/collections/${collection}/auth-with-password`, { identity: email, password })
  if (first.status === 200) return first.json.token
  assert.equal(first.status, 401, JSON.stringify(first.json))
  const mfaId = first.json.mfaId
  assert.ok(mfaId, 'expected an MFA challenge')
  const { otpId } = await pb.ok(pb.api('POST', `/api/collections/${collection}/request-otp`, { email }))
  const m = await mail.latest(email, collection === 'users' ? /sign-in code/ : /./, since)
  const code = (collection === 'users' ? m.text.match(/code: (\d{6})/) : m.text.match(/\b(\d{6,})\b/))[1]
  const done = await pb.ok(pb.api('POST', `/api/collections/${collection}/auth-with-otp`, { otpId, password: code, mfaId }))
  return done.token
}

/**
 * A realtime (SSE) client subscribed to `topics` with `token`. `events` fills
 * as messages arrive ({ event, data }); call `close()` when done.
 */
export async function realtime(pb, token, topics) {
  const ctrl = new AbortController()
  const res = await fetch(pb.base + '/api/realtime', { signal: ctrl.signal })
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  const events = []
  let connect
  const connected = new Promise((r) => { connect = r })
  void (async () => {
    let buf = ''
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        let i
        while ((i = buf.indexOf('\n\n')) !== -1) {
          const ev = {}
          for (const line of buf.slice(0, i).split('\n')) {
            const m = line.match(/^(\w+):(.*)$/)
            if (m) ev[m[1]] = (ev[m[1]] ?? '') + m[2].trim()
          }
          buf = buf.slice(i + 2)
          if (ev.event === 'PB_CONNECT') connect(JSON.parse(ev.data).clientId)
          else events.push({ event: ev.event, data: ev.data ? JSON.parse(ev.data) : null })
        }
      }
    } catch { /* aborted */ }
  })()
  const clientId = await connected
  await pb.ok(pb.api('POST', '/api/realtime', { clientId, subscriptions: topics }, token))
  return { events, close: () => ctrl.abort() }
}

/** Invite through the admin route and accept through the mailed link. Returns the user id. */
export async function inviteAndAccept(pb, mail, adminToken, email, role, password = 'user-password-1') {
  const since = new Date().toISOString()
  const inv = await pb.ok(pb.api('POST', '/api/app/admin/invite', { email, role, full_name: 'Test ' + role }, adminToken))
  assert.equal(inv.mailed, true)
  const m = await mail.latest(email, /invited/, since)
  const token = m.html.match(/#\/auth\/reset\/([A-Za-z0-9._-]+)/)[1]
  assert.ok(inv.invite_url.endsWith(token), 'API returns the same link that was mailed')
  await pb.ok(pb.api('POST', '/api/collections/users/confirm-password-reset', { token, password, passwordConfirm: password }))
  return inv.user_id
}

/** Env for a test instance wired to Mailpit, with a bootstrap admin. */
export function testEnv(mail, extra = {}) {
  return {
    APP_ENV: 'development',
    AUTH_METHODS: 'password,otp',
    AUTH_MFA: 'admin',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(mail.smtp),
    SMTP_SENDER_ADDRESS: 'noreply@example.com',
    RATE_LIMITS: 'off',
    BOOTSTRAP_ADMIN_EMAIL: 'admin@example.com',
    BOOTSTRAP_ADMIN_PASSWORD: 'admin-password-1',
    ...extra,
  }
}
