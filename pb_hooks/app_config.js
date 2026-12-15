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
// fine: rules built with roles.ruleAtLeast() are re-synced to the ladder on
// every boot. Removing a role that users hold, or that such a rule names as
// its minimum, stops the boot with an explanation.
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
   * Optional URL prefix for the signed-in shell, e.g. "/admin" when the app
   * serves something else (a public site, an applicant app) at "/". Emailed
   * auth links, invite links, the SPA fallback and the router follow it. To
   * give the shell its own page, add frontend/admin/index.html (a copy of
   * frontend/index.html); otherwise the root page is served there too.
   */
  basePath: "",

  /**
   * Token lifetime in hours (1-720): how long an unused session survives
   * (the open app renews it before expiry, sliding). The AUTH_SESSION_HOURS
   * env var wins over this when set.
   */
  sessionHours: 8,

  /**
   * Sign an open but untouched browser out after this many minutes
   * (0 = never; 0-1440). The AUTH_IDLE_MINUTES env var wins over this.
   */
  idleMinutes: 0,

  /**
   * Emailed code as a second superuser factor: "off" (password + the
   * SUPERUSER_IPS allowlist) or "on" (needs working mail; can lock every
   * superuser out of /_/ if mail breaks). The SUPERUSER_MFA env var wins
   * over this when set. Production requires the choice stated in one of
   * the two places; there is no implicit default there.
   */
  superuserMfa: "off",

  /**
   * Optional: replace the core Content-Security-Policy (core_routes.pb.js) when
   * the app loads anything from another origin. Keep script-src 'self'.
   */
  // contentSecurityPolicy: "default-src 'self'; ...",
}
