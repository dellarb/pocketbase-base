/// <reference path="../pb_data/types.d.ts" />
// CORE FILE (pocketbase-base). Do not edit in an app.
//
// Cutting off existing sessions.
//
// `users.authRule` stops *new* sign-ins for suspended/deleted accounts, but
// PocketBase does not apply it to auth-refresh, and an issued token stays valid
// until it expires. So:
//   * any save that suspends or tombstones a user (admin hook, superuser in the
//     dashboard, anything) rotates its tokenKey, invalidating every token;
//   * auth-refresh is refused for a suspended or deleted account regardless.

onRecordUpdate((e) => {
  const before = e.record.original()
  const suspending = e.record.getBool("suspended") && !before.getBool("suspended")
  const deleting = !!e.record.getString("deleted_at") && !before.getString("deleted_at")
  if (suspending || deleting) e.record.refreshTokenKey()
  e.next()
}, "users")

onRecordAuthRefreshRequest((e) => {
  if (e.record.getBool("suspended") || e.record.getString("deleted_at")) {
    throw new UnauthorizedError("This account is not active.")
  }
  e.next()
}, "users")
