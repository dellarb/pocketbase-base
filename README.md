> [!WARNING]
> **In development** — this base is not yet release-ready, and its APIs, schema and file layout may change without notice.

# pocketbase-base

<!-- SHARED FILE: apps replace the intro with their own, and keep the base sections. -->

A lean, maintained foundation for PocketBase apps: **invite-only users,
password + magic-link sign-in, optional OIDC single sign-on, optional email-code
MFA, sliding sessions, a role
ladder, an admin accounts page and an audit trail**, in one container
(PocketBase + React/Vite/TypeScript; version in `pocketbase.version`). It also
runs on a bare stock PocketBase binary. Apps are built on it and merge its
tagged releases (release in `pb_hooks/core_version.js`).

- Rules for people and agents working here or in an app: [AGENTS.md](AGENTS.md)

- How it works and the rules that keep apps mergeable: [docs/pocketbase-base.md](docs/pocketbase-base.md)
- Deploy, proxy, backup and restore: [docs/production.md](docs/production.md)
- Run on a stock PocketBase, no Docker: [docs/pocketbase-base.md §14](docs/pocketbase-base.md#14-run-it-anywhere-on-a-stock-pocketbase)

## Quick start (dev)

```bash
# layout: <project>/repo (this git repo) and <project>/dev-app (local instance)
cd repo
docker build -t pocketbase-base:latest .
cp -r dev-app.example ../dev-app && mkdir -p ../dev-app/data
cp data.env.example ../dev-app/data/app.env      # then edit, at least:
#   APP_ENV=development   PB_PUBLIC_URL=http://localhost:8095   PB_ENCRYPTION_KEY=$(openssl rand -hex 16)
#   BOOTSTRAP_ADMIN_EMAIL=you@example.com BOOTSTRAP_ADMIN_PASSWORD=<10+ chars>
scripts/dev.sh                                    # PocketBase (image) + Vite on :5173
```

Then set mail up in the dashboard (`/_/` > Settings > Mail settings) — that is
where SMTP normally lives, stored in the database and encrypted with
`PB_ENCRYPTION_KEY`. The `SMTP_*` variables are a fallback that overrides the
dashboard when set (leave `SMTP_HOST` empty).

| What | URL |
|---|---|
| Vite dev server (HMR; proxies `/api`, `/_`) | http://localhost:5173/ |
| PocketBase serving the built app | http://localhost:8095/ |
| PocketBase dashboard (superuser) | http://localhost:8095/_/ |

Ports and the image tag are literal in `../dev-app/docker-compose.yml`; Compose
cannot interpolate `${...}` from `data/app.env` (an `env_file` only feeds the
container), so host wiring lives in the compose file. `data/app.env` configures
PocketBase only. There is no `.env`.

Invites, magic links, MFA codes and password resets are **emailed for real** —
configure a working relay in `/_/` (or via `SMTP_*`) and use an address you can
read for `BOOTSTRAP_ADMIN_EMAIL`. `PB_PUBLIC_URL` must be an origin the recipient
can open.

## Commands

| Task | Command |
|---|---|
| All tests (core e2e, upgrade, downstream, frontend guards, image smoke, app tests) | `node --test tests/*.test.mjs` (needs Docker; build the image first for the image test) |
| Check downstream core drift (after fetching the trusted base tag) | `node scripts/check-core.mjs [base-ref]` |
| Type-check / build frontend | `cd frontend && npm run typecheck && npm run build` |
| Portable release (hooks, migrations, built frontend) | `scripts/package.sh` |
| Stock-binary test, no Docker | `PB_BIN=$(scripts/fetch-pocketbase.sh) node --test tests/portable.e2e.test.mjs` |
| Build image | `docker build -t pocketbase-base:latest .` |
| Publish | `docker tag pocketbase-base:latest <registry>/<name> && docker push <registry>/<name>` |
| Dev stack | `scripts/dev.sh` · `scripts/dev.sh pb` · `scripts/dev.sh stop` · `scripts/dev.sh logs` |

## Starting a new app

See [docs/pocketbase-base.md §9](docs/pocketbase-base.md#9-creating-a-new-app). In short:
clone a release tag, keep this repo as the `base` remote, edit only app-owned
files (`pb_hooks/app_config.js`, `pb_hooks/app_*`, migrations from `1710000000`,
`frontend/src/app.config.ts`, `frontend/src/app/`, `frontend/public/brand/`,
`tests/app.*`), and adopt later releases with `git fetch base --tags && git merge vX.Y.Z`
([§10](docs/pocketbase-base.md#10-the-upstream-contract)).

## API (core)

| Route | Access |
|---|---|
| `GET /api/app/config` | public: app name, sign-in methods, role ladder, session hours, idle minutes, base path |
| `GET /api/app/admin/accounts[?deleted=1]` | admin |
| `POST /api/app/admin/{invite,resend-invite,set-role,suspend,restore,delete,purge}` | admin |
| `/api/collections/*` | PocketBase REST, governed by API rules |

## Licence

MIT: see [LICENSE](LICENSE). Provided as-is.
