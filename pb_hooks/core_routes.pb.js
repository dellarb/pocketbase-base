/// <reference path="../pb_data/types.d.ts" />
// CORE FILE (pocketbase-base). Do not edit in an app.
//
//   GET /api/app/config   public: app name, enabled sign-in methods, role ladder
//   GET /api/{path...}    JSON 404 for unknown API paths (instead of the SPA
//                         fallback's index.html); real routes are more specific

routerAdd("GET", "/api/app/config", (e) => {
  const config = require(`${__hooks}/core_config.js`)
  return e.json(200, config.publicView(config.read()))
})

routerAdd("GET", "/api/{path...}", () => {
  throw new NotFoundError("API route not found.")
})
