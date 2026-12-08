# Changelog

Base releases. Apps merge tags, not `main`. Each entry lists what an app must
do after merging (env, migrations, breaking changes).

## v0.1.0 — 2026-12-08

First release.

- Invite-only `users` with roles from an app-owned ladder (`member < staff < admin` by default),
  profile fields, suspension and tombstone deletion; security fields locked over REST.
- Sign-in: password, magic link (PocketBase OTP: link + code), optional email-code MFA
  (`AUTH_MFA=off|all|<role>`); sessions revoked on suspend/delete.
- Admin hooks: invite, resend-invite, set-role, suspend, restore, delete, purge, account list;
  transactional with `audit_log`.
- Boot: env validation (fails closed), SMTP/rate limits/app URL from env, role-ladder sync,
  one-time bootstrap admin (`core_meta` marker).
- Frontend: shell, auth screens, accounts, settings; `app.config.ts`-driven nav/routes; plain branding.
- Starter example (notes) in app-owned files; tests: core e2e, image smoke, app example.

**App actions:** none (first release). Required env: `PB_PUBLIC_URL`, SMTP (or `SMTP_REQUIRED=0`).
