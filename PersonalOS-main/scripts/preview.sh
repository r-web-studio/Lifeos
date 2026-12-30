#!/usr/bin/env bash
# Serves Personal OS (Next.js + PostgreSQL) on $PORT (default 3000).
#
# The app runs from a directory OUTSIDE the synced Freecode workspace
# (default /home/ubuntu/runtime) so node_modules, .next and the PostgreSQL
# data directory never get snapshotted into the project files. The workspace
# copy of personalOS-main/ stays the canonical source; it is copied over on
# every start.
#
# Usage: PORT=3000 bash personalOS-main/scripts/preview.sh
set -euo pipefail

PORT="${PORT:-3000}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$SCRIPT_DIR/.." && pwd)"
RT="${PERSONAL_OS_RUNTIME:-/home/ubuntu/runtime}"
APP="$RT/personalOS-main"
PGPORT="${PERSONAL_OS_PGPORT:-5432}"
PGBIN="${PGBIN:-/usr/lib/postgresql/15/bin}"

export CI=1
export pnpm_config_manage_package_manager_versions=false
export NEXT_TELEMETRY_DISABLED=1

log() { echo "[preview] $*"; }

mkdir -p "$RT" "$APP"

# --- 1. PostgreSQL binaries (install once if the VM was reset) ---------------
if [ ! -x "$PGBIN/initdb" ]; then
  for d in /usr/lib/postgresql/*/bin; do
    if [ -x "$d/initdb" ]; then PGBIN="$d"; break; fi
  done
fi
if [ ! -x "$PGBIN/initdb" ]; then
  log "PostgreSQL not installed; installing via apt…"
  (sudo -n apt-get update -qq && sudo -n DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql postgresql-contrib) >"$RT/apt.log" 2>&1 || true
  for d in /usr/lib/postgresql/*/bin; do
    if [ -x "$d/initdb" ]; then PGBIN="$d"; break; fi
  done
fi

# --- 2. PostgreSQL cluster (data lives in the runtime dir) -------------------
if [ ! -f "$RT/pgdata/PG_VERSION" ]; then
  log "Initialising PostgreSQL cluster…"
  sudo -n pg_ctlcluster 15 main stop >/dev/null 2>&1 || true
  "$PGBIN/initdb" -D "$RT/pgdata" -U postgres --auth=trust --encoding=UTF8 --locale=C >"$RT/pg-init.log" 2>&1
fi
if ! "$PGBIN/pg_isready" -h 127.0.0.1 -p "$PGPORT" -q; then
  log "Starting PostgreSQL…"
  "$PGBIN/pg_ctl" -D "$RT/pgdata" -l "$RT/postgres.log" -o "-p $PGPORT -k $RT -h 127.0.0.1" -w start >/dev/null 2>&1 || {
    tail -20 "$RT/postgres.log" || true
  }
fi
if ! "$PGBIN/psql" -h 127.0.0.1 -p "$PGPORT" -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='personal_os'" 2>/dev/null | grep -q 1; then
  "$PGBIN/createdb" -h 127.0.0.1 -p "$PGPORT" -U postgres personal_os || true
fi

# --- 3. Sync source from the workspace into the runtime dir ------------------
TAR_EXCLUDES=(--exclude=./node_modules --exclude=./apps/web/.next --exclude=./apps/web/node_modules --exclude=./apps/bot/node_modules --exclude=./packages/core/node_modules --exclude=./packages/db/node_modules --exclude=./packages/db/src/generated --exclude=./apps/web/.next --exclude=./.data)
if [ -f "$SRC/package.json" ] && [ "$SRC" != "$APP" ]; then
  (cd "$SRC" && tar "${TAR_EXCLUDES[@]}" -cf - .) | (cd "$APP" && tar -xf -)
fi
if [ ! -f "$APP/.env" ] && [ -f "$SRC/.env" ]; then
  cp "$SRC/.env" "$APP/.env"
fi
if [ ! -f "$APP/.env" ]; then
  log "Missing .env — copy personalOS-main/.env.example to personalOS-main/.env first."
  exit 1
fi
# Load root .env into this process and sync it into each package (apps/web/.env,
# packages/db/.env, apps/bot/.env) so Prisma CLI and Next.js pick it up.
set -a
# shellcheck disable=SC1091
. "$APP/.env"
set +a
export DATABASE_URL="${DATABASE_URL:-postgresql://postgres@127.0.0.1:$PGPORT/personal_os?schema=public}"
node scripts/sync-env.mjs >/dev/null 2>&1 || true

# --- 4. Dependencies, Prisma client, build ----------------------------------
cd "$APP"
if [ ! -d node_modules/.pnpm ] || [ ! -d packages/db/src/generated/prisma ]; then
  log "Installing dependencies (first run only)…"
  pnpm install --frozen-lockfile >"$RT/install.log" 2>&1 || { tail -30 "$RT/install.log"; exit 1; }
  pnpm db:generate >"$RT/generate.log" 2>&1 || { tail -30 "$RT/generate.log"; exit 1; }
fi
log "Applying database schema…"
pnpm db:push >"$RT/push.log" 2>&1 || { tail -30 "$RT/push.log"; exit 1; }

# --- 4b. Database snapshot (survives workspace restarts) ---------------------
# The PostgreSQL cluster lives in the runtime dir, which is wiped whenever the
# workspace restarts. A data-only snapshot is kept in the workspace
# (personalOS-main/.data/db-snapshot.sql, gitignored) and restored when the
# fresh database has no users yet.
SNAP="$SRC/.data/db-snapshot.sql"
USERS=$("$PGBIN/psql" -h 127.0.0.1 -p "$PGPORT" -U postgres -d personal_os -tAc 'SELECT count(*) FROM "User"' 2>/dev/null || echo 0)
if [ -s "$SNAP" ] && [ "${USERS:-0}" = "0" ]; then
  log "Restoring database from workspace snapshot…"
  "$PGBIN/psql" -h 127.0.0.1 -p "$PGPORT" -U postgres -d personal_os -q -v ON_ERROR_STOP=0 -f "$SNAP" >"$RT/restore.log" 2>&1 || tail -5 "$RT/restore.log"
fi
mkdir -p "$SRC/.data"
(
  while true; do
    sleep 15
    if "$PGBIN/pg_dump" -h 127.0.0.1 -p "$PGPORT" -U postgres -d personal_os \
        --data-only --column-inserts --no-owner --no-privileges > "$SNAP.tmp" 2>/dev/null \
        && [ -s "$SNAP.tmp" ]; then
      mv -f "$SNAP.tmp" "$SNAP"
    else
      rm -f "$SNAP.tmp"
    fi
  done
) >/dev/null 2>&1 &

if [ ! -f apps/web/.next/BUILD_ID ]; then
  log "Building Next.js app (first run only)…"
  pnpm build >"$RT/build.log" 2>&1 || { tail -40 "$RT/build.log"; exit 1; }
fi

# --- 5. Start the Next.js production server --------------------------------
log "Starting Personal OS on 0.0.0.0:$PORT"
cd "$APP/apps/web"
exec "$APP/apps/web/node_modules/.bin/next" start -H 0.0.0.0 -p "$PORT"
