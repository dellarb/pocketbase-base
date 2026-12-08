/// <reference path="../pb_data/types.d.ts" />
// CORE FILE (pocketbase-base). Do not edit in an app.
//
//   GET /api/app/config   public: app name, enabled sign-in methods, role ladder,
//                         idle sign-out minutes
//   GET /api/{path...}    JSON 404 for unknown API paths (instead of the SPA
//                         fallback's index.html); real routes are more specific
//
// Every response except the /_/ dashboard (which ships its own needs) gets
// security headers. The Content-Security-Policy is the main defence for the
// session token the SDK keeps in localStorage: no inline or third-party script
// can run to read it. An app that needs more (e.g. images from a CDN) sets
// `contentSecurityPolicy` in app_config.js.

routerAdd("GET", "/api/app/config", (e) => {
  const config = require(`${__hooks}/core_config.js`)
  return e.json(200, config.publicView(config.read()))
})

routerAdd("GET", "/api/{path...}", () => {
  throw new NotFoundError("API route not found.")
})

routerUse((e) => {
  if (!e.request.url.path.startsWith("/_/")) {
    const appConfig = require(`${__hooks}/app_config.js`)
    const h = e.response.header()
    h.set("Content-Security-Policy", appConfig.contentSecurityPolicy ||
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      "font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
    h.set("X-Content-Type-Options", "nosniff")
    h.set("X-Frame-Options", "DENY")
    h.set("Referrer-Policy", "no-referrer")
  }
  return e.next()
})
