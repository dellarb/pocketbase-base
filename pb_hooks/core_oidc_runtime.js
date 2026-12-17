// CORE FILE. Runtime adapter for the opt-in OIDC design.
// Explicit disposable development UAT only. Production remains closed until
// the pinned runtime and native credential/transport handling are verified.
const runtimeEnabled = () => env("APP_ENV") === "development" && env("OIDC_UAT") === "1"
const policy = require(__hooks + "/core_oidc_policy.js")
const lib = require(__hooks + "/core_lib.js")
const KEY = "oidc_config_v1"
const NS = "oidc_namespace_v1"
const env = name => String($os.getenv(name) || "")
function environment() {
  const result = {}
  // $os.getenv does not distinguish missing from explicitly empty. An explicit
  // managed list is the portable way to express an environment-owned empty value.
  const emptyManaged = env("OIDC_ENV_MANAGED").split(",").map(x => x.trim()).filter(Boolean)
  for (const [name] of Object.values(policy.schema)) {
    const value = env(name)
    if (value !== "" || emptyManaged.includes(name)) result[name] = value
  }
  return result
}
function key(app) {
  const name = String(app.encryptionEnv() || "")
  const value = name && env(name)
  if (!value || value.length !== 32) throw new Error("OIDC secret persistence requires the configured 32-character encryption key")
  return value
}
function stored(app) {
  const raw = lib.getMeta(app, KEY) || {}
  const values = Object.assign({}, raw.values || {})
  delete values.clientSecret
  // An environment-owned secret supersedes the stored secret without decrypting it.
  if (raw.secret && !Object.prototype.hasOwnProperty.call(environment(), "OIDC_CLIENT_SECRET")) {
    try {
      const plain = $security.decrypt(raw.secret, key(app))
      values.clientSecret = decodeURIComponent(typeof plain === "string" ? plain : String.fromCharCode.apply(null, Array.from(plain)))
    } catch (_) { throw new Error("Stored OIDC credential cannot be decrypted") }
  }
  return { raw, values }
}
function read(app) {
  return policy.resolve(stored(app).values, environment())
}
function callback() { return lib.publicBase() + "/api/app/oidc/callback" }
function allowHttp() { return env("APP_ENV") === "development" }
function namespace(c) { return $security.sha256(JSON.stringify([c.issuer, c.clientId])) }
function configDigest(c) { return $security.sha256(JSON.stringify(c)) }
function log(app, level, event, fields) { require(__hooks + "/core_log.js").log(app, level, "oidc", event, fields || {}) }
function configured(app) {
  const r = read(app), c = r.values
  if (r.errors.length || !c.enabled || policy.validateConfig(c, allowHttp()).length) throw new Error("OIDC is not configured")
  const applied = lib.getMeta(app, NS)
  if (!applied || applied.namespace !== namespace(c) || applied.configDigest !== configDigest(c)) throw new Error("OIDC configuration has not been applied")
  return { c, applied }
}
function publicView(app) {
  if (!runtimeEnabled()) return null
  try {
    const { c } = configured(app)
    return { enabled: true, displayName: c.displayName, autoRedirect: c.autoRedirect, callbackURL: callback() }
  } catch (_) { return null }
}
function adminView(app) {
  const r = read(app)
  return Object.assign(policy.publicView(r), {
    callbackURL: callback(), releaseReady: runtimeEnabled(),
    active: !!publicView(app),
    validationErrors: r.values.enabled ? policy.validateConfig(r.values, allowHttp()) : [],
  })
}
function settingsError(message) {
  const error = new Error(message)
  error.oidcSafe = true
  return error
}
function saveSettings(app, actor, changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw settingsError("Invalid settings")
  app.runInTransaction(tx => {
    const old = stored(tx), r = policy.resolve(old.values, environment())
    let next
    try { next = policy.patch(old.values, changes, r.managed) } catch (err) { throw settingsError(err.message) }
    const effective = policy.resolve(next, environment())
    const errors = effective.errors.concat(effective.values.enabled ? policy.validateConfig(effective.values, allowHttp()) : [])
    if (errors.length) throw settingsError(errors.join("; "))
    // Never persist env overrides. Do not rewrite encrypted credentials unless
    // explicitly changed; an omitted field means retain the previous value.
    let secret = old.raw.secret || ""
    if (Object.prototype.hasOwnProperty.call(changes, "clientSecret")) {
      secret = next.clientSecret ? $security.encrypt(encodeURIComponent(next.clientSecret), key(tx)) : ""
    }
    delete next.clientSecret
    const applied = lib.getMeta(tx, NS)
    if (applied && applied.namespace !== namespace(effective.values)) {
      throw settingsError("Changing an applied issuer/client ID is not supported in V1")
    }
    lib.setMeta(tx, KEY, { values: next, secret })
    lib.audit(tx, actor, { id: "oidc_configuration" }, "oidc_config_update", Object.keys(changes).sort().join(","))
  })
  return adminView(app)
}
// The candidate fetch is intentionally NOT reachable before runtimeEnabled().
// Deployment operators must explicitly approve trusted endpoint origins.
// Runtime proof of redirect/DNS/size controls is still required before release.
function trustedOrigin(url) {
  const match = String(url).match(/^https?:\/\/[^/?#]+/)
  if (!match) throw new Error("Invalid endpoint")
  const allowed = env("OIDC_TRUSTED_ORIGINS").split(",").map(x => x.trim()).filter(Boolean)
  if (!allowed.includes(match[0])) throw new Error("OIDC endpoint origin not approved by operator")
}
function discover(c) {
  trustedOrigin(c.issuer)
  const url = c.issuer.replace(/\/$/, "") + "/.well-known/openid-configuration"
  let response
  try { response = $http.send({ url, method: "GET", timeout: 10, headers: { Accept: "application/json" } }) }
  catch (_) { throw new Error("OIDC discovery unavailable") }
  if (response.statusCode !== 200 || !response.body || response.body.length > 262144) throw new Error("OIDC discovery response rejected")
  const out = policy.metadata(c, response.json, allowHttp())
  for (const value of Object.values(out)) if (value) trustedOrigin(value)
  return out
}
function applyAtBoot(app) {
  if (!runtimeEnabled()) {
    if (lib.getMeta(app, NS)) {
      const users = app.findCollectionByNameOrId("users")
      users.unmarshalJSON(users.marshalJSON())
      users.oauth2.enabled = false
      users.oauth2.providers = []
      app.save(users)
    }
    return
  }
  const r = read(app), c = r.values
  if (r.errors.length) throw new Error("Invalid OIDC environment settings")
  const users = app.findCollectionByNameOrId("users")
  users.unmarshalJSON(users.marshalJSON())
  if (!c.enabled) {
    if (lib.getMeta(app, NS)) { users.oauth2.enabled = false; users.oauth2.providers = []; app.save(users) }
    return
  }
  const errors = policy.validateConfig(c, allowHttp())
  if (errors.length) throw new Error(errors.join("; "))
  const existing = lib.getMeta(app, NS)
  if (existing && existing.namespace !== namespace(c)) throw new Error("Changing an applied issuer/client ID is not supported in V1")
  if (!existing && (users.oauth2.enabled || app.findAllExternalAuthsByCollection(users).some(link => link.provider() === "oidc"))) {
    throw new Error("OIDC V1 requires an unused native OAuth configuration; do not adopt existing links without issuer proof")
  }
  const m = discover(c)
  // Native generic provider must use verified ID-token claims. Do not configure
  // a UserInfo URL here: native provider may otherwise skip ID-token validation.
  users.oauth2.enabled = true
  users.oauth2.providers = [{
    name: "oidc", displayName: c.displayName, clientId: c.clientId,
    clientSecret: c.clientSecret, authURL: m.authURL, tokenURL: m.tokenURL,
    userInfoURL: "", pkce: true, extra: { jwksURL: m.jwksURL, issuers: [c.issuer] },
  }]
  users.oauth2.mappedFields = { id: "", name: "", username: "", avatarURL: "" }
  // Persist native provider and its namespace atomically. A crash must not
  // leave an enabled provider without the guard marker used on subsequent boot.
  app.runInTransaction(tx => {
    tx.save(users)
    lib.setMeta(tx, NS, { namespace: namespace(c), configDigest: configDigest(c), metadata: m })
  })
}
const txPrefix = "oidc_tx_"
// RequestInfo is exposed on both router and native record-auth events.
// PocketBase normalizes header names to snake_case.
function requestHeader(e, name) {
  const info = e.requestInfo()
  return String((info.headers || {})[name] || "")
}
function headerToken(e) {
  return requestHeader(e, "authorization").replace(/^Bearer\s+/i, "")
}
function pkce(verifier) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new Error("Invalid verifier")
  const hex = $security.sha256(verifier)
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
  let out = "", bits = 0, value = 0
  for (let i = 0; i < hex.length; i += 2) {
    value = (value << 8) | parseInt(hex.slice(i, i + 2), 16); bits += 8
    while (bits >= 6) { bits -= 6; out += alphabet[(value >>> bits) & 63] }
  }
  if (bits) out += alphabet[(value << (6 - bits)) & 63]
  return out
}
function start(e) {
  if (!runtimeEnabled()) throw new ForbiddenError("OIDC is not released")
  const { c, applied } = configured(e.app), body = lib.bodyOf(e)
  const challenge = String(body.challenge || "")
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new BadRequestError("Invalid PKCE challenge")
  let proofUserId = ""
  if (body.link === true) {
    if (!e.auth || e.auth.collection().name !== "users" || e.auth.getBool("suspended") || e.auth.getString("deleted_at"))
      throw new ForbiddenError("Sign in locally before linking")
    if ($security.parseUnverifiedJWT(headerToken(e)).refreshable !== true) throw new ForbiddenError("Local sign-in required")
    proofUserId = e.auth.id
  }
  const state = $security.randomString(48), nonce = $security.randomString(48)
  e.app.runInTransaction(tx => {
    // Bound stale one-time state; cleanup occurs on use, not a cron.
    const stale = tx.findRecordsByFilter("core_meta", "key ~ {:p} && updated < {:cut}", "", 100, 0,
      { p: txPrefix + "%", cut: new Date(Date.now() - 600000).toISOString().replace("T", " ").replace("Z", "") + "Z" })
    for (const row of stale) tx.delete(row)
    lib.setMeta(tx, txPrefix + $security.sha256(state), {
      challenge, nonce, proofUserId, namespace: applied.namespace, expires: Date.now() + 300000,
    })
  })
  const params = { response_type: "code", client_id: c.clientId, redirect_uri: callback(), scope: "openid profile email",
    state, nonce, code_challenge: challenge, code_challenge_method: "S256" }
  const q = Object.keys(params).map(k => encodeURIComponent(k) + "=" + encodeURIComponent(params[k])).join("&")
  const authURL = applied.metadata.authURL
  return { state, authorizationURL: authURL + (authURL.includes("?") ? "&" : "?") + q }
}
function consume(e, applied) {
  const state = requestHeader(e, "x_pbb_oidc_state")
  const body = lib.bodyOf(e)
  if (!/^[A-Za-z0-9]{48}$/.test(state) || body.redirectURL !== callback() || body.provider !== "oidc")
    throw new ForbiddenError("Invalid OIDC transaction")
  let data
  e.app.runInTransaction(tx => {
    const k = txPrefix + $security.sha256(state)
    let row
    try { row = tx.findFirstRecordByFilter("core_meta", "key = {:k}", { k }) } catch (_) { throw new ForbiddenError("OIDC transaction expired") }
    data = JSON.parse(row.getString("value"))
    if (data.expires <= Date.now() || data.namespace !== applied.namespace || data.challenge !== pkce(String(body.codeVerifier || "")))
      throw new ForbiddenError("Invalid OIDC transaction")
    tx.delete(row)
  })
  return data
}
// Native PocketBase supplies a cryptographically verified OIDC identity and
// selects the local record (existing link, authenticated account, or email).
// PBB authorizes that selection before allowing the native finalizer to run.
// Native unique indexes enforce both subject and per-user/provider uniqueness.
function authWithOAuth(e) {
  if (!runtimeEnabled()) return e.next()
  if (e.providerName !== "oidc" || !lib.getMeta(e.app, NS)) return e.next()
  const { c, applied } = configured(e.app)
  const transaction = consume(e, applied)
  const external = e.oAuth2User || e.oauth2User
  if (!external || !external.rawUser) throw new ForbiddenError("OIDC verified identity unavailable")
  const claims = JSON.parse(JSON.stringify(external.rawUser))
  const identity = policy.validateClaims(claims, c, transaction.nonce, Math.floor(Date.now() / 1000))
  if (identity.subject !== external.id || !e.record || e.isNewRecord)
    throw new ForbiddenError("An existing local account is required")
  const user = e.record
  const links = e.app.findAllExternalAuthsByRecord(user).filter(link => link.provider() === "oidc")
  const match = links.find(link => link.providerId() === identity.subject)
  if (transaction.proofUserId && (!e.auth || e.auth.id !== transaction.proofUserId ||
      $security.parseUnverifiedJWT(headerToken(e)).refreshable !== true))
    throw new ForbiddenError("Local linking proof is missing")
  const decision = policy.accountDecision({
    identity, local: { id: user.id, email: user.getString("email"), suspended: user.getBool("suspended"), deleted_at: user.getString("deleted_at") },
    existingLink: match ? { issuer: c.issuer, subject: identity.subject, userId: user.id } : null,
    conflictingLink: links.some(link => link.providerId() !== identity.subject),
    proofUserId: transaction.proofUserId, autoLink: c.autoLink, claims,
  })
  if (decision !== "existing" && decision !== "manual" && decision !== "automatic")
    throw new ForbiddenError("Local account access or linking proof required")
  // Never let an unverified native email claim cause password/verification
  // changes in the native finalizer. Invitations remain authoritative.
  if (!user.getBool("verified") && !(claims.email_verified === true &&
      String(claims.email || "").trim().toLowerCase() === user.getString("email").trim().toLowerCase()))
    throw new ForbiddenError("Verify the local account first")
  // Create data is ignored by the native existing-account path; new records
  // have already been denied. Do not assign a JS object to its Go map field.
  e.next()
  // The native MFA flow can commit a link before completing the second factor.
  // Do not log credentials or a claim payload. Log successful auth separately.
  if (!match) {
    try { lib.audit(e.app, user, { id: user.id }, "oidc_link", decision) }
    catch (_) { log(e.app, "error", "audit_write_failed", { user_id: user.id }) }
  }
}
function authResponse(e) {
  if (!runtimeEnabled()) return e.next()
  const body = lib.bodyOf(e)
  let oidc = e.authMethod === "oauth2" && body.provider === "oidc"
  // Leave an independently configured non-PBB OAuth setup alone.
  if (!lib.getMeta(e.app, NS)) return e.next()
  const mfaId = String(body.mfaId || "")
  if (!oidc && mfaId && (e.authMethod === "password" || e.authMethod === "otp")) {
    try {
      const mfa = e.app.findMFAById(mfaId)
      oidc = mfa.method() === "oauth2" && mfa.recordRef() === e.record.id && mfa.collectionRef() === e.record.collection().id
    } catch (_) { /* normal native MFA rejection */ }
  }
  if (oidc) {
    const { c } = configured(e.app)
    e.token = e.record.newStaticAuthToken(c.sessionMaxMinutes * 60000000000)
    e.meta = { pbbOidc: true }
    if (e.authMethod === "oauth2" && c.trustProviderMfa) e.authMethod = ""
    e.next()
    // A native MFA challenge throws before reaching this point. Avoid making
    // a successful authentication depend on a post-response audit write.
    try { lib.audit(e.app, e.record, { id: e.record.id }, "oidc_login", "success") }
    catch (_) { log(e.app, "error", "audit_write_failed", { user_id: e.record.id }) }
    return
  }
  return e.next()
}
function myIdentity(app, user) {
  if (!runtimeEnabled()) return { available: false, linked: false }
  return { available: !!publicView(app), linked: app.findAllExternalAuthsByRecord(user).some(link => link.provider() === "oidc") }
}
module.exports = { runtimeEnabled, read, adminView, saveSettings, publicView, applyAtBoot, start, authWithOAuth, authResponse, myIdentity, callback }
