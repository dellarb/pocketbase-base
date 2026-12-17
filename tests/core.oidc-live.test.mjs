// Pinned-runtime OIDC UAT, with a local disposable signed-ID-token provider.
// No external credentials, services, npm dependencies, or runtime modifications.
// The actual PocketBase binary performs code exchange and signature validation.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { coreOnlyDirs, startPocketBase, testEnv, SKIP_PORTABLE } from './harness.mjs'

const clientId = 'pbb-oidc-test'
const secret = 'disposable-mock-secret'
const digest = (v) => createHash('sha256').update(v).digest('base64url')
const part = (v) => Buffer.from(JSON.stringify(v)).toString('base64url')
const claims = (v) => JSON.parse(Buffer.from(v.split('.')[1], 'base64url').toString())

async function mockProvider() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' }
  const codes = new Map()
  const trace = { tokenRequests: 0, validExchanges: 0, jwksRequests: 0 }
  let origin
  const server = createServer(async (req, res) => {
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.url === '/.well-known/openid-configuration') return json(200, {
      issuer: origin, authorization_endpoint: origin + '/authorize',
      token_endpoint: origin + '/token', jwks_uri: origin + '/jwks',
      code_challenge_methods_supported: ['S256'], response_types_supported: ['code'],
      id_token_signing_alg_values_supported: ['RS256'], subject_types_supported: ['public'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    })
    if (req.url === '/jwks') { trace.jwksRequests++; return json(200, { keys: [jwk] }) }
    if (req.url !== '/token' || req.method !== 'POST') return json(404, { error: 'not_found' })
    trace.tokenRequests++
    let body = ''
    for await (const chunk of req) body += chunk
    const params = new URLSearchParams(body)
    const basic = req.headers.authorization === 'Basic ' + Buffer.from(clientId + ':' + secret).toString('base64')
    const posted = params.get('client_id') === clientId && params.get('client_secret') === secret
    if (!basic && !posted) return json(401, { error: 'invalid_client' })
    const code = params.get('code')
    const tx = codes.get(code)
    if (!tx || params.get('grant_type') !== 'authorization_code' ||
        params.get('redirect_uri') !== tx.redirect || digest(params.get('code_verifier') || '') !== tx.challenge)
      return json(400, { error: 'invalid_grant' })
    codes.delete(code)
    trace.validExchanges++
    const now = Math.floor(Date.now() / 1000)
    const payload = { iss: origin, aud: clientId, sub: 'alice', nonce: tx.nonce,
      iat: now, exp: now + 300, email: 'admin@example.com', email_verified: true, ...tx.overrides }
    const signed = part({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' }) + '.' + part(payload)
    let sig = sign('RSA-SHA256', Buffer.from(signed), privateKey)
    if (tx.badSignature) { sig = Buffer.from(sig); sig[0] ^= 1 }
    return json(200, { access_token: 'mock-access-token-must-not-leak', refresh_token: 'mock-refresh-token-must-not-leak',
      token_type: 'Bearer', expires_in: 300, id_token: signed + '.' + sig.toString('base64url') })
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  origin = 'http://127.0.0.1:' + server.address().port
  return { origin, trace, stop: () => server.close(),
    issue(url, overrides = {}, badSignature = false) {
      const q = new URL(url).searchParams
      assert.equal(q.get('client_id'), clientId)
      assert.equal(q.get('response_type'), 'code')
      assert.equal(q.get('code_challenge_method'), 'S256')
      assert.ok(q.get('nonce'))
      assert.ok(q.get('scope').split(' ').includes('openid'))
      const code = randomBytes(24).toString('hex')
      codes.set(code, { redirect: q.get('redirect_uri'), challenge: q.get('code_challenge'),
        nonce: q.get('nonce'), overrides, badSignature })
      return code
    },
  }
}

test('OIDC native UAT: signature, transaction, invited account, fixed token and local session isolation',
  { skip: SKIP_PORTABLE, timeout: 90000 }, async (t) => {
    const idp = await mockProvider()
    const dirs = coreOnlyDirs()
    // In this disposable copy only, observe which native hook stage failed.
    // Keep assertions and behavior unchanged; markers contain no claim values.
    const adapterPath = join(dirs.hooks, 'core_oidc_runtime.js')
    let adapter = readFileSync(adapterPath, 'utf8')
    const mark = (needle, tag) => {
      assert.ok(adapter.includes(needle), 'missing diagnostic anchor: ' + tag)
      adapter = adapter.replace(needle, '  console.log("PBB_OIDC_TEST ' + tag + '")\n' + needle)
    }
    mark('  const transaction = consume(e, applied)', 'consume')
    mark('  const external = e.oAuth2User', 'native_identity')
    mark('  const identity = policy.validateClaims', 'claims')
    mark('  const links = e.app.findAllExternalAuthsByRecord', 'links')
    mark('  const decision = policy.accountDecision', 'policy')
    mark('  // Create data is ignored by the native existing-account path;', 'native_finalize')
    mark('    e.token = e.record.newStaticAuthToken', 'bounded_token')
    mark('    e.meta = { pbbOidc: true }', 'redact_meta')
    writeFileSync(adapterPath, adapter)
    let pb
    t.after(() => { pb?.stop(); pb?.cleanup(); dirs.cleanup(); idp.stop() })
    pb = await startPocketBase({ hooksDir: dirs.hooks, migrationsDir: dirs.migrations,
      env: testEnv({ AUTH_MFA: 'off', AUTH_METHODS: 'password', OIDC_UAT: '1',
        OIDC_ENABLED: 'true', OIDC_ISSUER_URL: idp.origin, OIDC_TRUSTED_ORIGINS: idp.origin,
        OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: secret, OIDC_AUTO_LINK: 'false',
        OIDC_SESSION_MAX_MINUTES: '1' }) })
    const config = await pb.ok(pb.api('GET', '/api/app/config'))
    assert.equal(config.oidc?.enabled, true)
    const callback = pb.base + '/api/app/oidc/callback'
    assert.equal(config.oidc.callbackURL, callback)
    const local = await pb.ok(pb.api('POST', '/api/collections/users/auth-with-password',
      { identity: 'admin@example.com', password: 'admin-password-1' }))
    assert.equal(claims(local.token).refreshable, true)

    async function begin(link = false, overrides = {}, badSignature = false) {
      const verifier = randomBytes(32).toString('base64url')
      const result = await pb.ok(pb.api('POST', '/api/app/oidc/start', { challenge: digest(verifier), link },
        link ? local.token : undefined))
      assert.equal(new URL(result.authorizationURL).searchParams.get('state'), result.state)
      return { verifier, state: result.state, code: idp.issue(result.authorizationURL, overrides, badSignature) }
    }
    async function exchange(tx, { link = false, state = tx.state, codeVerifier = tx.verifier } = {}) {
      const response = await fetch(pb.base + '/api/collections/users/auth-with-oauth2', {
        method: 'POST', headers: { 'content-type': 'application/json', 'X-PBB-OIDC-State': state,
          ...(link ? { authorization: local.token } : {}) },
        body: JSON.stringify({ provider: 'oidc', code: tx.code, codeVerifier, redirectURL: callback }),
      })
      return { status: response.status, json: await response.json() }
    }
    const deny = async (promise) => {
      const response = await promise
      assert.ok(response.status >= 400 && response.status < 500, 'expected auth rejection: ' + JSON.stringify(response))
    }
    await deny(exchange(await begin(), { state: 'x'.repeat(48) }))
    await deny(exchange(await begin(false, { nonce: 'wrong' })))
    await deny(exchange(await begin(false, { aud: 'wrong' })))
    await deny(exchange(await begin(false, {}, true)))
    await deny(exchange(await begin())) // verified email alone cannot link with auto-link off
    await deny(exchange(await begin(false, { sub: 'uninvited', email: 'uninvited@example.com' })))
    const tx = await begin(true)
    const callbackResponse = await fetch(callback + '?state=' + encodeURIComponent(tx.state) + '&code=' + encodeURIComponent(tx.code), { redirect: 'manual' })
    assert.equal(callbackResponse.status, 303)
    assert.match(callbackResponse.headers.get('location'), /#\/oidc-callback\?state=/)
    const beforeTrace = { ...idp.trace }
    const linked = await exchange(tx, { link: true })
    if (linked.status !== 200) {
      // Test-only diagnostics: this instance has synthetic credentials and
      // never connects to an external provider. Do not dump request bodies,
      // headers, authorization codes or provider token payloads.
      // PocketBase's activity log is batched; a query immediately after the
      // failure can legitimately return an empty array.
      await new Promise(resolve => setTimeout(resolve, 3500))
      t.diagnostic('Mock transport counts: ' + JSON.stringify({ before: beforeTrace, after: idp.trace }))
      t.diagnostic('Hook stages: ' + (pb.logs().match(/PBB_OIDC_TEST [a-z_]+/g) || []).join(', '))
      const logResponse = await pb.api('GET', '/api/logs?sort=-created&perPage=100', undefined, pb.su)
      t.diagnostic('Activity log status: ' + logResponse.status)
      const messages = (logResponse.json?.items || []).filter(x =>
        String(x.data?.url || '').includes('auth-with-oauth2') || x.level >= 8)
        .map(x => ({ level: x.level, message: x.message, error: x.data?.error, details: x.data?.details }))
      const redact = v => String(v ?? '').replace(/mock-(access|refresh)-token-must-not-leak/g, '[mock token]')
        .replace(/disposable-mock-secret/g, '[mock secret]')
        .replace(/[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, '[JWT]')
        .replace(/[a-f0-9]{48,}/g, '[opaque value]').slice(0, 2000)
      t.diagnostic(JSON.stringify(messages.map(x => ({ level: x.level, message: redact(x.message),
        error: redact(x.error), details: redact(x.details) }))))
    }
    assert.equal(linked.status, 200, JSON.stringify(linked.json))
    assert.equal(linked.json.record.id, local.record.id)
    assert.equal(linked.json.record.role, local.record.role)
    assert.equal(linked.json.meta?.pbbOidc, true)
    assert.equal(claims(linked.json.token).refreshable, false)
    assert.ok(claims(linked.json.token).exp <= Math.floor(Date.now() / 1000) + 62)
    assert.ok(!JSON.stringify(linked.json).includes('must-not-leak'))
    await deny(exchange(tx, { link: true }))
    const next = await exchange(await begin())
    assert.equal(next.status, 200, JSON.stringify(next.json))
    assert.equal(next.json.record.id, local.record.id)
    const refreshed = await pb.ok(pb.api('POST', '/api/collections/users/auth-refresh', {}, next.json.token))
    assert.equal(claims(refreshed.token).refreshable, false)
    assert.ok(claims(refreshed.token).exp <= claims(next.json.token).exp)
    const localRefresh = await pb.ok(pb.api('POST', '/api/collections/users/auth-refresh', {}, local.token))
    assert.equal(claims(localRefresh.token).refreshable, true)
    await deny(exchange(await begin(true, { sub: 'different-subject' }), { link: true }))
    await pb.ok(pb.api('PATCH', '/api/collections/users/records/' + local.record.id, { suspended: true }, pb.su))
    await deny(exchange(await begin()))
  })
