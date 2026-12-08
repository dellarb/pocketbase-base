#!/usr/bin/env bash
# Development environment.
#
#   scripts/dev.sh          PocketBase + Vite dev server (foreground)
#   scripts/dev.sh pb       start/ensure PocketBase only
#   scripts/dev.sh stop     stop PocketBase
#   scripts/dev.sh logs     follow PocketBase logs
#
# PocketBase runs the published app image exactly as a host would. The image
# must exist locally first:
#   docker build -t pocketbase-base:latest .   (or rz --here; set PB_IMAGE to match)
# ../dev-app is created from dev-app.example/ (see README). Hook and migration
# changes need a rebuild, then scripts/dev.sh pb.
#
# There is exactly ONE env file: $APP/data/app.env (from repo/data.env.example).
# It feeds the container (compose `env_file`) and, via --env-file, Compose
# interpolation too — so ports and the image tag live there as well.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$REPO/.." && pwd)"
APP="$ROOT/dev-app"
ENV_FILE="$APP/data/app.env"
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE — cp repo/data.env.example dev-app/data/app.env and edit it (see README)" >&2; exit 1; }
# Read one KEY=VALUE out of app.env: $2 overrides, $1 is the variable, $3 the default.
env_val() {
  local v
  v="${!1:-}"
  [ -n "$v" ] || v="$(sed -n "s/^$1=//p" "$ENV_FILE" | tail -1)"
  printf '%s' "${v:-$2}"
}
DC=(docker compose --project-directory "$APP" -f "$APP/docker-compose.yml" --env-file "$ENV_FILE")
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
IMAGE="$(env_val PB_IMAGE pocketbase-base:latest)"
PB_BIND="$(env_val PB_BIND 127.0.0.1:8095)"
MAILPIT_BIND="$(env_val MAILPIT_BIND 127.0.0.1:8025)"
# 127.0.0.1:8096 -> :8096 (health check probes loopback regardless of bind host).
PB_PORT="${PB_BIND##*:}"
MAILPIT_PORT="${MAILPIT_BIND##*:}"

start_pb() {
  if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "No local image $IMAGE — build it (cd repo && rz --here) or pull it (docker compose pull)" >&2
    exit 1
  fi
  [ -f "$APP/docker-compose.yml" ] || { echo "No $APP — copy dev-app.example/ there first (see README)" >&2; exit 1; }
  "${DC[@]}" up -d
  printf 'Waiting for PocketBase'
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${PB_PORT}/api/health" >/dev/null 2>&1; then echo " up."; return; fi
    printf '.'; sleep 1
  done
  echo " not healthy — check: scripts/dev.sh logs"; exit 1
}

urls() {
  cat <<EOF

  Vite dev (HMR):    http://${HOST_IP:-localhost}:5173/
  PocketBase app:    http://${HOST_IP:-localhost}:${PB_PORT}/      (frontend from the image)
  PocketBase admin:  http://${HOST_IP:-localhost}:${PB_PORT}/_/
  Mailpit:           http://${HOST_IP:-localhost}:${MAILPIT_PORT}/

EOF
}

case "${1:-all}" in
  stop) "${DC[@]}" down ;;
  logs) "${DC[@]}" logs -f pocketbase ;;
  pb)   start_pb; urls ;;
  all)
    start_pb; urls
    if curl -fsS -o /dev/null http://127.0.0.1:5173/ 2>/dev/null; then
      echo "Vite is already running on :5173 — nothing more to start."
      exit 0
    fi
    cd "$REPO/frontend"
    [ -d node_modules ] || npm ci
    exec npm run dev
    ;;
  *) echo "usage: $0 [all|pb|stop|logs]"; exit 1 ;;
esac
