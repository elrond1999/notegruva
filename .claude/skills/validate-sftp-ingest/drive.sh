#!/usr/bin/env bash
# Drive the SFTP ingestion channel as a printer would: the real OpenSSH `sftp`
# client (scripted with expect) against the gateway, which posts to either the
# real local app or a fake one. See SKILL.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
STATE="${SFTP_DRIVE_DIR:-${TMPDIR:-/tmp}/notegruva-sftp-drive}"
mkdir -p "$STATE"

cmd="${1:-help}"; shift || true
case "$cmd" in
  fake-app)   # fake-app [port=3999]  stand-in for /api/ingest/sftp/*; password "pw" is right
    PORT="${1:-3999}" node "$HERE/fake-app.mjs" ;;
  gateway)    # gateway [appUrl=http://127.0.0.1:3999] [port=2299] [token=dev]
    [ -f "$STATE/hostkey" ] || ssh-keygen -q -t rsa -b 3072 -m PEM -N '' -f "$STATE/hostkey"
    cd "$ROOT/apps/sftp-gateway"
    SFTP_HOST_KEY="$(cat "$STATE/hostkey")" APP_URL="${1:-http://127.0.0.1:3999}" \
      PORT="${2:-2299}" INGEST_TOKEN="${3:-dev}" exec ./node_modules/.bin/tsx src/index.ts ;;
  put)        # put <user> <password> <remoteDir> <file>... [env PORT=2299 HOST=127.0.0.1]
    user="$1"; pass="$2"; dir="$3"; shift 3
    script="$STATE/put.exp"
    {
      echo 'set timeout 60'
      echo "spawn sftp -P ${PORT:-2299} -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null $user@${HOST:-127.0.0.1}"
      echo 'expect "password:"'; echo "send \"$pass\\r\""; echo 'expect "sftp>"'
      echo "send \"mkdir $dir\\r\""; echo 'expect "sftp>"'
      for f in "$@"; do echo "send \"put $f $dir/$(basename "$f").tmp\\r\""; echo 'expect "sftp>"'; done
      echo 'send "ls\r"'; echo 'expect "sftp>"'
      echo 'send "bye\r"'; echo 'expect eof'
    } > "$script"
    expect "$script" ;;
  login)      # login <user> <password>  prints ACCEPTED or REFUSED (exit 1); a smoke test needing no fake app [env PORT HOST]
    user="$1"; pass="$2"
    # One pattern per line: expect reads a single-line {pat act pat act} as ONE pattern.
    expect -c "set timeout 20
      spawn sftp -P ${PORT:-2299} -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null $user@${HOST:-127.0.0.1}
      expect \"password:\"
      send \"$pass\\r\"
      expect {
        \"sftp>\"     { puts \"\\nACCEPTED\"; send \"bye\\r\"; expect eof }
        \"password:\" { puts \"\\nREFUSED\"; exit 1 }
        eof           { puts \"\\nREFUSED\"; exit 1 }
        timeout       { puts \"\\nTIMEOUT\"; exit 2 }
      }" ;;
  scan)       # scan <out.pdf> [kb=300]  a fake scan: PDF magic bytes + random data
    printf '%%PDF-1.4\n' > "$1"; head -c "$(( ${2:-300} * 1024 ))" /dev/urandom >> "$1"; echo "$1" ;;
  *) sed -n 's/^  \([a-z-]*\)) *# /\1 /p' "$0" ;;
esac
