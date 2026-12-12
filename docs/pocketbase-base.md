# pocketbase-base: architecture and approach

The living manual for the base: what it is, how it is built, and the rules that
keep apps built on it mergeable. **Keep this file current**: when a decision
changes, change it here in the same commit.

## 1. What this is (and is not)

A lean, reusable starter for small PocketBase apps: **sign-in, password
reset, invite-only users, a role ladder, an admin accounts page, and an audit
trail**, in one container. An app is created from it, adds its own branding,
roles, navigation and business features in *app-owned* files, and merges later
base releases from git.

It is **not** a framework. No plugin system, no generic CRUD builder, no extra
runtime dependencies. If a feature needs an abstraction to be "reusable", it
probably belongs in the app, not here.

## 2. Architecture

```
browser ── HTTPS ──> (reverse proxy) ──> one container: PocketBase (pocketbase.version)
                                          ├─ /pb_public      built React app (SPA fallback)
                                          ├─ /pb_hooks       JS hooks: core_* + app_*
                                          ├─ /pb_migrations  core (1700…) + app (1710…+)
                                          └─ /pb_data        ← the ONLY host mount: SQLite, files, app.env
```

- **One image, one mount.** The image holds the unmodified upstream PocketBase
  binary (pinned by version *and* digest in `pocketbase.version`, repeated as
  ARG defaults in the `Dockerfile`; a test keeps them equal), the built
  frontend, hooks and migrations. The host supplies only `./data`. The same
  hooks, migrations and frontend also run on a bare stock binary: §14.
- **Server is the boundary.** API rules and hook guards enforce everything; the
  frontend only hides UI.
- **Frontend**: React 19 + Vite + TypeScript + the PocketBase JS SDK, served by
  PocketBase itself. Same origin in dev (Vite proxies `/api`, `/_`) and prod.
- **Hook routes** (`/api/app/*`) exist only for what API rules cannot express
  safely: account administration, the admin account list, public config.

## 3. Core vs app ownership

The rule that makes upstream merges clean: **apps never edit core files**. An
app changes behaviour only through the app-owned files below. A few files are
*shared*: an app may need to edit them, and must then expect merge conflicts.

| Path | Owner | Notes |
|---|---|---|
| `pb_hooks/core_*.pb.js`, `pb_hooks/core_*.js` | core | boot, auth, accounts, routes, helpers |
| `pb_hooks/app_config.js` | **app** | app name fallback, **role ladder**, default role |
| `pb_hooks/app_*.pb.js`, `pb_hooks/app_*.js` | **app** | the app's hooks and routes |
| `pb_migrations/1700000000–1709999999_*` | core | idempotent, rerun-safe |
| `pb_migrations/1710000000+_*` | **app** | the app's schema (starter example: `1710000000_app_example_notes.js`). The base ships no other app migrations. |
| `frontend/src/core/**`, `frontend/src/main.tsx` | core | shell, auth screens, accounts, settings, UI kit |
| `frontend/src/app.config.ts` | **app** | tagline, logo, home page, nav, routes |
| `frontend/src/app/**` | **app** | pages, components, `app.css` (brand tokens) |
| `frontend/public/brand/**` | **app** | logo, favicon |
| `tests/harness.mjs`, `tests/core.e2e.test.mjs`, `tests/image.e2e.test.mjs`, `tests/portable.e2e.test.mjs`, `tests/fixtures/` | core | core tests mount core files only + a fixture ladder |
| `tests/app.*.test.mjs` | **app** | the app's tests, on its real hooks/migrations (starter: `app.example.test.mjs`) |
| `docker/entrypoint.sh`, `scripts/dev.sh`, `scripts/package.sh`, `scripts/fetch-pocketbase.sh`, `pocketbase.version`, `dev-app.example/` | core | |
| `Dockerfile`, `frontend/package.json`, `package-lock.json`, `frontend/index.html`, `data.env.example`, `scripts/dev.sh`, `README.md` | **shared** | edit if needed; expect conflicts |
| `docs/pocketbase-base.md`, `docs/production.md`, `LICENSE` | core | apps document themselves in README/their own docs |

Acceptance test for the base: a new app gets its own branding, roles,
navigation and business features **without modifying any core file**. The
starter example (notes) is built exactly that way.

## 4. Authentication

All native PocketBase. No custom auth code paths.

| Feature | How |
|---|---|
| Password sign-in | `users` password auth, identity = email |
| Magic link | PocketBase OTP. The email carries a link `#/auth/otp/{OTP_ID}/{OTP}` **and** the 6-digit code (the code helps when mail is read on another device). Unknown emails get a fake `otpId`; nothing leaks. |
| MFA | PocketBase MFA = two different factors (password + email code, either order). `AUTH_MFA=off\|all\|<role>`; `<role>` becomes the MFA rule `role = "admin" \|\| …` (that role and above). |
| Invites | Admin hook creates the account with an unknowable password and mails a password-reset link as the invitation; accepting it verifies the email. The link is also returned to the admin in case mail fails. If password auth is off, the invite links to the sign-in page (magic link). |
| Reset | PocketBase reset flow; templates point at the app (`#/auth/reset/{TOKEN}`), not the `/_/` dashboard. |
| Sign-up | None. `users.createRule = null`. |

**Sessions are cut off, not just sign-ins.** `users.authRule`
(`suspended = false && deleted_at = ""`) only blocks *new* sign-ins: PocketBase
does **not** apply it to auth-refresh, and an issued token stays valid until it
expires. So `core_auth.pb.js` rotates the user's `tokenKey` on any save that
suspends, tombstones **or changes the role of** them (including a superuser
editing in `/_/`), and refuses auth-refresh for suspended/deleted accounts.
The role case matters for MFA: PocketBase decides MFA at sign-in and never on
auth-refresh, so without rotation a member's password-only token would carry a
promotion into a role that requires MFA. PocketBase itself rotates on password
change, so changing your password signs you out everywhere (the UI says so).
Open realtime subscriptions follow the account's current state (PocketBase
refreshes the client's auth record), so a suspended account stops receiving
events at once (tested).

**Session lifetime.** Tokens last `AUTH_SESSION_HOURS` (default 8); each
auth-refresh issues a new one. The browser signs out after `AUTH_IDLE_MINUTES`
(default 30, served in `/api/app/config`) without activity, shared across tabs
(`useIdleSignOut.ts`). The token is in `localStorage` (SDK default), so the
real defence against theft is the Content-Security-Policy that
`core_routes.pb.js` sets on every response outside `/_/`; apps override it with
`contentSecurityPolicy` in `app_config.js`. Browser sign-out only forgets the
token locally; server-side revocation is the token-key rotation above.

**Superusers.** `SUPERUSER_IPS` → PocketBase's native superuser IP allowlist;
`TRUSTED_PROXY_HEADERS` → its trusted-proxy setting (rightmost IP), without
which the allowlist and rate limits only see the proxy. **Superuser MFA is
opt-in** (`SUPERUSER_MFA=off` by default, and it must be stated in production):
`off` = password plus the allowlist, chosen to avoid a mail-dependent lock-out of
`/_/`; `on` = password plus an emailed code. With `off`, blocking `/_/` at the
proxy and a strong password are the only other layers.

**Security fields are server-only.** `role`, `suspended`, `suspended_reason`,
`deleted_at` cannot be set over REST by anyone (`@request.body.X:isset = false`
in `updateRule`); `createRule`, `deleteRule` and `manageRule` are `null`. Only
the admin hooks, which bypass rules, change them, each **in one transaction with
its audit row**.

## 5. Roles

One `role` select on `users`, an **ordered ladder owned by the app** in
`pb_hooks/app_config.js` (lowest first, `admin` last and fixed). Base default:
`user < admin`.

- **Authoritative on the server.** The boot hook syncs the select values to the
  ladder and **refuses to boot** if a user holds a role no longer listed. The
  frontend gets the ladder from `GET /api/app/config` and never defines roles.
- **Server helpers** (`core_roles.js`): `atLeast(user, role)`, `requireRole(e, role)`
  for routes, `ruleAtLeast(role)` for API rules in migrations,
  `recordFilterAtLeast(role)`. Suspended/deleted users hold no role.
- **Client helpers**: `useSession().atLeast(role)`, `roleLabel(role)`;
  `minRole` on nav items and routes in `app.config.ts` (UI only).
- **Rules are snapshots.** `ruleAtLeast("user")` expands to the roles at or
  above user *when the migration runs*. Insert a level later → add a
  migration that re-applies those rules.

## 6. Account lifecycle and audit

Hooks in `core_accounts.pb.js` (admin only): `invite`, `resend-invite`,
`set-role`, `suspend`, `restore`, `delete` (tombstone: keeps the record, scrambles
email and password so the address can be re-invited), `purge` (hard-delete a
tombstone), and `GET /api/app/admin/accounts[?deleted=1]` (needed because
PocketBase hides other users' emails without `manageRule`).

Guards: no self-demotion/suspension/deletion; the last active admin cannot be
removed. `audit_log` is append-only (no API writes; admin read), uses text ids so
purges do not cascade, and `action` is free text so apps can log their own.

## 7. Configuration (env, validated at boot)

Two sources, on purpose: **mail settings are configured in `/_/`** (stored in the
DB, encrypted with `PB_ENCRYPTION_KEY`, and therefore inside the data backup);
the `SMTP_*` env vars are a fallback that **wins when set** — for a fresh
instance, or to recover from a broken dashboard. Everything else is env.

See `data.env.example` for the full annotated list. Boot **refuses to start** on:
missing/unknown `APP_ENV`; bad `PB_PUBLIC_URL`; unknown `AUTH_METHODS`/`AUTH_MFA`;
MFA without both factors; unknown `SUPERUSER_MFA` or `SUPERUSER_MFA=on` with a
single factor or no mail (env or `/_/`); no SMTP (env or `/_/`) unless
`SMTP_REQUIRED=0`, which itself is refused with `otp`; out-of-range
`AUTH_SESSION_HOURS`/`AUTH_IDLE_MINUTES`; malformed
`SUPERUSER_IPS`/`TRUSTED_PROXY_HEADERS`; half-set `BOOTSTRAP_ADMIN_*`
or a short bootstrap password; a bootstrap email that already has an account
(without `BOOTSTRAP_RECOVERY=1`); a `PB_ENCRYPTION_KEY` that is set but not 32
chars; an invalid ladder; users holding unlisted roles.

**`APP_ENV=production`** additionally requires an https `PB_PUBLIC_URL`, a
`PB_ENCRYPTION_KEY`, SMTP, rate limits on, `SUPERUSER_IPS` **and an explicit
`SUPERUSER_MFA`** (no implicit default: `off` is a decision, not a fallthrough);
refuses `DEV_SUPERUSER_SYNC=1` (also in the entrypoint). MFA for app users stays
the operator's choice (`AUTH_MFA`; a warning when off), and `SUPERUSER_MFA=off`
logs a warning naming the compensating controls.

`RATE_LIMITS=on` (default) enables PocketBase's limiter with its defaults plus
3/min on `requestOTP`, `requestPasswordReset`, `requestVerification`.

**First admin**: `BOOTSTRAP_ADMIN_EMAIL`/`PASSWORD` create an admin on first
boot and write a `bootstrap_admin` marker in `core_meta` in the same
transaction. Later boots ignore the variables, even if every admin is later
removed; see §11. If the email already has an account (an existing database
without the marker, e.g. an app adopting the base), boot refuses unless
`BOOTSTRAP_RECOVERY=1`, which promotes that account and replaces its password.

## 8. Boot sequence (`core_boot.pb.js`, on `serve` only)

1. Apply migrations (`serve` would do it after `onBootstrap`; boot needs the schema).
2. Validate env; collect every error; throw → container exits non-zero.
3. Check/sync the role ladder.
4. Settings: app name/URL (= `PB_PUBLIC_URL`), sender and SMTP (env **wins**;
   when the env says nothing, the values saved in `/_/` are left untouched),
   rate limits, superuser IPs, trusted proxy headers.
5. `users`: password/OTP on/off, OTP length 6 / 10 min, MFA rule, token
   lifetime, mail templates. `_superusers`: token lifetime; OTP + MFA only when
   `SUPERUSER_MFA=on` (set to `false` otherwise, so an old database converges).
6. Bootstrap admin, once (refuses an existing account without `BOOTSTRAP_RECOVERY=1`).

Other CLI commands (`superuser upsert`, `migrate`) skip all of it.

## 9. Creating a new app

1. `git clone <base> my-app && cd my-app && git remote rename origin base`
   (then add your own `origin`). Work on `main`.
2. `pb_hooks/app_config.js`: `appName`, the role ladder, `defaultRole`.
3. Frontend: `src/app.config.ts` (tagline, logo, home, nav, routes),
   `src/app/app.css` (brand tokens), `public/brand/` (logo, favicon).
4. Replace the starter example: delete `pb_migrations/1710000000_app_example_notes.js`,
   `src/app/pages/NotesPage.tsx`, its `app.config.ts` entries, the `.note` rules in
   `app.css`, and `tests/app.example.test.mjs`. Core tests are unaffected: they run
   against core files only, with their own fixture ladder (`tests/fixtures/`).
5. Schema: new migrations from `1710000000` up; build rules with
   `roles.ruleAtLeast()`.
6. `docker build -t my-app:latest .`, then run `../dev-app` from
   `dev-app.example/` with `image: my-app:latest`.
7. Tests: `node --test tests/*.test.mjs` runs core, image and app tests; write
   yours as `tests/app.*.test.mjs` with the helpers in `tests/harness.mjs`
   (`startPocketBase`, `startMailpit`, `signIn`, `inviteAndAccept`, `testEnv`).

## 10. Upstream merging and releases

- Pre-release: no tags and no `CHANGELOG.md`. Apps merge `base/main`:
  `git fetch base && git merge base/main`.
- Core migrations are idempotent and rerun-safe (tested), so they apply cleanly
  over app data. Until the first release the base carries no upgrade
  migrations for its own earlier states: existing apps are replayed onto it.
  After release, a base change never renumbers or edits an applied migration;
  changes ship as a new core migration in the core range.
- After a merge: `npm install` (if `package.json` changed), typecheck, run all
  tests, rebuild the image.

## 11. Recovering admin access

If every app admin is suspended, deleted or forgotten: sign in to `/_/` as a
PocketBase superuser (`docker compose exec pocketbase /usr/local/bin/pocketbase
superuser upsert EMAIL PASS --dir=/pb_data --encryptionEnv=PB_ENCRYPTION_KEY`),
open `users`, set `role = admin`, `suspended = false` on a person's record, and
have them reset their password. Superuser edits bypass API rules **and the
audit log**; note what you did.

## 12. PocketBase JSVM gotchas

Written on 0.42, re-verified on 0.43.1 by the full suite (the version in `pocketbase.version` is the one tested; re-verify after every bump).

- Every `routerAdd`/`on*` callback runs as its own program: `require` helpers
  **inside** the callback; top-level functions of a `*.pb.js` are not visible.
- Plain modules (`core_lib.js`, `app_config.js`) are not `*.pb.js`, so PocketBase
  does not execute them on load; only `require` does. Migrations can `require`
  them via `__hooks`.
- `onServe` is not exposed to JS; `onBootstrap` runs *before* serve's migrations.
- Go multi-returns and slices: prefer reassigning arrays to mutating them.
- The SDK's `options.body` **replaces** the request body (shallow merge); send the
  whole body when adding `mfaId`.
- Collection auth options (otp, mfa, templates) need
  `collection.unmarshalJSON(collection.marshalJSON())` before editing.

## 13. Decisions (short log)

| Decision | Why |
|---|---|
| Native auth only (password, OTP, MFA); TOTP deferred | TOTP needs custom crypto in the JSVM and a security boundary of our own; native covers v1 |
| Admin actions as hooks, REST locked | Guards (last admin, self) and audit must not be bypassable |
| Token rotation on suspend/delete | authRule does not cover refresh or live tokens (verified) |
| Bootstrap marker, not "no admins" | A stale env must never recreate an admin later |
| Ladder in a server module, synced at boot | One source of truth; migrations and frontend both read it |
| Git upstream + core/app ownership | Apps receive base fixes by merge, without a package system |
| Only the manual ships in the repo | `docs/pocketbase-base.md` describes the artifact every clone needs; the progress tracker and agent rules are project scratch and live outside git |
| Mail catcher in the test harness only | Magic links, MFA and invites stay testable offline; the dev instance emails through a real relay, so a template can never ship `SMTP_HOST=mailpit` to production |
| Rotate tokens on role change | MFA is decided at sign-in only; a promotion must not ride an old password-only token |
| `APP_ENV=production` flag, fail closed | One switch turns every dev shortcut into a boot error; no separate hardening step to forget |
| Native superuser IP allowlist, not a proxy rule alone | The superuser API is on the same origin as the app; hiding `/_/` does not protect it |
| Superuser MFA off by default, stated explicitly in production | The operator's call (2026-12): an emailed second factor makes `/_/` depend on mail delivery and risks locking the operator out; `SUPERUSER_IPS` + proxy headers + blocking `/_/` upstream are the model. The flag (and `on`) stays so an app can choose otherwise without forking core |
| Mail configured in `/_/`, env wins as fallback | The operator edits mail in the dashboard, not an env file, so it belongs with the data (encrypted, backed up together); env still overrides for bootstrap and recovery, and never seeds a template |
| Idle sign-out + CSP, not a session framework | Token stays in the SDK's store; shorten its life, clear it when idle, and stop script that could read it |
| Bootstrap refuses existing accounts | Adopting the base on a live database must not silently promote someone and reset their password |
| No pre-release upgrade migrations | Existing apps are replayed onto the base, so legacy data fixes do not belong in it |
| MIT licence; no tags or changelog while in development | Public repo; apps merge `base/main` |
| Host wiring literal in `docker-compose.yml` | Compose cannot interpolate `${...}` from an `env_file`; values there (ports, image tag) were silently ignored, so plain `docker compose up` used the defaults |
| One version pin: `pocketbase.version` | The Dockerfile cannot read a file in `FROM`, so it repeats the values and a test keeps them equal. Tests, CI and the fetch script read the file |
| Portable path passes directories by flag, never defaults | A binary's default data/public directories differ between builds (the pinned image's defaults are `/pb_data` and `./pb_public`); explicit flags behave the same everywhere |
| No platform manifest in the repo | The app is a plain PocketBase app; whoever hosts it writes their own descriptor from the release tree |

## 14. Run it anywhere on a stock PocketBase

The app is plain PocketBase: `pb_hooks/`, `pb_migrations/`, a built `pb_public/`
and an empty data directory. Nothing in it needs the Docker image.

**Upstream.** PocketBase is developed at https://ganigeorgiev.com/pocketbase/pocketbase
(the GitHub repository is archived and stops at v0.40.6). Tags there are the
source of truth for versions. The pinned version and the image it is unpacked
from are in `pocketbase.version`; bump there (and the Dockerfile ARGs), rerun
all tests.

**1. Build the release.** `scripts/package.sh [dir]` builds the frontend (set
`VITE_TIMEZONE` for displayed dates) and writes `release/{pb_hooks,pb_migrations,pb_public}`
plus a deterministic `release.tar.gz` and `.sha256`. There is no `pb_data` in it.

**2. Get a binary.** Any stock PocketBase of the pinned version.
`scripts/fetch-pocketbase.sh` unpacks the pinned one into `.cache/` (Docker is
needed once, only for that); running it needs no Docker.

**3. Run it.** Always pass the directories; do not rely on defaults:

```
APP_ENV=development PB_PUBLIC_URL=http://127.0.0.1:8090 SMTP_REQUIRED=0 AUTH_METHODS=password \
BOOTSTRAP_ADMIN_EMAIL=you@example.com BOOTSTRAP_ADMIN_PASSWORD=<10+ chars> \
PB_ENCRYPTION_KEY=<32 chars> \
./pocketbase serve --http=127.0.0.1:8090 --dir=./pb_data --hooksDir=./pb_hooks \
  --migrationsDir=./pb_migrations --publicDir=./pb_public --encryptionEnv=PB_ENCRYPTION_KEY
```

The data directory may be empty or absent; migrations create the schema and the
first boot creates the bootstrap admin (once). That example needs no mail server:
`SMTP_REQUIRED=0` is for development and smoke tests only (refused in production
and with `AUTH_METHODS=otp`).

**Operator steps that the image does for you:**

| In the image | On a bare binary |
|---|---|
| `DEV_SUPERUSER_SYNC` seeds the dashboard superuser | Run once before serve: `./pocketbase superuser upsert EMAIL PASS --dir=./pb_data --encryptionEnv=PB_ENCRYPTION_KEY` (same flags as serve). Not needed for the app itself, only for `/_/` |
| `PUID`/`PGID`, ownership of the data dir | Run the process as the user that owns the data directory |
| Absolute `/pb_hooks`, `/pb_public`, `/pb_migrations` | Whatever paths you pass in the flags above |
| `TZ` | Optional; the server does not read it. Displayed dates use `VITE_TIMEZONE`, fixed at build time |
| `PB_PORT`, healthcheck | `--http=...`; probe `/api/health` |

**First boot in production.** Production refuses to boot without working mail,
so a brand-new data directory needs `SMTP_*` in the environment once (they win
over the stored settings); afterwards configure mail in `/_/` and remove them.
Also required: https `PB_PUBLIC_URL`, `PB_ENCRYPTION_KEY`, `SUPERUSER_IPS`,
explicit `SUPERUSER_MFA` (§7).

**Hosts that need a descriptor file** generate it from the release tree
themselves. The base commits none and names no host.

**Tests.** `node --test tests/*.test.mjs` runs core, image and app tests (Docker:
Mailpit and the image). `PB_BIN=$(scripts/fetch-pocketbase.sh) node --test tests/portable.e2e.test.mjs`
packages the release, then boots the bare binary on an empty directory with no
Docker and no mail server, signs in and exercises the core routes. Setting
`PB_BIN` for the other test files also runs them against that binary instead of
the image.

