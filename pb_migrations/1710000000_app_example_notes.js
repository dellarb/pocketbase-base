/// <reference path="../pb_data/types.d.ts" />
// APP MIGRATION (example). App migrations start at 1710000000, after the core range.
//
// The starter's example business feature: shared notes that any signed-in user
// can read and write. Delete this file, the
// frontend's src/app/pages/NotesPage.tsx and its app.config.ts entries when
// you start a real app.
//
// Rules are built from the ladder with core_roles.ruleAtLeast(), so they are
// snapshots: if the ladder changes, re-apply them in a new migration.
migrate((app) => {
  const roles = require(`${__hooks}/core_roles.js`)
  const USER = roles.ruleAtLeast("user")
  app.save(new Collection({
    type: "base",
    name: "notes",
    fields: [
      { name: "title", type: "text", required: true, max: 200 },
      { name: "body", type: "text", max: 10000 },
      { name: "author", type: "relation", collectionId: "_pb_users_auth_", maxSelect: 1 },
      { name: "created", type: "autodate", onCreate: true },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    listRule: USER,
    viewRule: USER,
    createRule: `${USER} && @request.body.author = @request.auth.id`,
    updateRule: USER,
    deleteRule: USER,
  }))
}, (app) => {
  app.delete(app.findCollectionByNameOrId("notes"))
})
