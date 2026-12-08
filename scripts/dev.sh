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
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$REPO/.." && pwd)"
APP="$ROOT/dev-app"
DC=(docker compose --project-directory "$APP" -f "$APP/docker-compose.yml")
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
IMAGE="${PB_IMAGE:-pocketbase-base:latest}"

start_pb() {
  if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "No local image $IMAGE — build it (cd repo && rz --here) or pull it (docker compose pull)" >&2
    exit 1
  fi
  [ -f "$APP/docker-compose.yml" ] || { echo "No $APP — copy dev-app.example/ there first (see README)" >&2; exit 1; }
  PB_IMAGE="$IMAGE" "${DC[@]}" up -d
  printf 'Waiting for PocketBase'
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8095/api/health >/dev/null 2>&1; then echo " up."; return; fi
    printf '.'; sleep 1
  done
  echo " not healthy — check: scripts/dev.sh logs"; exit 1
}

urls() {
  cat <<EOF

  Vite dev (HMR):    http://${HOST_IP:-localhost}:5173/
  PocketBase app:    http://${HOST_IP:-localhost}:8095/      (frontend from the image)
  PocketBase admin:  http://${HOST_IP:-localhost}:8095/_/
  Mailpit:           http://${HOST_IP:-localhost}:8025/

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
