// APP-OWNED FILE. Each application edits this; core files read it.
//
// The role ladder is the single source of truth for roles, server and client:
//   - core_boot.pb.js syncs the `users.role` select values to it on every boot
//     (and refuses to boot if a user holds a role that is no longer listed);
//   - /api/app/config serves it to the frontend, which only maps roles to UI;
//   - core_roles.js derives `atLeast()` checks and API-rule snippets from it.
//
// Order is lowest to highest. The top entry MUST be "admin": core account
// administration is hard-wired to it. Renaming or inserting lower levels is
// fine; existing API rules that name a role are snapshots, so when you change
// the ladder, add a migration that re-applies any rule built with ruleAtLeast().
//
// This is a plain module (not *.pb.js): PocketBase does not run it, the core
// requires it. Keep it data-only.
module.exports = {
  /** Fallback display name; the APP_NAME env var wins. */
  appName: "PocketBase Base",

  roles: [
    { value: "user", label: "User" },
    { value: "admin", label: "Admin" },
  ],

  /** Role given to an invited account when the admin does not pick one. */
  defaultRole: "user",

  /**
   * Optional: replace the core Content-Security-Policy (core_routes.pb.js) when
   * the app loads anything from another origin. Keep script-src 'self'.
   */
  // contentSecurityPolicy: "default-src 'self'; ...",
}
