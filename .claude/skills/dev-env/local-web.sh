#!/usr/bin/env bash
# Boot server.ts as a Fly `web` machine on a throwaway Postgres, show when it gets
# ready and how fast the first requests are, run a command against it, stop it all.
# Needs `next build` first. Signed out: the WorkOS values are made up.
#   .claude/skills/dev-env/local-web.sh [--slow] ['<command, uses $BASE>']
#   .claude/skills/dev-env/local-web.sh --slow
#   .claude/skills/dev-env/local-web.sh 'curl -si $BASE/_next/static/x.js -H "cookie: notegruva-web=abc" | grep fly-replay'
# --slow runs it on the Mac's slow cores, closer to the small web machine (macOS only).
# Aborts unless the boot log says the database is a local one.
set -u
slow=""; [ "${1:-}" = --slow ] && { slow="taskpolicy -b"; shift; }
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
tmp="$(mktemp -d)"
cd "$root/apps/web"
node --import tsx scripts/dev-db.mts > "$tmp/db.log" 2>&1 & db=$!
server=""
trap '[ -n "$server" ] && kill -TERM "$server" 2>/dev/null && wait "$server" 2>/dev/null; kill -INT "$db" 2>/dev/null; wait "$db" 2>/dev/null' EXIT
for _ in $(seq 60); do grep -q '^DATABASE_URL=' "$tmp/db.log" && break; sleep 0.5; done
url="$(sed -n 's/^DATABASE_URL=//p' "$tmp/db.log")"
case "$url" in postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;; *) echo "no local database, see $tmp/db.log" >&2; exit 2 ;; esac
export DATABASE_URL="$url" NODE_ENV=production FLY_PROCESS_GROUP=web FLY_MACHINE_ID="${FLY_MACHINE_ID:-683dd429f31448}"
export PORT="${PORT:-61999}" HOSTNAME=127.0.0.1 DEFAULT_STORAGE_MODE=local LOCAL_BLOB_DIR="$tmp/blobs" METRICS_SINK=none
export CLAIM_FANOUT_URL= SYNC_URL= SENTRY_DSN= INGEST_CLAIM_TOKEN= MACHINES_API_TOKEN=
export WORKOS_API_KEY=sk_test_x WORKOS_CLIENT_ID=client_x WORKOS_COOKIE_PASSWORD=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
export NEXT_PUBLIC_WORKOS_REDIRECT_URI=http://localhost/callback
export BASE="http://127.0.0.1:$PORT"
$slow node --import tsx server.ts > "$tmp/server.log" 2>&1 & server=$!
node -e '
const base = process.env.BASE, t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(2) + " s"
const get = async (p) => { const s = Date.now(); try { const r = await fetch(base + p, { redirect: "manual" }); await r.text(); return [r.status, `${r.status} in ${Date.now() - s} ms`] } catch { return [0, ""] } }
let last = 0
while (last !== 200 && Date.now() - t0 < 120000) { const [s, text] = await get("/api/health/ready"); if (s && s !== last) console.log(at(), "/api/health/ready", text); last = s; await new Promise((r) => setTimeout(r, 30)) }
for (const p of ["/", "/notesett", "/filer", "/api/health"]) console.log(at(), p, (await get(p))[1])
' --input-type=module
grep -q "local Postgres" "$tmp/server.log" || { echo "ABORT: not on the local Postgres, see $tmp/server.log" >&2; exit 1; }
code=0; [ $# -gt 0 ] && { bash -c "$1"; code=$?; }
echo "server log: $tmp/server.log"
exit "$code"
