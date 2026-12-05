#!/usr/bin/env bash
# Read-only view of the Neon project behind DATABASE_URL: compute usage this
# billing period and the endpoint's suspend/autoscaling settings.
# Auth: NEON_API_KEY (a Neon personal API key, console → Account → API keys).
# Usage: neon.sh projects | usage [project_id] | endpoints [project_id]
set -euo pipefail

API="https://console.neon.tech/api/v2"

if [[ -z "${NEON_API_KEY:-}" ]]; then
  echo "NEON_API_KEY is not set. Ask the user for a Neon API key (read use only)." >&2
  exit 2
fi

get() {
  curl -fsS -H "Authorization: Bearer $NEON_API_KEY" -H "Accept: application/json" "$API$1"
}

# The project id: the argument, NEON_PROJECT_ID, or the only project on the key.
project_id() {
  if [[ -n "${1:-}" ]]; then echo "$1"; return; fi
  if [[ -n "${NEON_PROJECT_ID:-}" ]]; then echo "$NEON_PROJECT_ID"; return; fi
  local ids
  ids=$(get /projects | jq -r '.projects[].id')
  if [[ $(wc -l <<<"$ids") -ne 1 ]]; then
    echo "More than one project; pass an id (neon.sh projects lists them)." >&2
    exit 2
  fi
  echo "$ids"
}

case "${1:-}" in
  projects)
    get /projects | jq -r '.projects[] | "\(.id)\t\(.name)\t\(.region_id)"'
    ;;
  usage)
    id=$(project_id "${2:-}")
    get "/projects/$id" | jq '.project | {
      name, region_id,
      period: "\(.consumption_period_start) .. \(.consumption_period_end)",
      cu_hours: ((.compute_time_seconds // 0) / 3600 | . * 10 | round / 10),
      active_hours: ((.active_time_seconds // 0) / 3600 | . * 10 | round / 10),
      storage_mb: ((.synthetic_storage_size // 0) / 1048576 | round)
    }'
    ;;
  endpoints)
    id=$(project_id "${2:-}")
    get "/projects/$id/endpoints" | jq '.endpoints[] | {
      id, host, current_state, last_active,
      suspend_timeout_seconds,
      min_cu: .autoscaling_limit_min_cu, max_cu: .autoscaling_limit_max_cu
    }'
    ;;
  *)
    echo "usage: neon.sh projects | usage [project_id] | endpoints [project_id]" >&2
    exit 2
    ;;
esac
