// CORE TEST. The unreleased feature must never activate via environment or UI.
// Run against the exact pinned runtime: PB_BIN=/path/to/pocketbase node --test tests/core.oidc-staging.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startPocketBase, testEnv, coreOnlyDirs, SKIP_PORTABLE } from './harness.mjs'

test('OIDC staging: admin-only, environment precedence, secret redaction, no activation', { skip: SKIP_PORTABLE, timeout: 60000 }, async (t) => {
  const dirs = coreOnlyDirs()
  let pb
  t.after(() => { pb?.stop(); pb?.cleanup(); dirs.cleanup() })
  pb = await startPocketBase({
    hooksDir: dirs.hooks, migrationsDir: dirs.migrations,
    env: testEnv({ AUTH_MFA: 'off', AUTH_METHODS: 'password', OIDC_DISPLAY_NAME: 'Environment IdP' }),
  })
  const admin = await pb.ok(pb.api('POST', '/api/collections/users/auth-with-password', {
    identity: 'admin@example.com', password: 'admin-password-1',
  }))
  const token = admin.token
  const path = '/api/app/admin/oidc'
  const publicConfig = await pb.ok(pb.api('GET', '/api/app/config'))
  assert.equal(publicConfig.oidc, undefined)
  assert.equal((await pb.api('GET', path)).status, 401)
  const member = await pb.ok(pb.api('POST', '/api/collections/users/records', {
    email: 'member@example.com', password: 'member-password-1', passwordConfirm: 'member-password-1',
    role: publicConfig.roles[0].value, verified: true,
  }, pb.su))
  assert.ok(member.id)
  const memberAuth = await pb.ok(pb.api('POST', '/api/collections/users/auth-with-password', {
    identity: 'member@example.com', password: 'member-password-1',
  }))
  assert.equal((await pb.api('GET', path, undefined, memberAuth.token)).status, 403)
  assert.equal((await pb.api('POST', path, { enabled: true }, memberAuth.token)).status, 403)
  const before = await pb.ok(pb.api('GET', path, undefined, token))
  assert.equal(before.values.enabled, false)
  assert.equal(before.values.displayName, 'Environment IdP')
  assert.equal(before.managed.displayName, true)
  assert.equal(before.releaseReady, false)
  assert.ok((await pb.api('POST', path, { displayName: 'Override' }, token)).status >= 400)
  const secret = 'staging-secret-not-plaintext-987'
  const saved = await pb.ok(pb.api('POST', path, {
    enabled: true, issuer: 'https://id.example/tenant', clientId: 'pbb-test', clientSecret: secret,
  }, token))
  assert.equal(saved.values.enabled, true)
  assert.equal(saved.active, false)
  assert.equal(saved.hasSecret, true)
  assert.ok(!Object.hasOwn(saved.values, 'clientSecret'))
  assert.ok(!JSON.stringify(saved).includes(secret))
  const again = await pb.ok(pb.api('GET', path, undefined, token))
  assert.equal(again.hasSecret, true)
  assert.ok(!JSON.stringify(again).includes(secret))
  const filter = encodeURIComponent('key = "oidc_config_v1"')
  const storage = await pb.ok(pb.api('GET', '/api/collections/core_meta/records?filter=' + filter, undefined, pb.su))
  assert.equal(storage.items.length, 1)
  assert.ok(!JSON.stringify(storage).includes(secret))
  assert.ok(storage.items[0].value.secret)
  assert.equal((await pb.api('POST', '/api/app/oidc/start', { challenge: 'a'.repeat(43) })).status, 403)
  assert.equal((await pb.ok(pb.api('GET', '/api/app/config'))).oidc, undefined)
  assert.ok((await pb.api('POST', '/api/collections/users/auth-with-oauth2', { provider: 'oidc', code: 'fake' })).status >= 400)
  assert.ok((await pb.api('POST', '/api/collections/users/auth-refresh', {}, token)).status < 300)
})
