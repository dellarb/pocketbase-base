// CORE E2E TESTS (pocketbase-base): auth, account administration, field locks,
// token rotation (suspend, delete, role change), realtime cut-off, MFA, magic
// link, session lifetime, security headers, boot validation, production mode
// (superuser MFA opt-in + IP allowlist, rate limits, all-user MFA), SMTP
// precedence (env over /_/), bootstrap-once and
// bootstrap over existing accounts, rerun-safe migrations. Run: node --test tests/
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SKIP, coreOnlyDirs, inviteAndAccept as invite, realtime, signIn as login, sleep, startMailpit, startPocketBase, testEnv } from './harness.mjs'

// Core files only, with the fixture ladder member < staff < admin: an app's
// own hooks, migrations and roles cannot affect these tests.

const ADMIN = { email: 'admin@example.com', password: 'admin-password-1' }
let mail, pb, api, ok
const temps = []

let core
function env(extra = {}) {
  return testEnv(mail, { APP_NAME: 'E2E App', ...extra })
}
const boot = (opts) => startPocketBase({ hooksDir: core.hooks, migrationsDir: core.migrations, ...opts })

before(async () => {
  if (SKIP) return
  mail = await startMailpit()
  core = coreOnlyDirs()
  pb = await boot({ env: env() })
  api = pb.api
  ok = pb.ok
})

after(() => {
  pb?.stop()
  pb?.cleanup()
  mail?.stop()
  core?.cleanup()
  for (const d of temps) rmSync(d, { recursive: true, force: true })
})

const now = () => new Date().toISOString()
const signIn = (email, password) => login(pb, mail, email, password)
const inviteAndAccept = (adminToken, email, role, password) => invite(pb, mail, adminToken, email, role, password)

let adminToken, memberId, memberToken, staffId, staffToken

test('config and unknown API paths', { skip: SKIP }, async () => {
  const cfg = await ok(api('GET', '/api/app/config'))
  assert.equal(cfg.appName, 'E2E App')
  assert.deepEqual(cfg.authMethods, ['password', 'otp'])
  assert.deepEqual(cfg.roles.map((r) => r.value), ['member', 'staff', 'admin'])
  assert.equal(cfg.idleMinutes, 30)
  const r = await api('GET', '/api/does/not/exist')
  assert.equal(r.status, 404)
  assert.equal(r.json.message, 'API route not found.')
})

test('bootstrap admin signs in, with role-targeted MFA', { skip: SKIP }, async () => {
  adminToken = await signIn(ADMIN.email, ADMIN.password)
  assert.ok(adminToken)
  const audit = await ok(api('GET', '/api/collections/audit_log/records?filter=' + encodeURIComponent('action="bootstrap_admin"'), undefined, pb.su))
  assert.equal(audit.items.length, 1)
})

test('invite -> set password -> sign in (no MFA below admin)', { skip: SKIP }, async () => {
  memberId = await inviteAndAccept(adminToken, 'member@example.com', 'member')
  staffId = await inviteAndAccept(adminToken, 'staff@example.com', 'staff')
  const first = await api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' })
  assert.equal(first.status, 200, 'member is not subject to AUTH_MFA=admin')
  memberToken = first.json.token
  assert.equal(first.json.record.verified, true, 'accepting the invite verifies the email')
  staffToken = await signIn('staff@example.com', 'user-password-1')
  const dup = await api('POST', '/api/app/admin/invite', { email: 'MEMBER@example.com' }, adminToken)
  assert.equal(dup.status, 409)
  const resend = await api('POST', '/api/app/admin/resend-invite', { user_id: memberId }, adminToken)
  assert.equal(resend.status, 409, 'an accepted invite cannot be re-sent')
})

test('magic link: emailed link carries OTP id and code', { skip: SKIP }, async () => {
  const since = now()
  const { otpId } = await ok(api('POST', '/api/collections/users/request-otp', { email: 'member@example.com' }))
  const m = await mail.latest('member@example.com', /sign-in code/, since)
  const [, id, code] = m.html.match(/#\/auth\/otp\/([a-z0-9]+)\/(\d{6})/)
  assert.equal(id, otpId)
  const r = await ok(api('POST', '/api/collections/users/auth-with-otp', { otpId: id, password: code }))
  assert.equal(r.record.email, 'member@example.com')
  const fake = await ok(api('POST', '/api/collections/users/request-otp', { email: 'nobody@example.com' }))
  assert.ok(fake.otpId, 'unknown emails are not revealed')
})

test('security fields cannot be written over REST, by anyone but the hooks', { skip: SKIP }, async () => {
  for (const body of [{ role: 'admin' }, { suspended: true }, { deleted_at: '2020-01-01 00:00:00Z' }, { suspended_reason: 'x' }]) {
    const self = await api('PATCH', `/api/collections/users/records/${memberId}`, body, memberToken)
    assert.ok(self.status >= 400, `member set ${Object.keys(body)}: ${self.status}`)
    const asAdmin = await api('PATCH', `/api/collections/users/records/${memberId}`, body, adminToken)
    assert.ok(asAdmin.status >= 400, `admin set ${Object.keys(body)} over REST: ${asAdmin.status}`)
  }
  const create = await api('POST', '/api/collections/users/records',
    { email: 'rest@example.com', password: 'x-password-1', passwordConfirm: 'x-password-1', role: 'member' }, adminToken)
  assert.ok(create.status >= 400, 'no REST account creation')
  const del = await api('DELETE', `/api/collections/users/records/${memberId}`, undefined, adminToken)
  assert.ok(del.status >= 400, 'no REST account deletion')
  // Profile fields stay editable by the owner, and by an admin.
  await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { full_name: 'Mem Ber', phone: '123' }, memberToken))
  await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { phone: '456' }, adminToken))
  // Members see only themselves.
  const list = await ok(api('GET', '/api/collections/users/records', undefined, memberToken))
  assert.deepEqual(list.items.map((u) => u.id), [memberId])
  // Audit log: admin read only.
  assert.equal((await ok(api('GET', '/api/collections/audit_log/records', undefined, memberToken))).items.length, 0)
  assert.ok((await ok(api('GET', '/api/collections/audit_log/records', undefined, adminToken))).items.length > 0)
  const forge = await api('POST', '/api/collections/audit_log/records', { target_id: 'x', action: 'x' }, adminToken)
  assert.ok(forge.status >= 400)
})

test('admin routes: role checks and self-protection', { skip: SKIP }, async () => {
  const asMember = await api('POST', '/api/app/admin/set-role', { user_id: memberId, role: 'admin' }, memberToken)
  assert.equal(asMember.status, 403)
  const anon = await api('POST', '/api/app/admin/invite', { email: 'x@example.com' })
  assert.equal(anon.status, 401)
  const accounts = await ok(api('GET', '/api/app/admin/accounts', undefined, adminToken))
  assert.deepEqual(accounts.items.map((u) => u.email).sort(), [ADMIN.email, 'member@example.com', 'staff@example.com'])
  assert.equal((await api('GET', '/api/app/admin/accounts', undefined, memberToken)).status, 403)
  const adminId = accounts.items.find((u) => u.email === ADMIN.email).id
  for (const [route, body] of [['set-role', { role: 'member' }], ['suspend', {}], ['delete', {}]]) {
    const r = await api('POST', `/api/app/admin/${route}`, { user_id: adminId, ...body }, adminToken)
    assert.equal(r.status, 400, `${route} on self`)
  }
  const bad = await api('POST', '/api/app/admin/set-role', { user_id: memberId, role: 'emperor' }, adminToken)
  assert.equal(bad.status, 400)
  const set = await ok(api('POST', '/api/app/admin/set-role', { user_id: staffId, role: 'member' }, adminToken))
  assert.equal(set.role, 'member')
  await ok(api('POST', '/api/app/admin/set-role', { user_id: staffId, role: 'staff' }, adminToken))
})

test('a role change cuts off sessions; a promotion to an MFA role demands MFA', { skip: SKIP }, async () => {
  // memberToken was issued with a password only (members are below AUTH_MFA=admin).
  await ok(api('POST', '/api/app/admin/set-role', { user_id: memberId, role: 'admin' }, adminToken))
  assert.equal((await api('POST', '/api/collections/users/auth-refresh', undefined, memberToken)).status, 401, 'old token cannot refresh')
  assert.equal((await api('GET', '/api/app/admin/accounts', undefined, memberToken)).status, 401, 'old token gets no admin access')
  const pw = await api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' })
  assert.equal(pw.status, 401, 'a password alone no longer signs in')
  assert.ok(pw.json.mfaId, 'MFA challenge')
  const promoted = await signIn('member@example.com', 'user-password-1')
  await ok(api('GET', '/api/app/admin/accounts', undefined, promoted))
  // Demotion cuts off too, and a role change from the dashboard is covered as well.
  await ok(api('POST', '/api/app/admin/set-role', { user_id: memberId, role: 'member' }, adminToken))
  assert.equal((await api('POST', '/api/collections/users/auth-refresh', undefined, promoted)).status, 401)
  memberToken = (await ok(api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' }))).token
  await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { role: 'staff' }, pb.su))
  assert.equal((await api('POST', '/api/collections/users/auth-refresh', undefined, memberToken)).status, 401)
  await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { role: 'member' }, pb.su))
  memberToken = (await ok(api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' }))).token
  const audit = await ok(api('GET', '/api/collections/audit_log/records?filter=' + encodeURIComponent(`target_id="${memberId}" && action="role_changed"`), undefined, adminToken))
  assert.deepEqual(audit.items.map((a) => a.detail).sort(), ['admin -> member', 'member -> admin'])
})

test('session tokens last AUTH_SESSION_HOURS (default 8)', { skip: SKIP }, async () => {
  const payload = JSON.parse(Buffer.from(memberToken.split('.')[1], 'base64url').toString())
  const hours = (payload.exp * 1000 - Date.now()) / 3600e3
  assert.ok(hours > 7.9 && hours <= 8, `token lifetime ${hours}h`)
})

test('security headers on app and API responses, not on the dashboard', { skip: SKIP }, async () => {
  const r = await fetch(pb.base + '/api/app/config')
  const csp = r.headers.get('content-security-policy')
  assert.match(csp, /script-src 'self';/)
  assert.match(csp, /frame-ancestors 'none'/)
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  const dash = await fetch(pb.base + '/_/')
  assert.notEqual(dash.headers.get('content-security-policy'), csp, 'the dashboard keeps its own')
})

test('suspend cuts off existing tokens, not only new sign-ins; restore re-enables', { skip: SKIP }, async () => {
  const before = await api('GET', `/api/collections/users/records/${memberId}`, undefined, memberToken)
  assert.equal(before.status, 200)
  await ok(api('POST', '/api/app/admin/suspend', { user_id: memberId, reason: 'test' }, adminToken))
  const refresh = await api('POST', '/api/collections/users/auth-refresh', undefined, memberToken)
  assert.equal(refresh.status, 401, 'old token cannot refresh')
  const view = await api('GET', `/api/collections/users/records/${memberId}`, undefined, memberToken)
  assert.ok(view.status === 401 || view.status === 404, `old token cannot read: ${view.status}`)
  const login = await api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' })
  assert.ok(login.status >= 400, 'suspended cannot sign in')
  const otp = await ok(api('POST', '/api/collections/users/request-otp', { email: 'member@example.com' }))
  assert.ok(otp.otpId) // indistinguishable, but…
  await ok(api('POST', '/api/app/admin/restore', { user_id: memberId }, adminToken))
  memberToken = (await ok(api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' }))).token
})

test('an open realtime subscription stops receiving once the account is suspended', { skip: SKIP }, async () => {
  const rt = await realtime(pb, memberToken, [`users/${memberId}`])
  try {
    const seen = async (phone) => {
      for (let i = 0; i < 20; i++) {
        if (rt.events.some((e) => e.data?.record?.phone === phone)) return true
        await sleep(100)
      }
      return false
    }
    await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { phone: 'rt-1' }, adminToken))
    assert.ok(await seen('rt-1'), 'live account receives its own record updates')
    await ok(api('POST', '/api/app/admin/suspend', { user_id: memberId, reason: 'rt' }, adminToken))
    await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { phone: 'rt-2' }, adminToken))
    assert.equal(await seen('rt-2'), false, 'suspended account receives nothing more')
  } finally {
    rt.close()
  }
  await ok(api('POST', '/api/app/admin/restore', { user_id: memberId }, adminToken))
  memberToken = (await ok(api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' }))).token
})

test('a suspension made outside the hooks (superuser dashboard) still rotates tokens', { skip: SKIP }, async () => {
  await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { suspended: true }, pb.su))
  const r = await api('POST', '/api/collections/users/auth-refresh', undefined, memberToken)
  assert.equal(r.status, 401)
  await ok(api('PATCH', `/api/collections/users/records/${memberId}`, { suspended: false }, pb.su))
  memberToken = (await ok(api('POST', '/api/collections/users/auth-with-password', { identity: 'member@example.com', password: 'user-password-1' }))).token
})

test('delete tombstones (token dead, email freed), purge removes, audit survives', { skip: SKIP }, async () => {
  const doomed = await inviteAndAccept(adminToken, 'doomed@example.com', 'member')
  const t = (await ok(api('POST', '/api/collections/users/auth-with-password', { identity: 'doomed@example.com', password: 'user-password-1' }))).token
  await ok(api('POST', '/api/app/admin/delete', { user_id: doomed }, adminToken))
  assert.equal((await api('POST', '/api/collections/users/auth-refresh', undefined, t)).status, 401)
  const login = await api('POST', '/api/collections/users/auth-with-password', { identity: 'doomed@example.com', password: 'user-password-1' })
  assert.ok(login.status >= 400)
  const again = await api('POST', '/api/app/admin/delete', { user_id: doomed }, adminToken)
  assert.equal(again.status, 404)
  // The address can be invited again while the tombstone exists.
  await ok(api('POST', '/api/app/admin/invite', { email: 'doomed@example.com' }, adminToken))
  const tomb = await ok(api('GET', '/api/app/admin/accounts?deleted=1', undefined, adminToken))
  assert.ok(tomb.items.some((u) => u.id === doomed))
  const livePurge = await api('POST', '/api/app/admin/purge', { user_id: memberId }, adminToken)
  assert.equal(livePurge.status, 409, 'only tombstones can be purged')
  await ok(api('POST', '/api/app/admin/purge', { user_id: doomed }, adminToken))
  const gone = await api('GET', `/api/collections/users/records/${doomed}`, undefined, pb.su)
  assert.equal(gone.status, 404)
  const trail = await ok(api('GET', '/api/collections/audit_log/records?filter=' + encodeURIComponent(`target_id="${doomed}"`) + '&sort=created', undefined, adminToken))
  assert.deepEqual(trail.items.map((a) => a.action), ['invite_created', 'deleted', 'purged'])
  assert.equal(trail.items[1].target_email, 'doomed@example.com', 'real address kept on the audit row')
})

test('boot refuses bad configuration', { skip: SKIP }, async () => {
  const cases = [
    [{ AUTH_MFA: 'bogus' }, /AUTH_MFA must be/],
    [{ AUTH_METHODS: 'password', AUTH_MFA: 'all' }, /AUTH_MFA needs both factors/],
    [{ AUTH_METHODS: 'password,carrier-pigeon' }, /unknown method/],
    [{ PB_PUBLIC_URL: 'not a url' }, /PB_PUBLIC_URL/],
    [{ SMTP_HOST: '', SMTP_REQUIRED: '1' }, /SMTP is not configured/],
    [{ BOOTSTRAP_ADMIN_PASSWORD: '' }, /must be set together/],
    [{ APP_ENV: '' }, /APP_ENV must be production or development/],
    [{ SMTP_HOST: '', SMTP_REQUIRED: '0' }, /SMTP_REQUIRED=0 cannot be used with AUTH_METHODS=otp/],
    [{ AUTH_SESSION_HOURS: '0' }, /AUTH_SESSION_HOURS must be/],
    [{ SUPERUSER_IPS: 'everyone' }, /SUPERUSER_IPS: not an IP/],
    [{ SUPERUSER_MFA: 'maybe' }, /SUPERUSER_MFA must be off or on/],
    [{ SUPERUSER_MFA: 'on', AUTH_METHODS: 'password' }, /SUPERUSER_MFA=on needs both factors/],
    // Production refuses every development shortcut at once.
    [{ APP_ENV: 'production', PB_PUBLIC_URL: 'http://app.example.com', PB_ENCRYPTION_KEY: '', AUTH_METHODS: 'password',
      AUTH_MFA: 'off', SMTP_REQUIRED: '0', RATE_LIMITS: 'off', DEV_SUPERUSER_SYNC: '1' },
    /https in production[\s\S]*PB_ENCRYPTION_KEY is required[\s\S]*SMTP_REQUIRED=0 is not allowed[\s\S]*SUPERUSER_MFA must be set in production[\s\S]*RATE_LIMITS=off is not allowed[\s\S]*SUPERUSER_IPS is required[\s\S]*DEV_SUPERUSER_SYNC=1 is not allowed/],
  ]
  for (const [extra, pattern] of cases) {
    const r = await boot({ env: env(extra), expectFail: true })
    temps.push(r.dataDir)
    assert.notEqual(r.status, 0, `should refuse ${JSON.stringify(extra)}`)
    assert.match(r.output, pattern)
  }
})

test('restart: bootstrap runs once, rate limits default on, ladder is enforced', { skip: SKIP }, async () => {
  pb.stop()
  // A changed bootstrap password must NOT be applied once the marker exists.
  const again = await boot({ dataDir: pb.dataDir, env: env({ BOOTSTRAP_ADMIN_PASSWORD: 'a-different-password', RATE_LIMITS: '' }) })
  pb = again
  api = again.api
  ok = again.ok
  const old = await api('POST', '/api/collections/users/auth-with-password', { identity: ADMIN.email, password: ADMIN.password })
  assert.equal(old.status, 401, 'original password still valid (MFA challenge, not a rejection)')
  assert.ok(old.json.mfaId)
  const changed = await api('POST', '/api/collections/users/auth-with-password', { identity: ADMIN.email, password: 'a-different-password' })
  assert.equal(changed.status, 400)
  const settings = await ok(api('GET', '/api/settings', undefined, again.su))
  assert.equal(settings.rateLimits.enabled, true)
  assert.ok(settings.rateLimits.rules.some((r) => r.label === '*:requestOTP'))
  assert.equal(settings.meta.appURL, again.base)
  assert.equal(settings.smtp.enabled, true)
  pb.stop()

  // Removing a role that users still hold must stop the boot.
  const hooks = mkdtempSync(join(tmpdir(), 'pbb-hooks-'))
  temps.push(hooks)
  cpSync(core.hooks, hooks, { recursive: true })
  const cfg = readFileSync(join(hooks, 'app_config.js'), 'utf8').replace(/\s*\{ value: "staff".*\n/, '\n')
  writeFileSync(join(hooks, 'app_config.js'), cfg)
  const r = await boot({ dataDir: pb.dataDir, hooksDir: hooks, env: env(), expectFail: true })
  assert.notEqual(r.status, 0)
  assert.match(r.output, /roles missing from app_config\.js: staff@example\.com=staff/)

  // A renamed ladder entry is synced into the select field on boot.
  writeFileSync(join(hooks, 'app_config.js'), readFileSync(join(core.hooks, 'app_config.js'), 'utf8')
    .replace('{ value: "staff", label: "Staff" },', '{ value: "staff", label: "Staff" },\n    { value: "manager", label: "Manager" },'))
  pb = await boot({ dataDir: pb.dataDir, hooksDir: hooks, env: env() })
  api = pb.api
  ok = pb.ok
  const users = await ok(api('GET', '/api/collections/users', undefined, pb.su))
  assert.deepEqual(users.fields.find((f) => f.name === 'role').values, ['member', 'staff', 'manager', 'admin'])
})

test('core migration is rerun-safe over existing data', { skip: SKIP }, async () => {
  const before = await ok(api('GET', '/api/collections/users/records?perPage=200', undefined, pb.su))
  const audit = await ok(api('GET', '/api/collections/audit_log/records', undefined, pb.su))
  pb.stop()
  // Re-apply the core migration under a new name, as an upgrade would.
  const migs = mkdtempSync(join(tmpdir(), 'pbb-migs-'))
  temps.push(migs)
  cpSync(core.migrations, migs, { recursive: true })
  copyFileSync(join(core.migrations, '1700000000_core_base.js'), join(migs, '1700000001_core_base_again.js'))
  pb = await boot({ dataDir: pb.dataDir, migrationsDir: migs, env: env() })
  const after = await pb.ok(pb.api('GET', '/api/collections/users/records?perPage=200', undefined, pb.su))
  assert.deepEqual(after.items.map((u) => [u.id, u.email, u.role, u.full_name]), before.items.map((u) => [u.id, u.email, u.role, u.full_name]))
  const auditAfter = await pb.ok(pb.api('GET', '/api/collections/audit_log/records', undefined, pb.su))
  assert.equal(auditAfter.totalItems, audit.totalItems)
})

test('bootstrap never takes over an existing account unless BOOTSTRAP_RECOVERY=1', { skip: SKIP }, async () => {
  // An existing database with no bootstrap marker (e.g. an app adopting the base).
  const plain = await boot({ env: env({ BOOTSTRAP_ADMIN_EMAIL: '', BOOTSTRAP_ADMIN_PASSWORD: '' }) })
  temps.push(plain.dataDir)
  await plain.ok(plain.api('POST', '/api/collections/users/records',
    { email: 'existing@example.com', password: 'existing-pass-1', passwordConfirm: 'existing-pass-1', role: 'member' }, plain.su))
  plain.stop()
  const boots = (extra) => boot({ dataDir: plain.dataDir, env: env({ BOOTSTRAP_ADMIN_EMAIL: 'existing@example.com', BOOTSTRAP_ADMIN_PASSWORD: 'taken-over-pass', ...extra }), expectFail: !extra.BOOTSTRAP_RECOVERY })
  const refused = await boots({})
  assert.notEqual(refused.status, 0)
  assert.match(refused.output, /already has an account[\s\S]*BOOTSTRAP_RECOVERY=1/)
  const recovered = await boots({ BOOTSTRAP_RECOVERY: '1' })
  try {
    const old = await recovered.api('POST', '/api/collections/users/auth-with-password', { identity: 'existing@example.com', password: 'existing-pass-1' })
    assert.equal(old.status, 400, 'old password replaced')
    const now = await recovered.api('POST', '/api/collections/users/auth-with-password', { identity: 'existing@example.com', password: 'taken-over-pass' })
    assert.ok(now.json.mfaId, 'promoted to admin (MFA challenge)')
  } finally {
    recovered.stop()
  }
})

test('production: superuser IP allowlist (no MFA by default), all-user MFA, rate limits enforced', { skip: SKIP }, async () => {
  const prodEnv = (extra = {}) => env({
    APP_ENV: 'production', PB_PUBLIC_URL: 'https://app.example.com', AUTH_MFA: 'all', RATE_LIMITS: 'on',
    SUPERUSER_MFA: 'off',
    SUPERUSER_IPS: '127.0.0.1/32,::1', TRUSTED_PROXY_HEADERS: 'X-Forwarded-For', AUTH_SESSION_HOURS: '2', ...extra,
  })
  let prod = await boot({ env: prodEnv() })
  temps.push(prod.dataDir)
  try {
    // SUPERUSER_MFA=off: the password is the whole superuser factor. The
    // allowlist is what protects it.
    assert.ok(prod.su, 'a superuser password alone signs in when SUPERUSER_MFA=off')
    const settings = await prod.ok(prod.api('GET', '/api/settings', undefined, prod.su))
    assert.deepEqual(settings.superuserIPs, ['127.0.0.1/32', '::1'])
    assert.deepEqual(settings.trustedProxy.headers, ['X-Forwarded-For'])
    assert.equal(settings.rateLimits.enabled, true)
    const users = await prod.ok(prod.api('GET', '/api/collections/users', undefined, prod.su))
    assert.equal(users.authToken.duration, 7200)
    assert.equal(users.mfa.enabled, true)
    assert.equal(users.mfa.rule, '', 'AUTH_MFA=all: everyone')
    const supers = await prod.ok(prod.api('GET', '/api/collections/_superusers', undefined, prod.su))
    assert.equal(supers.mfa.enabled, false, 'SUPERUSER_MFA=off: no second factor')
    assert.equal(supers.otp.enabled, false)
    await sleep(3100)

    // AUTH_MFA=all: an ordinary account needs the second factor too.
    const admin = await login(prod, mail, ADMIN.email, ADMIN.password)
    await sleep(3100)
    await invite(prod, mail, admin, 'plain@example.com', 'member')
    const pw = await prod.api('POST', '/api/collections/users/auth-with-password', { identity: 'plain@example.com', password: 'user-password-1' })
    assert.equal(pw.status, 401)
    assert.ok(pw.json.mfaId, 'member is challenged under AUTH_MFA=all')

    // Rate limits are enforced, not just configured: 3 per minute on mail endpoints.
    const statuses = []
    for (let i = 0; i < 4; i++) {
      statuses.push((await prod.api('POST', '/api/collections/users/request-password-reset', { email: 'plain@example.com' })).status)
    }
    assert.deepEqual(statuses, [204, 204, 204, 429])

    // Off the allowlist, even a valid superuser token is refused.
    prod.stop()
    prod = await boot({ dataDir: prod.dataDir, env: prodEnv({ SUPERUSER_IPS: '10.0.0.0/8' }) })
    const blocked = await prod.api('GET', '/api/settings', undefined, prod.su)
    assert.ok(blocked.status === 401 || blocked.status === 403, `superuser from a non-allowed IP: ${blocked.status}`)
  } finally {
    prod.stop()
  }
})

test('production: SUPERUSER_MFA=on still asks for an emailed code', { skip: SKIP }, async () => {
  const prod = await boot({ env: env({
    APP_ENV: 'production', PB_PUBLIC_URL: 'https://app.example.com', AUTH_MFA: 'all', RATE_LIMITS: 'on',
    SUPERUSER_MFA: 'on', SUPERUSER_IPS: '127.0.0.1/32,::1', AUTH_SESSION_HOURS: '2',
  }) })
  temps.push(prod.dataDir)
  try {
    assert.equal(prod.su, null, 'password alone is not enough with SUPERUSER_MFA=on')
    const su = await login(prod, mail, 'su@example.com', 'su-password-123', '_superusers')
    const supers = await prod.ok(prod.api('GET', '/api/collections/_superusers', undefined, su))
    assert.equal(supers.mfa.enabled, true)
    assert.equal(supers.otp.enabled, true)
  } finally {
    prod.stop()
  }
})

test('SMTP: env wins over /_/, and an untouched UI config survives a restart', { skip: SKIP }, async () => {
  // Its own instance: this test restarts three times and must not depend on
  // whatever state the shared `pb` is in.
  const clean = env({ SMTP_HOST: '', SMTP_PORT: '', SMTP_USERNAME: '', SMTP_PASSWORD: '', SMTP_TLS: '',
    SMTP_SENDER_ADDRESS: '', SMTP_SENDER_NAME: '' })
  const dataDir = mkdtempSync(join(tmpdir(), 'pbb-smtp-e2e-'))
  temps.push(dataDir)

  // 1. Env seeds the settings when the dashboard has none.
  let inst = await boot({ dataDir, env: env() })
  try {
    assert.equal((await inst.ok(inst.api('GET', '/api/settings', undefined, inst.su))).smtp.host, '127.0.0.1')
  } finally {
    inst.stop()
  }

  // 2. A dashboard edit wins when the env says nothing about SMTP.
  inst = await boot({ dataDir, env: clean })
  try {
    const current = await inst.ok(inst.api('GET', '/api/settings', undefined, inst.su))
    await inst.ok(inst.api('PATCH', '/api/settings', {
      smtp: { ...current.smtp, enabled: true, host: 'smtp.ui.example', port: 2525, username: 'ui', password: 'ui-pass', tls: true },
      meta: { ...current.meta, senderAddress: 'ui@example.com', senderName: 'UI Sender' },
    }, inst.su))
    assert.equal((await inst.ok(inst.api('GET', '/api/settings', undefined, inst.su))).smtp.host, 'smtp.ui.example')
  } finally {
    inst.stop()
  }

  // 3. Restart with the same clean env: the UI values are untouched, not reverted.
  inst = await boot({ dataDir, env: clean })
  try {
    const s = await inst.ok(inst.api('GET', '/api/settings', undefined, inst.su))
    assert.equal(s.smtp.host, 'smtp.ui.example')
    assert.equal(s.smtp.port, 2525)
    assert.equal(s.meta.senderAddress, 'ui@example.com')
    assert.equal(s.meta.senderName, 'UI Sender')
  } finally {
    inst.stop()
  }

  // 4. Env (when set) wins over the stored config on the next boot.
  inst = await boot({ dataDir, env: env() })
  try {
    const s = await inst.ok(inst.api('GET', '/api/settings', undefined, inst.su))
    assert.equal(s.smtp.host, '127.0.0.1')
    assert.equal(s.smtp.port, mail.smtp)
    assert.equal(s.meta.senderAddress, 'noreply@example.com')
  } finally {
    inst.stop()
  }
})
