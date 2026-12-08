/// <reference path="../pb_data/types.d.ts" />
// APP MIGRATION. The starter ladder went from member < staff < admin to
// user < admin. Existing accounts holding a retired role become "user" so the
// boot-time ladder check does not refuse to start. No-op on a fresh database.
migrate((app) => {
  app.db().newQuery("UPDATE users SET role = 'user' WHERE role IN ('member', 'staff')").execute()
}, () => {})
