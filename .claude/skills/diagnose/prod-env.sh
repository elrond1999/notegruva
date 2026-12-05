#!/usr/bin/env bash
# Print the env values a production machine really runs with (fly.toml [env]
# merged with Fly secrets; a secret wins over [env] of the same name).
#
#   .claude/skills/diagnose/prod-env.sh [--group web|worker|sync | --machine <id>] VAR [VAR ...]
#
# Default group is web. Picks the first *started* machine of the group, since
# `fly ssh` cannot reach a stopped one. Read-only: it only runs `printenv`.
#
# Only config names are allowed. Anything that looks like a credential (KEY,
# SECRET, TOKEN, PASSWORD, DSN, URL, AWS, DATABASE, ...) is refused, so this can
# be allowed without a prompt (.claude/settings.json).
set -euo pipefail

app="notegruva"
group="web"
machine=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --group) group="$2"; shift 2 ;;
    --machine) machine="$2"; shift 2 ;;
    --) shift; break ;;
    -*) echo "prod-env: unknown flag $1" >&2; exit 2 ;;
    *) break ;;
  esac
done
if [[ $# -eq 0 ]]; then
  echo "usage: $0 [--group web|worker|sync | --machine <id>] VAR [VAR ...]" >&2
  exit 2
fi

for name in "$@"; do
  if [[ ! "$name" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
    echo "prod-env: '$name' is not an env var name" >&2
    exit 2
  fi
  if [[ "$name" =~ (KEY|SECRET|TOKEN|PASSWORD|PASS|PWD|DSN|URL|URI|AWS|DATABASE|CREDENTIAL|COOKIE|AUTH|PRIVATE|CERT|SESSION) ]]; then
    echo "prod-env: refusing '$name': it may hold a credential" >&2
    exit 2
  fi
done
if [[ -n "$machine" && ! "$machine" =~ ^[0-9a-f]+$ ]]; then
  echo "prod-env: '$machine' is not a machine id" >&2
  exit 2
fi
if [[ ! "$group" =~ ^[a-z]+$ ]]; then
  echo "prod-env: '$group' is not a process group" >&2
  exit 2
fi

if [[ -z "$machine" ]]; then
  machine="$(fly machine list -a "$app" --json |
    jq -r --arg g "$group" '[.[] | select(.config.metadata.fly_process_group == $g and .state == "started")][0].id // empty')"
  if [[ -z "$machine" ]]; then
    echo "prod-env: no started '$group' machine (fly ssh needs a running one)" >&2
    exit 1
  fi
fi

echo "# machine $machine" >&2
# printenv prints only the names that are set; show each name with its value.
cmd="sh -c 'for v in $*; do printf \"%s=%s\\n\" \"\$v\" \"\$(printenv \$v || echo \"<unset>\")\"; done'"
fly ssh console -a "$app" --machine "$machine" -C "$cmd" 2>&1 | tr -d '\r' | grep -E '^[A-Z][A-Z0-9_]*='
