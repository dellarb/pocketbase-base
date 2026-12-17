/// <reference path="../pb_data/types.d.ts" />
routerAdd("GET", "/api/app/admin/oidc", e => {
  const actor = require(__hooks + "/core_roles.js").requireRole(e, "admin")
  if (!actor) return
  try { return e.json(200, require(__hooks + "/core_oidc_runtime.js").adminView(e.app)) }
  catch (_) { return e.json(400, { error: "OIDC configuration could not be read" }) }
})
routerAdd("POST", "/api/app/admin/oidc", e => {
  const actor = require(__hooks + "/core_roles.js").requireRole(e, "admin")
  if (!actor) return
  try { return e.json(200, require(__hooks + "/core_oidc_runtime.js").saveSettings(e.app, actor, require(__hooks + "/core_lib.js").bodyOf(e))) }
  catch (err) { return e.json(400, { error: err && err.oidcSafe ? String(err.message) : "OIDC configuration could not be saved" }) }
})
routerAdd("GET", "/api/app/oidc/me", e => {
  const roles = require(__hooks + "/core_roles.js")
  if (!e.auth || e.auth.collection().name !== "users" || !roles.atLeast(e.auth, roles.values()[0])) return e.json(401, { error: "not signed in" })
  return e.json(200, require(__hooks + "/core_oidc_runtime.js").myIdentity(e.app, e.auth))
})
routerAdd("POST", "/api/app/oidc/start", e => {
  const oidc = require(__hooks + "/core_oidc_runtime.js")
  if (!oidc.runtimeEnabled()) return e.json(403, { error: "OIDC is not released" })
  return e.json(200, oidc.start(e))
})
routerAdd("GET", "/api/app/oidc/callback", e => {
  const lib = require(__hooks + "/core_lib.js")
  const oidc = require(__hooks + "/core_oidc_runtime.js")
  const q = e.requestInfo().query
  const state = String(q.state || "")
  const code = String(q.code || "")
  const ok = oidc.runtimeEnabled() && /^[A-Za-z0-9]{48}$/.test(state) && code.length > 0 && code.length <= 8192 && !q.error
  e.response.header().set("Cache-Control", "no-store")
  return e.redirect(303, lib.appLink("#/oidc-callback?state=" + encodeURIComponent(state.slice(0, 48)) +
    (ok ? "&code=" + encodeURIComponent(code) : "&error=failed")))
}, $apis.skipSuccessActivityLog())
;(() => {
  if (!require(__hooks + "/core_oidc_runtime.js").runtimeEnabled()) return
  onRecordAuthWithOAuth2Request(e => require(__hooks + "/core_oidc_runtime.js").authWithOAuth(e), "users")
  onRecordAuthRequest(e => require(__hooks + "/core_oidc_runtime.js").authResponse(e), "users")
})()
