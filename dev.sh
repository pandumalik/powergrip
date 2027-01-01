#!/usr/bin/env bash
# PowerGrip local stack runner.
#
#   ./dev.sh [start]        start Postgres + Keycloak (Docker), the backend and the frontend
#   ./dev.sh stop [--down]  stop backend + frontend; --down also stops the Docker containers
#   ./dev.sh restart        stop, then start
#   ./dev.sh status         show what is running
#   ./dev.sh logs [name]    follow logs (backend | frontend | all)
#
# Options for start:  --no-docker   skip Docker (Postgres and Keycloak already running elsewhere)
#
# Each backend/.env.<company> file adds a local company with its own backend, at
# http://<company>.localhost:5173 (see "One database per company" in README.md).
#
# Works in Git Bash (Windows), Linux and macOS.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$ROOT/.run"
COMPOSE=(docker compose -f "$ROOT/additional/docker-compose.yml")
BACKEND_PORT=4000
FRONTEND_PORT=5173
KEYCLOAK_URL="http://localhost:8080/realms/powergrip-realm"

if [ -t 1 ]; then
  C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_DIM=$'\033[2m'; C_BOLD=$'\033[1m'; C_OFF=$'\033[0m'
else
  C_RED=''; C_GREEN=''; C_YELLOW=''; C_DIM=''; C_BOLD=''; C_OFF=''
fi

info() { printf '%s==>%s %s\n' "$C_BOLD" "$C_OFF" "$*"; }
ok()   { printf '%s ✓%s %s\n' "$C_GREEN" "$C_OFF" "$*"; }
warn() { printf '%s !%s %s\n' "$C_YELLOW" "$C_OFF" "$*"; }
die()  { printf '%s ✗ %s%s\n' "$C_RED" "$*" "$C_OFF" >&2; exit 1; }

is_windows() { case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) return 0 ;; *) return 1 ;; esac; }

# Prints the PID(s) listening on a TCP port (native Windows PIDs under Git Bash).
port_pids() {
  local port="$1"
  if is_windows; then
    netstat -ano 2>/dev/null | tr -d '\r' | awk -v p=":$port" '$1=="TCP" && $2 ~ p"$" && $4=="LISTENING" {print $5}' | sort -u
  elif command -v lsof >/dev/null 2>&1; then
    lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null | sort -u
  elif command -v ss >/dev/null 2>&1; then
    ss -ltnp "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u
  fi
}

port_in_use() { [ -n "$(port_pids "$1")" ]; }

kill_pid_tree() {
  local pid="$1"
  if is_windows; then
    taskkill //PID "$pid" //T //F >/dev/null 2>&1
  else
    # Children first so `cargo run` / `npm run dev` do not leave the real server behind.
    pkill -TERM -P "$pid" 2>/dev/null
    kill -TERM "$pid" 2>/dev/null
  fi
}

# Stops a service we started: its pidfile process, then whatever still listens on its port.
stop_service() {
  local name="$1" port="$2" pidfile="$RUN_DIR/$1.pid"
  [ -f "$pidfile" ] || return 0
  local pid
  pid="$(cat "$pidfile")"
  [ -n "$pid" ] && kill_pid_tree "$pid"
  local p
  for p in $(port_pids "$port"); do kill_pid_tree "$p"; done
  rm -f "$pidfile"
  ok "stopped $name"
}

need() { command -v "$1" >/dev/null 2>&1 || die "'$1' is required but not installed. $2"; }

# wait_for <label> <timeout-seconds> <command...>
# If WAIT_PID is set, gives up as soon as that process dies instead of waiting out the timeout.
wait_for() {
  local label="$1" timeout="$2"; shift 2
  local waited=0
  while ! "$@" >/dev/null 2>&1; do
    if [ "$waited" -ge "$timeout" ] || { [ -n "${WAIT_PID:-}" ] && ! kill -0 "$WAIT_PID" 2>/dev/null; }; then
      printf '\n'
      return 1
    fi
    printf '\r%s   waiting for %s... %ss%s' "$C_DIM" "$label" "$waited" "$C_OFF"
    sleep 2
    waited=$((waited + 2))
  done
  printf '\r\033[K'
  ok "$label is ready"
}

http_ok() { curl -fsS -o /dev/null --max-time 3 "$1"; }

postgres_healthy() {
  [ "$(docker inspect -f '{{.State.Health.Status}}' powergrip-postgres 2>/dev/null)" = "healthy" ]
}

env_get() { [ -f "$1" ] && grep -E "^$2=" "$1" | head -1 | cut -d= -f2-; }

gen_hex()    { openssl rand -hex 32 2>/dev/null || python -c 'import secrets;print(secrets.token_hex(32))'; }
gen_base64() { openssl rand -base64 32 2>/dev/null || python -c 'import secrets,base64;print(base64.b64encode(secrets.token_bytes(32)).decode())'; }

# Copies <example> to <target> with the two required secrets filled in.
write_env() {
  local example="$1" target="$2" jwt="$3" key="$4"
  (
    umask 077
    awk -v jwt="$jwt" -v key="$key" '
      /^JWT_SECRET=/ { print "JWT_SECRET=" jwt; next }
      /^CREDENTIALS_ENCRYPTION_KEY=/ { print "CREDENTIALS_ENCRYPTION_KEY=" key; next }
      { print }
    ' "$example" > "$target"
  )
  chmod 600 "$target" 2>/dev/null || true
}

# backend/.env and additional/.env must share the same two secrets.
ensure_env() {
  local be="$ROOT/backend/.env" ad="$ROOT/additional/.env"
  local jwt key generated=0
  jwt="$(env_get "$be" JWT_SECRET)";  [ -n "$jwt" ] || jwt="$(env_get "$ad" JWT_SECRET)"
  key="$(env_get "$be" CREDENTIALS_ENCRYPTION_KEY)"; [ -n "$key" ] || key="$(env_get "$ad" CREDENTIALS_ENCRYPTION_KEY)"

  if [ -z "$jwt" ]; then
    jwt="$(gen_hex)"
    [ -n "$jwt" ] || die "Could not generate JWT_SECRET (need openssl or python)."
    generated=1
  fi
  if [ -z "$key" ]; then
    key="$(gen_base64)"
    [ -n "$key" ] || die "Could not generate CREDENTIALS_ENCRYPTION_KEY (need openssl or python)."
    generated=1
  fi
  [ "$generated" -eq 1 ] && info "Generated missing local secrets (JWT_SECRET / CREDENTIALS_ENCRYPTION_KEY)"

  local created=0
  if [ ! -f "$be" ]; then write_env "$ROOT/backend/.env.example" "$be" "$jwt" "$key"; created=1; fi
  if [ ! -f "$ad" ]; then write_env "$ROOT/additional/.env.example" "$ad" "$jwt" "$key"; created=1; fi
  [ "$created" -eq 1 ] && warn "Created backend/.env and additional/.env (gitignored). Keep CREDENTIALS_ENCRYPTION_KEY: changing it makes stored cloud keys unreadable."
  return 0
}

# Codes of the extra local companies, one per line.
companies() {
  local file
  for file in "$ROOT"/backend/.env.*; do
    [ -f "$file" ] && [ "${file##*/.env.}" != example ] && printf '%s\n' "${file##*/.env.}"
  done
}

company_port() { env_get "$ROOT/backend/.env.$1" PORT | tr -d '\r'; }

# The home page on plain localhost: LANDING_DIR (from the repository root) and LANDING_PORT in backend/.env.
main_env() { env_get "$ROOT/backend/.env" "$1" | tr -d '\r'; }

# The app works without it, so a problem here only warns.
start_landing() {
  local dir port
  dir="$(main_env LANDING_DIR)"; port="$(main_env LANDING_PORT)"
  [ -n "$dir" ] && [ -n "$port" ] || return 0
  if [ ! -f "$ROOT/$dir/package.json" ]; then warn "LANDING_DIR has no package.json, so there is no home page."; return 0; fi
  if [ ! -d "$ROOT/$dir/node_modules" ]; then ( cd "$ROOT/$dir" && npm ci ) || { warn "npm ci failed in $dir"; return 0; }; fi
  if port_in_use "$port"; then ok "home page is already running"; return 0; fi
  start_service landing "$port" "$ROOT/$dir" npm start
  WAIT_PID="$(cat "$RUN_DIR/landing.pid")"
  wait_for "home page" 30 http_ok "http://localhost:$port/health" || warn "The home page did not start. See .run/landing.log"
  WAIT_PID=''
}

# Runs outside backend/, so a company never picks up the main company's settings from backend/.env.
start_company() {
  local code="$1" port bin="$ROOT/backend/target/debug/powergrip-backend"
  port="$(company_port "$code")"
  [ -n "$port" ] || die "backend/.env.$code has no PORT."
  mkdir -p "$RUN_DIR/$code"
  # shellcheck disable=SC2016 # expanded by the inner shell
  start_service "backend-$code" "$port" "$RUN_DIR/$code" \
    bash -c 'set -a; . "$1"; exec "$2"' _ "$ROOT/backend/.env.$code" "$bin"
  WAIT_PID="$(cat "$RUN_DIR/backend-$code.pid")"
  if ! wait_for "backend of $code" 60 http_ok "http://localhost:$port/health"; then
    WAIT_PID=''
    tail -n 25 "$RUN_DIR/backend-$code.log"
    cmd_stop
    die "The backend of $code failed to start. Full log: .run/backend-$code.log"
  fi
}

start_service() {
  # start_service <name> <port> <workdir> <command...>
  local name="$1" port="$2" dir="$3"; shift 3
  if port_in_use "$port"; then
    die "Port $port is already in use, so $name cannot start. Run './dev.sh stop' or free the port."
  fi
  : > "$RUN_DIR/$name.log"
  ( cd "$dir" && exec "$@" ) >> "$RUN_DIR/$name.log" 2>&1 &
  echo $! > "$RUN_DIR/$name.pid"
}

cmd_start() {
  local use_docker=1
  for arg in "$@"; do
    case "$arg" in
      --no-docker) use_docker=0 ;;
      *) die "Unknown option: $arg" ;;
    esac
  done

  need cargo "Install Rust from https://rustup.rs"
  need node "Install Node.js 22.18 or newer."
  need npm "Install Node.js 22.18 or newer."
  need curl "Install curl."
  [ "$use_docker" -eq 1 ] && { need docker "Install Docker, or pass --no-docker."; docker info >/dev/null 2>&1 || die "Docker is installed but not running."; }

  mkdir -p "$RUN_DIR"
  if [ -f "$RUN_DIR/backend.pid" ] || [ -f "$RUN_DIR/frontend.pid" ]; then
    warn "Previous run found; cleaning up first."
    cmd_stop
  fi

  ensure_env

  if [ "$use_docker" -eq 1 ]; then
    info "Starting Postgres and Keycloak"
    "${COMPOSE[@]}" up -d postgres keycloak || die "docker compose failed."
    wait_for "Postgres" 90 postgres_healthy || die "Postgres did not become healthy. Check: docker logs powergrip-postgres"
    wait_for "Keycloak" 180 http_ok "$KEYCLOAK_URL" || die "Keycloak did not come up. Check: docker logs powergrip-keycloak"
  fi

  if [ ! -d "$ROOT/frontend/node_modules" ]; then
    info "Installing frontend dependencies"
    ( cd "$ROOT/frontend" && npm install ) || die "npm install failed."
  fi

  info "Starting backend (first build can take a few minutes)"
  start_service backend "$BACKEND_PORT" "$ROOT/backend" cargo run
  WAIT_PID="$(cat "$RUN_DIR/backend.pid")"
  if ! wait_for "backend" 600 http_ok "http://localhost:$BACKEND_PORT/health"; then
    WAIT_PID=''
    tail -n 25 "$RUN_DIR/backend.log"
    cmd_stop
    die "Backend failed to start. Full log: .run/backend.log"
  fi

  local code
  for code in $(companies); do start_company "$code"; done
  start_landing

  info "Starting frontend"
  WAIT_PID=''
  start_service frontend "$FRONTEND_PORT" "$ROOT/frontend" npm run dev -- --port "$FRONTEND_PORT" --strictPort
  WAIT_PID="$(cat "$RUN_DIR/frontend.pid")"
  if ! wait_for "frontend" 90 http_ok "http://localhost:$FRONTEND_PORT/"; then
    WAIT_PID=''
    tail -n 25 "$RUN_DIR/frontend.log"
    cmd_stop
    die "Frontend failed to start. Full log: .run/frontend.log"
  fi

  WAIT_PID=''
  cat <<EOF

${C_BOLD}PowerGrip is running${C_OFF}
  App       http://localhost:$FRONTEND_PORT
  API       http://localhost:$BACKEND_PORT/api/v1
  Keycloak  http://localhost:8080   (admin console credentials in additional/.env)

  Demo accounts (local only)
    Admin     admin@powergrip.internal     AdminPass2026!
    Manager   manager@powergrip.internal   ManagerPass2026!
    Employee  employee@powergrip.internal  EmployeePass2026!

  Logs      ./dev.sh logs   (files in .run/)
  Stop      Ctrl+C here, or ./dev.sh stop [--down]
EOF

  [ -n "$(companies)" ] && for code in $(main_env COMPANY_CODE) $(companies); do printf '  Company   http://%s.localhost:%s\n' "$code" "$FRONTEND_PORT"; done

  # Stay in the foreground so Ctrl+C stops the apps; Docker keeps running for fast restarts.
  trap 'printf "\n"; info "Stopping backend and frontend (Docker containers keep running; ./dev.sh stop --down to stop them)"; cmd_stop; exit 0' INT TERM
  printf '\n%sPress Ctrl+C to stop.%s\n' "$C_DIM" "$C_OFF"
  while port_in_use "$BACKEND_PORT" && port_in_use "$FRONTEND_PORT"; do sleep 3; done
  warn "A server exited unexpectedly. Check ./dev.sh logs"
  cmd_stop
  exit 1
}

cmd_stop() {
  local down=0
  for arg in "$@"; do [ "$arg" = "--down" ] && down=1; done
  stop_service frontend "$FRONTEND_PORT"
  stop_service backend "$BACKEND_PORT"
  local code
  stop_service landing "$(main_env LANDING_PORT)"
  for code in $(companies); do stop_service "backend-$code" "$(company_port "$code")"; done
  if [ "$down" -eq 1 ]; then
    command -v docker >/dev/null 2>&1 && "${COMPOSE[@]}" stop postgres keycloak >/dev/null 2>&1 && ok "stopped Postgres and Keycloak"
  fi
  return 0
}

cmd_status() {
  local name port code entries=("backend:$BACKEND_PORT" "frontend:$FRONTEND_PORT")
  for code in $(companies); do entries+=("backend-$code:$(company_port "$code")"); done
  [ -n "$(main_env LANDING_PORT)" ] && entries+=("landing:$(main_env LANDING_PORT)")
  for entry in "${entries[@]}"; do
    name="${entry%%:*}"; port="${entry##*:}"
    if port_in_use "$port"; then ok "$name listening on :$port"; else printf ' -  %s not running\n' "$name"; fi
  done
  if command -v docker >/dev/null 2>&1; then
    for c in powergrip-postgres powergrip-keycloak; do
      s="$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null)"
      if [ "$s" = "running" ]; then ok "$c running"; else printf ' -  %s %s\n' "$c" "${s:-not created}"; fi
    done
  fi
}

cmd_logs() {
  local which="${1:-all}"
  case "$which" in
    backend|frontend|landing|backend-*) tail -n 50 -f "$RUN_DIR/$which.log" ;;
    all) tail -n 20 -f "$RUN_DIR"/*.log ;;
    *) die "Usage: ./dev.sh logs [backend|frontend|all]" ;;
  esac
}

case "${1:-start}" in
  start)   shift; cmd_start "$@" ;;
  stop)    shift; cmd_stop "$@" ;;
  restart) shift; cmd_stop; cmd_start "$@" ;;
  status)  cmd_status ;;
  logs)    shift; cmd_logs "$@" ;;
  -h|--help|help) sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' ;;
  *) die "Unknown command '$1'. Try: start | stop | restart | status | logs" ;;
esac
