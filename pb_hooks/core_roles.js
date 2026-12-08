// CORE FILE (pocketbase-base). Do not edit in an app; change app_config.js.
//
// The role ladder and the permission helpers built on it. Usable from hooks,
// routes and migrations:
//
//   const roles = require(__hooks + "/core_roles.js")
//   roles.atLeast(e.auth, "staff")            -> boolean (live, unsuspended user)
//   roles.requireRole(e, "staff")             -> user, or null after writing 401/403
//   roles.ruleAtLeast("staff")                -> API rule snippet (string)
//
// A user only counts as holding a role while the account is live: suspended or
// tombstoned accounts hold nothing, whatever their `role` field says.

const config = require(`${__hooks}/app_config.js`)

/** Validated ladder: [{ value, label }], lowest first, "admin" last. */
function ladder() {
  const list = config.roles
  if (!Array.isArray(list) || list.length === 0) throw new Error("app_config.roles must be a non-empty array")
  const seen = {}
  for (const r of list) {
    if (!r || !/^[a-z][a-z0-9_]{0,31}$/.test(String(r.value))) {
      throw new Error("app_config.roles: invalid role value " + JSON.stringify(r && r.value))
    }
    if (seen[r.value]) throw new Error("app_config.roles: duplicate role " + r.value)
    seen[r.value] = true
  }
  if (list[list.length - 1].value !== "admin") throw new Error('app_config.roles: the top role must be "admin"')
  if (!seen[config.defaultRole]) throw new Error("app_config.defaultRole is not in app_config.roles")
  return list.map((r) => ({ value: String(r.value), label: String(r.label || r.value) }))
}

function values() {
  return ladder().map((r) => r.value)
}

/** Rank of a role, or -1 when unknown. */
function rank(role) {
  return values().indexOf(String(role || ""))
}

function isKnown(role) {
  return rank(role) !== -1
}

function minRank(minRole) {
  const r = rank(minRole)
  if (r === -1) throw new Error("unknown role " + JSON.stringify(minRole))
  return r
}

/** True when the record is a live account (not suspended, not tombstoned). */
function isLive(user) {
  return !!user && !user.getBool("suspended") && !user.getString("deleted_at")
}

/** True when `user` is live and holds `minRole` or higher. */
function atLeast(user, minRole) {
  return isLive(user) && rank(user.getString("role")) >= minRank(minRole)
}

function isAdmin(user) {
  return atLeast(user, "admin")
}

/**
 * Route guard. Returns the caller, or writes 401/403 and returns null:
 *   const actor = roles.requireRole(e, "admin"); if (!actor) return
 */
function requireRole(e, minRole) {
  const user = e.auth
  if (!user || user.collection().name !== "users") {
    e.json(401, { error: "not signed in" })
    return null
  }
  if (!atLeast(user, minRole)) {
    e.json(403, { error: minRole + " access required" })
    return null
  }
  return user
}

/** Roles at or above `minRole`, lowest first. */
function rolesAtLeast(minRole) {
  return values().slice(minRank(minRole))
}

/**
 * API rule snippet: the caller is a live account holding `minRole` or higher.
 * A snapshot of the ladder at the time it is called (see app_config.js).
 */
function ruleAtLeast(minRole) {
  const any = rolesAtLeast(minRole).map((r) => `@request.auth.role = "${r}"`).join(" || ")
  return `(${RULE_LIVE} && (${any}))`
}

/** Filter on a users record (not the caller), e.g. for the MFA rule. */
function recordFilterAtLeast(minRole) {
  return "(" + rolesAtLeast(minRole).map((r) => `role = "${r}"`).join(" || ") + ")"
}

/** API rule snippet: the caller is a signed-in, live `users` account. */
const RULE_LIVE =
  '(@request.auth.collectionName = "users" && @request.auth.suspended = false && @request.auth.deleted_at = "")'

module.exports = {
  ladder,
  values,
  rank,
  isKnown,
  isLive,
  atLeast,
  isAdmin,
  requireRole,
  rolesAtLeast,
  ruleAtLeast,
  recordFilterAtLeast,
  RULE_LIVE,
  defaultRole: () => config.defaultRole,
  appName: () => config.appName,
}
