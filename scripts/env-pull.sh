#!/usr/bin/env bash
##  Pull production environment variables from Fly.io into .env.local
##
##  Fly has no `vercel env pull` equivalent: secret *values* can't be read back
##  through the API (`fly secrets list` shows names + digests only). The values
##  only exist inside a running machine, so we SSH in, dump its environment with
##  `printenv`, and keep just the app vars we need for local dev — the secrets
##  plus the non-secret `[env]` block from fly.toml.
##
##  We deliberately drop Fly-runtime vars (NODE_ENV=production, PORT=8080,
##  FLY_*, …) so they don't clobber local `next dev` defaults.
##
##  The result is *merged* into any existing apps/web/.env.local: by default we
##  only add vars that are missing and never touch what's already there (local
##  overrides and extra keys are preserved). --force additionally refreshes the
##  vars we manage with their current Fly values, still leaving other keys alone.
##
##  A managed var you deliberately override locally (a local DATABASE_URL, say)
##  is protected by marking its line `# keep`:
##      DATABASE_URL=postgresql://localhost/notegruva   # keep
##  Such lines are never refreshed, not even under --force/--dev.
##
##  Usage (from the repo root):
##    pnpm env:pull              # add only the vars missing from .env.local
##    pnpm env:pull --force      # also refresh existing managed vars from Fly
##    pnpm env:pull --dev        # --force, but never blocks dev when Fly is
##                               # unavailable. Used by `pnpm dev` so every dev
##                               # start runs against current prod secrets.
##    pnpm env:pull --if-needed  # no-op if .env.local already has every managed
##                               # var; otherwise pull the missing ones. Also
##                               # soft-fails. (Kept for scripts that want the
##                               # cheap path; `pnpm dev` uses --dev.)
##
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="apps/web/.env.local"
FLY_TOML="fly.toml"

# Vars worth pulling from production. Everything else in the machine env is
# either a Fly-runtime detail or a local-dev concern (PORT, NODE_ENV, …).
KEYS=(
  DATABASE_URL
  ANTHROPIC_API_KEY
  GEMINI_API_KEY
  AWS_ACCESS_KEY_ID
  AWS_SECRET_ACCESS_KEY
  S3_BUCKET
  S3_REGION
  DEFAULT_STORAGE_MODE
  BLOB_PATH_PREFIX
  # WorkOS AuthKit secrets (M10). The auth gate is enforced in local dev too, so
  # without these `next dev` fails on the first request ("must provide a redirect
  # URI" / "withAuth on a route not covered by middleware"). They're set as Fly
  # secrets (runtime env), so they come back over SSH like the others. The
  # *redirect URI* and the *cookie password* are NOT pulled — prod's values are
  # deployment-specific while dev needs its own; both come from LOCAL_DEFAULTS.
  WORKOS_API_KEY
  WORKOS_CLIENT_ID
  # Email ingestion (apps/email-worker → /api/ingest/email). The token is the
  # shared secret with the Cloudflare Email Worker; the domain decides what the
  # per-org address looks like. Without the token the route fails closed, so a
  # dev machine that pulled it can replay a delivery against localhost.
  EMAIL_INGEST_TOKEN
  EMAIL_INGEST_DOMAIN
  # NOT pulled, deliberately: SENTRY_DSN. It is a production secret, and a
  # developer's machine must never report into the operator's alerting — local
  # failures are logged to the console instead (docs/spec.md — *Operational
  # alerting*). To exercise the reporting path locally, paste the DSN of your
  # OWN throwaway Sentry project into apps/web/.env.local.
)

# Vars with a sensible *local-dev* value that production sets differently, so we
# never pull them from Fly — we just guarantee the local value is present. The
# WorkOS redirect URI on Fly is the deployed callback; local dev needs localhost
# (auth fails outright without it). Keep in sync with apps/web/.env.local.example.
# "KEY=value" strings (a plain indexed array, not an associative one — macOS
# still ships bash 3.2, which has no `declare -A`).
LOCAL_DEFAULTS=(
  "NEXT_PUBLIC_WORKOS_REDIRECT_URI=http://localhost:3000/callback"
  # AuthKit refuses to start without a >=32 char cookie password, which used to
  # make a Fly-less start (no flyctl, logged out, offline) fail on the very first
  # request. It's only the local encryption key for the session cookie — nothing
  # is verified against WorkOS — so dev gets a fixed, non-secret one. Production
  # sets its own via `fly secrets`, and it is deliberately NOT pulled from Fly.
  "WORKOS_COOKIE_PASSWORD=dev-only-notegruva-local-cookie-password-32+"
  # SFTP ingestion (apps/sftp-gateway -> /api/ingest/sftp/*). The token is the
  # shared secret with the gateway. Production's value is NOT pulled: a local
  # gateway (`pnpm dev:sftp`) presents this fixed dev token, and the prod gateway
  # never talks to localhost. Must equal INGEST_TOKEN in
  # apps/sftp-gateway/.env.local, which scripts/dev-env.sh writes with the same
  # value. The quiet time is 300 s in prod; 20 s locally so a test batch groups
  # before you lose patience.
  "SFTP_INGEST_TOKEN=dev"
  "SFTP_BATCH_QUIET_SECONDS=20"
)

# Append any missing local-default vars to .env.local. Cheap and Fly-free, so we
# call it before the --if-needed fast path too: a fresh worktree gets a working
# redirect URI without a (slow) Fly pull, and we never overwrite an existing
# value (a custom local override is preserved).
ensure_local_defaults() {
  for entry in "${LOCAL_DEFAULTS[@]}"; do
    key="${entry%%=*}"
    if [ -f "$ENV_FILE" ] && grep -qE "^${key}=" "$ENV_FILE"; then
      continue
    fi
    if [ -f "$ENV_FILE" ] && [ -s "$ENV_FILE" ] && [ -n "$(tail -c1 "$ENV_FILE")" ]; then
      echo >> "$ENV_FILE"
    fi
    echo "$entry" >> "$ENV_FILE"
    echo "env: set local default $entry"
  done
}

force=false
if_needed=false
soft=false          # never block dev when Fly is unavailable
for arg in "$@"; do
  case "$arg" in
    --force)     force=true ;;
    --if-needed) if_needed=true; soft=true ;;
    --dev)       force=true;     soft=true ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

# ── 0. Fast path for --if-needed ───────────────────────────────────
#
# `pnpm dev` calls us with --if-needed on every start. Pulling from Fly means
# starting a machine + SSH (several seconds), so skip it entirely when the file
# already has every var we manage. Only a fresh/partial .env.local triggers a
# real pull, and even then we never abort dev if Fly is unreachable.

# Local-only defaults (the dev redirect URI) need no Fly access, so satisfy them
# up front — even under --if-needed — so the fast path can still short-circuit.
ensure_local_defaults

if [ "$if_needed" = true ]; then
  satisfied=true
  if [ ! -f "$ENV_FILE" ]; then
    satisfied=false
  else
    for key in "${KEYS[@]}"; do
      grep -qE "^${key}=" "$ENV_FILE" || { satisfied=false; break; }
    done
  fi
  if [ "$satisfied" = true ]; then
    echo "env: $ENV_FILE already has all managed vars — skipping Fly pull."
    exit 0
  fi
  echo "env: $ENV_FILE is missing managed vars — pulling from Fly..."
fi

# Under --dev/--if-needed, missing tooling/login is a soft failure: warn and let
# dev start anyway (the user may have provisioned .env.local some other way, or
# just wants the dev server up). Otherwise it's a hard error.
#
# A soft exit is only harmless if .env.local already has what the app needs, so
# say plainly which managed vars are still missing — otherwise `next dev` starts
# and then 500s on the first request with an error that points at WorkOS rather
# than at the env (which is exactly how this bites).
warn_if_incomplete() {
  local still_missing=()
  for key in "${KEYS[@]}"; do
    if [ ! -f "$ENV_FILE" ] || ! grep -qE "^${key}=" "$ENV_FILE"; then
      still_missing+=("$key")
    fi
  done
  if [ ${#still_missing[@]} -gt 0 ]; then
    echo ""
    echo "  !!  $ENV_FILE is missing: ${still_missing[*]}"
    echo "  !!  The dev server will start but fail on the first request."
    echo "  !!  Fix the Fly access above, then re-run: pnpm env:pull"
    echo ""
  fi
}

soft_exit() {
  if [ "$soft" = true ]; then warn_if_incomplete; exit 0; fi
  exit 1
}

# ── 1. Preconditions ───────────────────────────────────────────────

if ! command -v fly >/dev/null 2>&1; then
  echo "flyctl is not installed. Install it with:"
  echo "  brew install flyctl   (or: curl -L https://fly.io/install.sh | sh)"
  soft_exit
fi

if ! fly auth whoami >/dev/null 2>&1; then
  echo "Not logged in to Fly. Run:"
  echo "  fly auth login"
  soft_exit
fi

if ! command -v jq >/dev/null 2>&1; then
  echo "jq is not installed (used to read the machine list). Install it with:"
  echo "  brew install jq"
  soft_exit
fi

APP="$(sed -n "s/^app *= *['\"]\(.*\)['\"].*/\1/p" "$FLY_TOML" | head -1)"
if [ -z "$APP" ]; then
  echo "Could not read the app name from $FLY_TOML."
  soft_exit
fi

# ── 2. Make sure a machine is running ──────────────────────────────
#
# Secrets only materialize inside a running VM. The fleet scales to zero
# (min_machines_running = 0), so start one if none is up. auto_stop reaps it
# again once it goes idle, so we leave it running.

# Read the machine list as JSON rather than scraping the status table — the
# table's box-drawing layout shifts between flyctl versions and broke detection.
machines="$(fly machines list --app "$APP" --json 2>/dev/null || true)"
started_id="$(jq -r 'map(select(.state=="started")) | .[0].id // empty' <<<"$machines" 2>/dev/null || true)"

if [ -z "$started_id" ]; then
  echo "No running machine — starting one to read the environment..."
  machine_id="$(jq -r '.[0].id // empty' <<<"$machines" 2>/dev/null || true)"
  if [ -n "$machine_id" ]; then
    fly machine start "$machine_id" --app "$APP" >/dev/null
  else
    echo "No machine found to start. Has the app been deployed?"
    soft_exit
  fi
  # Give the VM a moment to accept SSH.
  sleep 8
fi

# ── 3. Dump the environment over SSH ───────────────────────────────

echo "Pulling environment from Fly app \"$APP\"..."
raw="$(fly ssh console --app "$APP" -C "printenv" 2>/dev/null)" || {
  echo "Failed to read the environment over SSH. Try:"
  echo "  fly status --app $APP"
  soft_exit
}

# ── 4. Merge the allowlisted vars into .env.local ──────────────────
#
# Default: only add vars that aren't already in the file.
# --force:  also replace the managed vars with their current Fly value.
# Either way, any other lines in the file (local overrides, extra keys,
# comments) are preserved untouched.

append=()          # "KEY=value" lines to add at the end
strip=()           # keys whose existing line we're replacing (--force)
added=(); updated=(); kept=(); missing=()

for key in "${KEYS[@]}"; do
  line="$(grep -E "^${key}=" <<<"$raw" | head -1 || true)"
  if [ -z "$line" ]; then
    missing+=("$key")
  elif [ -f "$ENV_FILE" ] && grep -qE "^${key}=" "$ENV_FILE"; then
    if grep -qE "^${key}=.*#[[:space:]]*keep[[:space:]]*$" "$ENV_FILE"; then
      # Explicit local override — never refreshed, even under --force/--dev.
      kept+=("$key")
    elif [ "$force" = true ]; then
      append+=("$line"); strip+=("$key"); updated+=("$key")
    else
      kept+=("$key")
    fi
  else
    append+=("$line"); added+=("$key")
  fi
done

tmp="$(mktemp)"
if [ -f "$ENV_FILE" ]; then
  if [ ${#strip[@]} -gt 0 ]; then
    pat="$(printf '%s\n' "${strip[@]}" | paste -sd'|' -)"
    grep -vE "^(${pat})=" "$ENV_FILE" > "$tmp" || true
  else
    cp "$ENV_FILE" "$tmp"
  fi
else
  {
    echo "# Pulled from Fly.io app \"$APP\" by scripts/env-pull.sh"
    echo "# Production secrets — do not commit (.env*.local is gitignored)."
  } > "$tmp"
fi

# Guard against an existing file with no trailing newline.
if [ -s "$tmp" ] && [ -n "$(tail -c1 "$tmp")" ]; then
  echo >> "$tmp"
fi

if [ ${#append[@]} -gt 0 ]; then
  for line in "${append[@]}"; do
    echo "$line" >> "$tmp"
  done
fi

mv "$tmp" "$ENV_FILE"

echo "Merged into $ENV_FILE: ${#added[@]} added, ${#updated[@]} updated, ${#kept[@]} already present."
[ ${#added[@]}   -gt 0 ] && echo "  added:   ${added[*]}"
[ ${#updated[@]} -gt 0 ] && echo "  updated: ${updated[*]}"
if [ ${#kept[@]} -gt 0 ]; then
  if [ "$force" = true ]; then
    echo "  kept:    ${kept[*]}  (marked '# keep' — local override preserved)"
  else
    echo "  kept:    ${kept[*]}  (re-run with --force to refresh these)"
  fi
fi

if [ ${#missing[@]} -gt 0 ]; then
  echo ""
  echo "Warning: not found in the Fly environment: ${missing[*]}"
  echo "Set them with: fly secrets set ${missing[0]}=... --app $APP"
fi
