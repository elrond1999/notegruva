#!/usr/bin/env bash
# Run server.ts as a Fly `worker` against a throwaway local Postgres (pnpm dev:db).
#   .claude/skills/dev-env/local-worker.sh postgresql://postgres@127.0.0.1:<port>/postgres [log]
# Aborts unless the server switched to the local DB. Needs `next build` first.
set -u
url="${1:?local DATABASE_URL from pnpm dev:db}"
log="${2:-${TMPDIR:-/tmp}/local-worker.log}"
case "$url" in postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;; *) echo "refusing non-local URL" >&2; exit 2 ;; esac
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
export NODE_ENV=production FLY_PROCESS_GROUP=worker FLY_MACHINE_ID=local-worker
export PORT="${PORT:-8099}" HOSTNAME=127.0.0.1 DATABASE_URL="$url" DEFAULT_STORAGE_MODE=local
export LOCAL_BLOB_DIR="${LOCAL_BLOB_DIR:-${TMPDIR:-/tmp}/local-worker-blobs}"
export WORKER_IDLE_EXIT_MS="${WORKER_IDLE_EXIT_MS:-20000}"
export CLAIM_FANOUT_URL= SENTRY_DSN= INGEST_CLAIM_TOKEN=
mkdir -p "$LOCAL_BLOB_DIR"
cd "$root/apps/web"
start=$(date +%s)
pnpm exec tsx server.ts > "$log" 2>&1 &
pid=$!
for _ in $(seq 1 60); do grep -q "ready on" "$log" && break; sleep 1; done
grep -q "local Postgres" "$log" || { echo "ABORT: not on the local Postgres (see $log)"; kill "$pid"; exit 1; }
echo "worker running (pid $pid), log: $log"
wait "$pid"; code=$?
echo "server exited with code $code after $(( $(date +%s) - start )) s"
