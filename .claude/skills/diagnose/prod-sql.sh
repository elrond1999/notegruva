#!/usr/bin/env bash
# Run ONE read-only SQL statement against the production database.
#
#   .claude/skills/diagnose/prod-sql.sh [--csv] "<select ...>"
#
# Read-only by construction, so it can be allowed without a prompt
# (.claude/settings.json): the statement runs inside BEGIN READ ONLY ... ROLLBACK,
# where Postgres refuses every write and refuses to switch the transaction to
# read-write. Only one statement is accepted (no `;` except at the end), so a
# statement cannot end the transaction and run another one after it.
#
# DATABASE_URL is read from apps/web/.env.local (`pnpm env:pull` writes it); the
# file is grepped, not sourced, so nothing in it runs.
set -euo pipefail

root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
env_file="$root/apps/web/.env.local"

format=()
if [[ "${1:-}" == "--csv" ]]; then
  format=(--csv)
  shift
fi
if [[ $# -ne 1 || -z "$1" ]]; then
  echo "usage: $0 [--csv] \"<one SQL statement>\"" >&2
  exit 2
fi

# Drop trailing whitespace and semicolons, then refuse any other `;`.
sql="$1"
while [[ "$sql" =~ [[:space:]\;]$ ]]; do sql="${sql%?}"; done
if [[ "$sql" == *";"* ]]; then
  echo "prod-sql: one statement only (found ';' inside the SQL)" >&2
  exit 2
fi
# psql runs backslash meta-commands from its input, and `\!` runs a shell
# command on this machine, so no backslash may reach it.
if [[ "$sql" == *"\\"* ]]; then
  echo "prod-sql: backslashes are not allowed (psql would read them as meta-commands)" >&2
  exit 2
fi

if [[ ! -f "$env_file" ]]; then
  echo "prod-sql: $env_file is missing; run 'pnpm env:pull --dev' from the repo root" >&2
  exit 1
fi
url="$(grep -E '^DATABASE_URL=' "$env_file" | head -1 | cut -d= -f2- | sed -E 's/^["'\'']//; s/["'\'']$//')"
if [[ -z "$url" ]]; then
  echo "prod-sql: no DATABASE_URL in $env_file" >&2
  exit 1
fi

# Production moved off Neon on 2026-11-16. An older .env.local still holds the
# Neon URL and a plain `pnpm env:pull` keeps it, so the query would silently run
# against the dead database (empty tables, no error).
if [[ "$url" == *neon.tech* ]]; then
  echo "prod-sql: DATABASE_URL in $env_file is the old Neon database; run 'pnpm env:pull --force'" >&2
  exit 1
fi
# PlanetScale (prod since 2026-11-16) needs a verified TLS certificate. psql
# older than 16 does not know `sslrootcert=system` and looks for
# ~/.postgresql/root.crt, so point it at the OS bundle unless the caller set one.
if [[ -z "${PGSSLROOTCERT:-}" ]]; then
  for bundle in /etc/ssl/cert.pem /etc/ssl/certs/ca-certificates.crt; do
    if [[ -f "$bundle" ]]; then export PGSSLROOTCERT="$bundle"; break; fi
  done
fi

# The `;` goes on its own line so a trailing `-- comment` cannot swallow it.
printf 'BEGIN TRANSACTION READ ONLY;\n%s\n;\nROLLBACK;\n' "$sql" |
  psql "$url" -X -q -v ON_ERROR_STOP=1 -P pager=off ${format[@]+"${format[@]}"} # bash 3.2: an empty array is "unbound" under set -u
