#!/usr/bin/env bash
# Read-only PromQL query against Fly's managed Prometheus for the notegruva app.
#
#   .claude/skills/diagnose/fly-metrics.sh "<promql>" [start] [end] [step]
#   start/end: RFC3339 UTC (default: last hour), step: seconds (default 60)
#
# Prints one line per series: its labels, then time=value for every non-zero point.
# Auth: `fly auth token` (the logged-in user); org slug is `personal`.
# Useful metrics: fly_app_concurrency (open connections per machine; the worker
# service is raw TCP, so this is connections, not requests),
# fly_app_http_responses_count (web only, the worker service has no http handler).
set -euo pipefail
query="${1:?usage: fly-metrics.sh \"<promql>\" [start] [end] [step]}"
end="${3:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
start="${2:-$(date -u -v-1H +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%SZ)}"
step="${4:-60}"
token="$(fly auth token 2>/dev/null)"
curl -sG "https://api.fly.io/prometheus/personal/api/v1/query_range" \
  -H "Authorization: FlyV1 $token" \
  --data-urlencode "query=$query" --data-urlencode "start=$start" \
  --data-urlencode "end=$end" --data-urlencode "step=$step" |
python3 -I -c '
import json, sys, datetime
raw = sys.stdin.read()
try:
    d = json.loads(raw)
except ValueError:
    sys.exit(f"not JSON (bad token? try `fly auth login`): {raw[:200]}")
if d.get("status") != "success": sys.exit(f"query failed: {d}")
for s in d["data"]["result"]:
    pts = [(datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%H:%M"), float(v)) for t, v in s["values"] if float(v) != 0]
    if pts: print(s["metric"], " ".join(f"{t}={v:g}" for t, v in pts))
'
