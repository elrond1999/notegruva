#!/usr/bin/env bash
##  Local clean worker
##
##  Starts Next.js + queue poller against production data.
##  The queue is shared with Vercel — optimistic locking prevents
##  double-processing, so both can run side by side.
##
##  Usage:
##    pnpm worker:local            # start server + poller
##    PORT=3456 pnpm worker:local  # custom port
##
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-3000}"
BASE="http://localhost:$PORT"
ENV_FILE=".env.worker"

# ── 1. Vercel project link ──────────────────────────────────────────

if [ ! -d ".vercel" ]; then
  echo "This project is not linked to Vercel yet."
  echo ""
  echo "Run:"
  echo "  vercel link"
  echo ""
  echo "Choose the project that matches your production deployment,"
  echo "then re-run this script."
  exit 1
fi

# ── 2. Pull production env ──────────────────────────────────────────

if [ ! -f "$ENV_FILE" ]; then
  echo "No $ENV_FILE found — pulling production env from Vercel..."
  echo ""
  vercel env pull "$ENV_FILE" --environment=production
  echo ""
fi

# ── 3. Validate required vars ──────────────────────────────────────

missing=()
for var in DATABASE_URL BLOB_READ_WRITE_TOKEN; do
  if ! grep -qE "^$var=" "$ENV_FILE" 2>/dev/null; then
    missing+=("$var")
  fi
done

if [ ${#missing[@]} -gt 0 ]; then
  echo "Missing in $ENV_FILE: ${missing[*]}"
  echo ""
  echo "These are Fly secrets. Delete $ENV_FILE and re-run"
  echo "\`pnpm env:pull\`, or add them by hand."
  exit 1
fi

# ── 4. Start Next.js (if not already running) ──────────────────────

own_server=false

if curl -sf "$BASE" >/dev/null 2>&1; then
  echo "Next.js already running on $BASE"
else
  echo "Starting Next.js dev server on port $PORT..."
  npx dotenv -e "$ENV_FILE" -- next dev --port "$PORT" &
  SERVER_PID=$!
  own_server=true

  echo -n "Waiting for server"
  for i in $(seq 1 60); do
    if curl -sf "$BASE" >/dev/null 2>&1; then
      break
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo ""
      echo "Server process exited. Check the output above."
      exit 1
    fi
    echo -n "."
    sleep 1
  done
  echo ""

  if ! curl -sf "$BASE" >/dev/null 2>&1; then
    echo "Server didn't respond within 60s."
    kill "$SERVER_PID" 2>/dev/null
    exit 1
  fi

  echo "Server ready."
fi

# ── 5. Cleanup on exit ─────────────────────────────────────────────

cleanup() {
  echo ""
  echo "Shutting down..."
  if [ "$own_server" = true ] && [ -n "${SERVER_PID:-}" ]; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# ── 6. Run worker poller ───────────────────────────────────────────

echo ""
echo "Starting clean worker → $BASE/api/clean-next"
echo "Press Ctrl+C to stop."
echo ""

WORKER_TARGET="$BASE" npx tsx worker.ts
