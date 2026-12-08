# Production: deploy, proxy, backup and restore

CORE DOC (pocketbase-base). Applies to every app built on the base.

## Host layout

```
<app>/                       on the host, no git checkout needed
├── docker-compose.yml       from dev-app.example/ (edit ports if taken)
└── data/                    the ONLY state: back this up
    ├── data.db (+ -wal/-shm), auxiliary.db
    ├── storage/             uploaded files
    └── app.env              env (secrets) — see the repo's data.env.example
```

## Deploy

1. Build and publish from the repo: `rz --here --push` (or `docker build` + `docker push`).
2. On the host: `docker compose pull && docker compose up -d`.
3. Check: `docker compose logs pocketbase | grep pocketbase-base` shows the
   one-line summary (auth methods, MFA, SMTP, rate limits). A config problem
   stops the container with every error listed.

Migrations apply on start. **Rollback** = redeploy the previous image tag
**and** restore the backup taken before the upgrade (migrations are not run
down automatically).

Production `app.env` minimum: `PB_PUBLIC_URL` (the HTTPS origin),
`PB_ENCRYPTION_KEY`, `SMTP_*` + `SMTP_SENDER_ADDRESS`, `AUTH_METHODS`,
`AUTH_MFA` (recommend `admin`). First boot only: `BOOTSTRAP_ADMIN_*`, then remove them.
Leave `DEV_SUPERUSER_SYNC` unset. Host wiring is literal in `docker-compose.yml`
(published port, image tag): Compose cannot interpolate `${...}` from `env_file`,
so a value placed in `app.env` would be silently ignored. Only `PUID`/`PGID`
still interpolate, from the shell or a `.env` (`${PUID:-1000}` defaults are fine).
Put the proxy in front of the published port, not `app.env`'s `PB_PUBLIC_URL`.

## Reverse proxy

Terminate TLS in front (Caddy, nginx, Traefik) and proxy everything to the
container's port 8090. `PB_PUBLIC_URL` must be the public origin, since every emailed
link is built from it.

- Restrict `/_/` (the superuser dashboard) to an admin network or VPN, or do
  not expose it at all and use an SSH tunnel.
- If the proxy is the only client, set PocketBase's "trusted proxy" headers in
  `/_/` → Settings so rate limits see real client IPs, not the proxy's.

Caddy example:

```
app.example.com {
  @dashboard path /_/*
  handle @dashboard {
    @outside not remote_ip 10.0.0.0/8 192.168.0.0/16
    respond @outside 404
    reverse_proxy 127.0.0.1:8095
  }
  reverse_proxy 127.0.0.1:8095
}
```

## Backup

Everything is in `data/`. **Back up `app.env` too**: without `PB_ENCRYPTION_KEY`
the stored settings (SMTP password) cannot be decrypted.

**Option A: consistent file copy (simplest).**

```bash
cd <app>
docker compose stop pocketbase
tar czf "backup-$(date +%Y%m%d-%H%M%S).tgz" data
docker compose start pocketbase
```

A few seconds of downtime; the copy is always consistent.

**Option B: online, via PocketBase.** In `/_/` → Settings → Backups, create a
backup (or schedule one, optionally to S3). It produces a zip of `pb_data`
consistently while running. It does **not** include `app.env`; copy that
separately (once, and on every change).

Keep backups off the host. Take one before every upgrade.

## Restore

```bash
cd <app>
docker compose down
mv data data.broken-$(date +%s)            # keep, don't delete
tar xzf backup-YYYYMMDD-HHMMSS.tgz         # recreates ./data (Option A)
# Option B zip: mkdir data && unzip <backup>.zip -d data && cp <saved app.env> data/
docker compose up -d
```

Then check the boot summary in the logs, sign in as an admin, and open
Accounts. Restore into the **same image version** that took the backup (or
newer; migrations bring it forward, never back).

## Restore drill (do it once per app)

1. Take a backup of production.
2. On another machine/dir, restore it with the same image and a copy of `app.env`
   with `PB_PUBLIC_URL` changed to the drill URL and `SMTP_REQUIRED=0`.
3. Sign in, open Accounts and a business page. Record the date in the app's README.
