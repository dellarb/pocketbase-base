# AGENTS.md — pocketbase-base

Rules for agents working in this repo (and in apps built on it). They add to
the operator's global AGENTS.md; where they conflict, the stricter rule wins.

## Read first

1. `docs/pocketbase-base.md`: architecture, ownership, auth model, gotchas.
2. `docs/implementation.md`: what is done, what is next, handoffs.

## Ownership (MANDATORY)

- **In the base repo** you may change core files; keep the manual in step.
- **In an app built on the base, never edit core files** (`pb_hooks/core_*`,
  core migrations `1700000000–1709999999`, `frontend/src/core/**`,
  `frontend/src/main.tsx`, `docker/entrypoint.sh`, core tests/docs). If the app
  needs a core change, make it in the base and merge a release tag. See the
  ownership table in the manual.
- App migrations start at `1710000000`. Never edit a migration that has been
  applied anywhere; add a new one.

## Security (MANDATORY)

- Authorization lives in API rules and hook guards; the frontend only hides UI.
- Never let REST write `role`, `suspended`, `suspended_reason`, `deleted_at`;
  never set `users.createRule`, `deleteRule` or `manageRule` to non-null.
- Anything that suspends or deletes an account must go through a save so
  `core_auth.pb.js` rotates its tokenKey. Test with a token issued *before* the change.
- Admin-side state changes: one `runInTransaction`, with the `audit_log` row inside it.
- Never commit `data/`, `pb_data/`, `*.env` (only `.env.example`), `node_modules/`, `frontend/dist/`.

## Working flow

1. Edit; for hooks/migrations run `node --test tests/*.test.mjs` (Docker).
2. Frontend: `cd frontend && npm run typecheck && npm run build`.
3. Rebuild the image (`docker build -t pocketbase-base:latest .` / `rz --here`) before the image test or `../dev-app`.
4. Commit on `main`. Base releases: update `CHANGELOG.md`, tag `vX.Y.Z`.
5. Update `docs/implementation.md` (status/handoff) and, if a decision changed,
   `docs/pocketbase-base.md` in the same commit.

## JSVM reminders

`require` helpers inside each callback; top-level `*.pb.js` functions are not
visible there. `onBootstrap` precedes serve's migrations. The JS SDK's
`options.body` replaces the request body. Details in the manual §12.
