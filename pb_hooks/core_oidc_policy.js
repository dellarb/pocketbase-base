// CORE FILE (pocketbase-base). Pure OIDC configuration and identity policy.
// This module does not authenticate anyone, fetch URLs or issue tokens.
// Keep all input handling testable without a PocketBase runtime.
const schema = {
  enabled: ["OIDC_ENABLED", false],
  displayName: ["OIDC_DISPLAY_NAME", "Single Sign-On"],
  issuer: ["OIDC_ISSUER_URL", ""],
  clientId: ["OIDC_CLIENT_ID", ""],
  clientSecret: ["OIDC_CLIENT_SECRET", ""],
  autoRedirect: ["OIDC_AUTO_REDIRECT", false],
  autoLink: ["OIDC_AUTO_LINK", false],
  trustProviderMfa: ["OIDC_TRUST_PROVIDER_MFA", false],
  sessionMaxMinutes: ["OIDC_SESSION_MAX_MINUTES", 60],
}
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
function parse(key, value) {
  const fallback = schema[key][1]
  if (typeof fallback === "boolean") {
    if (value === true || value === "true" || value === "1") return true
    if (value === false || value === "false" || value === "0") return false
    throw new Error(schema[key][0] + " must be true or false")
  }
  if (typeof fallback === "number") {
    if (!/^\d+$/.test(String(value)) || Number(value) < 1 || Number(value) > 1440)
      throw new Error(schema[key][0] + " must be a whole number from 1 to 1440")
    return Number(value)
  }
  if (typeof value !== "string" || value.length > (key === "clientSecret" ? 8192 : 2048))
    throw new Error(schema[key][0] + " is invalid")
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error(schema[key][0] + " contains control characters")
  return key === "clientSecret" ? value : value.trim()
}
function resolve(stored, environment) {
  const values = {}, managed = {}, errors = []
  for (const key of Object.keys(schema)) {
    const [envName, fallback] = schema[key]
    managed[key] = own(environment, envName)
    const value = managed[key] ? environment[envName] : own(stored, key) ? stored[key] : fallback
    try { values[key] = parse(key, value) }
    catch (err) { errors.push(String(err.message)); values[key] = fallback }
  }
  return { values, managed, errors }
}
function patch(stored, changes, managed) {
  const result = Object.assign({}, stored)
  for (const key of Object.keys(changes)) {
    if (!own(schema, key)) throw new Error("Unknown OIDC setting")
    if (managed[key]) throw new Error(schema[key][0] + " is managed by environment")
    result[key] = parse(key, changes[key])
  }
  return result
}
function publicView(resolved) {
  const values = Object.assign({}, resolved.values)
  const hasSecret = !!values.clientSecret
  delete values.clientSecret
  return { values, managed: resolved.managed, errors: resolved.errors, hasSecret }
}
// Syntactic check only. A separate runtime egress and redirect policy is
// required before discovery/JWKS/token HTTP calls may be enabled.
function endpoint(url, allowHttp) {
  if (typeof url !== "string" || !/^https?:\/\/[^/?#]+(?:\/[^?#]*)?(?:\?[^#]*)?$/.test(url)
      || /[\s\\@]/.test(url) || (!allowHttp && !url.startsWith("https://")))
    throw new Error("OIDC endpoint must be an absolute trusted HTTPS URL")
  const origin = url.match(/^https?:\/\/[^/?#]+/)[0]
  if (/%/.test(origin)) throw new Error("Invalid OIDC endpoint authority")
  return origin
}
function validateConfig(c, allowHttp) {
  const errors = []
  if (!c.displayName || c.displayName.length > 100) errors.push("Provider display name is required (max 100 characters)")
  if (!c.issuer || !c.clientId || !c.clientSecret) errors.push("Issuer, client ID and client secret are required")
  for (const key of ["issuer"]) {
    if (!c[key]) continue
    try {
      endpoint(c[key], allowHttp)
      if (key === "issuer" && c[key].includes("?")) throw new Error("Issuer must not include a query")
    } catch (err) { errors.push(key + ": " + err.message) }
  }
  return errors
}
// Validate the discovery document. Transport trust is a separate UAT boundary;
// no manual endpoint overrides or signature-validation bypasses.
function metadata(c, document, allowHttp) {
  if (!document || document.issuer !== c.issuer) throw new Error("Discovery issuer mismatch")
  if (!Array.isArray(document.code_challenge_methods_supported) ||
      !document.code_challenge_methods_supported.includes("S256")) throw new Error("Provider must support PKCE S256")
  if (!Array.isArray(document.response_types_supported) || !document.response_types_supported.includes("code"))
    throw new Error("Provider must support authorization code flow")
  const out = {
    authURL: document.authorization_endpoint,
    tokenURL: document.token_endpoint,
    jwksURL: document.jwks_uri,
  }
  for (const key of ["authURL", "tokenURL", "jwksURL"]) endpoint(out[key], allowHttp)
  return out
}
// Claims MUST already have passed signature/algorithm verification in a trusted
// runtime. This function adds policy validation; it is not a JWT verifier.
function validateClaims(claims, c, nonce, nowSeconds) {
  if (!claims || claims.iss !== c.issuer || typeof claims.sub !== "string" ||
      !claims.sub || claims.sub.length > 255 || typeof nonce !== "string" || !nonce ||
      claims.nonce !== nonce) throw new Error("OIDC identity or transaction mismatch")
  const aud = typeof claims.aud === "string" ? [claims.aud] : claims.aud
  if (!Array.isArray(aud) || !aud.includes(c.clientId) ||
      aud.some(x => typeof x !== "string") ||
      (aud.length > 1 && claims.azp !== c.clientId) ||
      (claims.azp !== undefined && claims.azp !== c.clientId)) throw new Error("OIDC audience mismatch")
  if (!Number.isFinite(claims.exp) || claims.exp <= nowSeconds ||
      !Number.isFinite(claims.iat) || claims.iat > nowSeconds + 60 ||
      claims.iat >= claims.exp ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > nowSeconds + 60)))
    throw new Error("OIDC token timing invalid")
  return { issuer: claims.iss, subject: claims.sub }
}
const email = v => typeof v === "string" ? v.trim().toLowerCase() : ""
// No account creation: current PBB is invite-only and invitations precreate
// the local account. A future PBB registration mechanism must be integrated
// explicitly, never inferred from OAuth createData.
function accountDecision(input) {
  const { identity, local, existingLink, conflictingLink, proofUserId, autoLink, claims } = input
  if (!identity || !identity.issuer || !identity.subject || !local || !local.id ||
      local.suspended || local.deleted_at || conflictingLink) return "deny"
  if (proofUserId && proofUserId !== local.id) return "deny"
  if (existingLink) return existingLink.issuer === identity.issuer &&
    existingLink.subject === identity.subject && existingLink.userId === local.id ? "existing" : "deny"
  if (proofUserId && proofUserId === local.id) return "manual"
  if (autoLink && claims && claims.email_verified === true &&
      email(claims.email) && email(claims.email) === email(local.email)) return "automatic"
  return "proof_required"
}
module.exports = { schema, resolve, patch, publicView, validateConfig, metadata, validateClaims, accountDecision }
