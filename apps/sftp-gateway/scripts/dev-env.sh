#!/usr/bin/env bash
##  Provision apps/sftp-gateway/.env.local for local development.
##
##  The gateway needs three things to start: a host key, the shared token it
##  presents to the web app, and the app's URL. None of them should come from
##  Fly: the production host key is the identity every printer has pinned, and
##  the production token is pointless against a local app. So everything is
##  generated or defaulted here, with no Fly access and no network.
##
##  Idempotent and additive: a var already in .env.local is never changed, so a
##  local override survives every start. `pnpm dev:sftp` runs this first.
##
##  The web app is the other half of the token handshake. If apps/web/.env.local
##  exists and lacks SFTP_INGEST_TOKEN, the same dev value is appended there
##  (scripts/env-pull.sh writes it too, so this only matters when the web app
##  was provisioned before the SFTP channel existed). A differing value is
##  reported, not overwritten.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=".env.local"
WEB_ENV_FILE="../web/.env.local"
DEV_TOKEN="dev"

# "KEY=value" pairs. Bash 3.2 (macOS) has no associative arrays.
DEFAULTS=(
  "INGEST_TOKEN=$DEV_TOKEN"
  "APP_URL=http://localhost:3000"
  "PORT=2222"
)

has_key() { [ -f "$1" ] && grep -qE "^$2=" "$1"; }

append_line() {
  if [ -s "$1" ] && [ -n "$(tail -c1 "$1")" ]; then echo >> "$1"; fi
  echo "$2" >> "$1"
}

if [ ! -f "$ENV_FILE" ]; then
  {
    echo "# Local SFTP gateway config, written by scripts/dev-env.sh."
    echo "# Gitignored. Delete the file to start over; edit a value to override it."
  } > "$ENV_FILE"
fi

for entry in "${DEFAULTS[@]}"; do
  key="${entry%%=*}"
  has_key "$ENV_FILE" "$key" && continue
  append_line "$ENV_FILE" "$entry"
  echo "sftp-gateway env: set $entry"
done

# A throwaway RSA host key, PEM, base64-encoded onto one line so it survives a
# dotenv file. RSA because that is what the production key is (printers often
# only know ssh-rsa), and 3072 bits so the SSH handshake stays quick.
if ! has_key "$ENV_FILE" SFTP_HOST_KEY; then
  if ! command -v ssh-keygen >/dev/null 2>&1; then
    echo "sftp-gateway env: ssh-keygen is not installed; cannot make a host key." >&2
    exit 1
  fi
  tmp="$(mktemp -d)"
  ssh-keygen -q -t rsa -b 3072 -m PEM -N '' -f "$tmp/hostkey"
  append_line "$ENV_FILE" "SFTP_HOST_KEY=$(base64 < "$tmp/hostkey" | tr -d '\n')"
  rm -rf "$tmp"
  echo "sftp-gateway env: generated a local host key"
fi

# The web side of the handshake.
if [ -f "$WEB_ENV_FILE" ]; then
  if ! has_key "$WEB_ENV_FILE" SFTP_INGEST_TOKEN; then
    append_line "$WEB_ENV_FILE" "SFTP_INGEST_TOKEN=$DEV_TOKEN"
    echo "sftp-gateway env: set SFTP_INGEST_TOKEN=$DEV_TOKEN in apps/web/.env.local"
  else
    mine="$(sed -n 's/^INGEST_TOKEN=//p' "$ENV_FILE" | head -1 | sed 's/[[:space:]]*#.*$//; s/[[:space:]]*$//')"
    theirs="$(sed -n 's/^SFTP_INGEST_TOKEN=//p' "$WEB_ENV_FILE" | head -1 | sed 's/[[:space:]]*#.*$//; s/[[:space:]]*$//')"
    if [ "$mine" != "$theirs" ]; then
      echo ""
      echo "  !!  INGEST_TOKEN here ($mine) differs from SFTP_INGEST_TOKEN in apps/web/.env.local ($theirs)."
      echo "  !!  The app will answer 401 to every gateway call until they match."
      echo ""
    fi
  fi
fi
