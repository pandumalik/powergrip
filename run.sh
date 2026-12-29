#!/usr/bin/env bash
# ==============================================================================
# PowerGrip — Instant Run Script (includes TimeBot / Timesheets)
#
# Usage:
#   ./run.sh              Start local dev stack (Postgres + Keycloak in Docker,
#                         Rust backend on :4000, Vite frontend on :5173)
#   ./run.sh --docker     Start full containerized stack via Docker Compose (:3000)
#   ./run.sh --stop       Stop all local processes and Docker containers
#   ./run.sh --status     Show status of local services and Docker containers
#   ./run.sh --logs       Tail backend & frontend logs
#
# Works in Git Bash (Windows), WSL, Linux, and macOS.
# ==============================================================================

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE=(docker compose -f "$ROOT/additional/docker-compose.yml")

usage() {
  sed -n '3,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

check_timebot_status() {
  local env_file="$1"
  if [ -f "$env_file" ] && grep -Eq '^TIMEBOT_TELEGRAM_TOKEN=.+' "$env_file"; then
    echo "enabled (TIMEBOT_TELEGRAM_TOKEN set in $(basename "$(dirname "$env_file")")/.env)"
  else
    echo "web-only (set TIMEBOT_TELEGRAM_TOKEN in $(basename "$(dirname "$env_file")")/.env to enable Telegram bot)"
  fi
}

case "${1:-}" in
  ""|start|--local)
    echo "==> TimeBot status: $(check_timebot_status "$ROOT/backend/.env")"
    echo "==> Timesheets UI:  http://localhost:5173/#/timesheets"
    exec bash "$ROOT/dev.sh" start
    ;;

  --docker|docker)
    echo "==> Starting full PowerGrip Docker Compose stack..."
    echo "==> TimeBot status: $(check_timebot_status "$ROOT/additional/.env")"
    "${COMPOSE[@]}" up -d --build
    "${COMPOSE[@]}" ps
    cat <<EOF

PowerGrip (Docker) is running:
  App          http://localhost:3000
  Timesheets   http://localhost:3000/#/timesheets
  API          http://localhost:4000/api/v1
  Keycloak     http://localhost:8080

Stop with: ./run.sh --stop
EOF
    ;;

  --stop|stop)
    echo "==> Stopping PowerGrip local processes and Docker containers..."
    bash "$ROOT/dev.sh" stop --down || true
    "${COMPOSE[@]}" down --remove-orphans >/dev/null 2>&1 || true
    echo " ✓ All PowerGrip services stopped."
    ;;

  --status|status)
    bash "$ROOT/dev.sh" status
    ;;

  --logs|logs)
    shift || true
    exec bash "$ROOT/dev.sh" logs "${1:-all}"
    ;;

  -h|--help|help)
    usage
    ;;

  *)
    echo "Unknown option: $1" >&2
    usage >&2
    exit 1
    ;;
esac
