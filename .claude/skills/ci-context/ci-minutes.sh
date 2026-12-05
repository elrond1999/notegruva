#!/usr/bin/env bash
# Billed GitHub Actions minutes per workflow and job, from the run history.
# Usage: ci-minutes.sh [number of runs, default 200] [--steps "<job name prefix>"]
# Needs `gh` (logged in) and `jq`. Run from inside the repo. Read-only.
set -euo pipefail
limit=200; steps=""
while [ $# -gt 0 ]; do
  case "$1" in
    --steps) steps=$2; shift 2 ;;
    *) limit=$1; shift ;;
  esac
done
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
gh run list --limit "$limit" --json databaseId,event,conclusion,createdAt > "$tmp/runs.json"
# Runs that failed at once because the minutes were used up have no real jobs.
for id in $(jq -r '.[] | select(.conclusion=="success" or .conclusion=="cancelled") | .databaseId' "$tmp/runs.json"); do
  ev=$(jq -r --argjson id "$id" '.[] | select(.databaseId==$id) | .event' "$tmp/runs.json")
  gh api "repos/{owner}/{repo}/actions/runs/$id/jobs?per_page=100" \
    --jq ".jobs[] | select(.started_at and .completed_at) | {ev:\"$ev\", wf:.workflow_name, name, s:.started_at, e:.completed_at, steps:[.steps[] | select(.conclusion==\"success\") | {n:.name, s:.started_at, e:.completed_at}]}" \
    >> "$tmp/jobs.jsonl"
done
echo "Runs read: $(jq length "$tmp/runs.json"), from $(jq -r 'map(.createdAt)|min' "$tmp/runs.json") (only successful and cancelled runs are counted)"
if [ -n "$steps" ]; then
  jq -s -r --arg p "$steps" '[.[] | select(.name|startswith($p)) | .steps[] | {n, sec:((.e|fromdate)-(.s|fromdate))}]
    | group_by(.n) | sort_by(-(map(.sec)|add))[]
    | "\(map(.sec)|add/60|floor) min total, avg \(map(.sec)|add/length|floor)s, ran \(length)x: \(.[0].n)"' "$tmp/jobs.jsonl"
else
  # GitHub bills each job rounded up to a whole minute.
  jq -s -r 'map(. + {sec:((.e|fromdate)-(.s|fromdate))}) | group_by(.wf+"/"+.ev+"/"+(.name|sub(" \\(.*";"")))
    | sort_by(-(map(.sec/60|ceil)|add))[]
    | "\(map(.sec/60|ceil)|add) billed min, \(length) jobs, avg \(map(.sec)|add/length|floor)s: \(.[0].wf) / \(.[0].ev) / \(.[0].name|sub(" \\(.*";""))"' "$tmp/jobs.jsonl"
fi
