#!/usr/bin/env bash
# Fail when a worker or sync machine has been running longer than the app would
# ever keep it.
#
# Workers stop themselves after 2 min idle and at the latest after 4.5 h
# (apps/web/src/lib/worker-loop.ts); the sync machine stops itself when its
# queue is empty. Fly's auto-stop does not watch either, so if that code breaks,
# a performance-4x worker runs and costs money until someone notices. This check
# does not depend on the app: run on a schedule, its failure is the alert.
# The OMR machine (app notegruva-omr, group `omr`) stops itself the same way
# (apps/omr/service.py: 2 min idle, 4 h at the latest).
# `web` is left out: Fly's auto-stop stops it, and it may serve users all day.
#
# Usage: fly-long-running.sh <app> <max hours>
set -euo pipefail

app="$1"
max_hours="$2"

machines="$(flyctl machines list -a "$app" --json)"
now="$(date +%s)"

# How long each started worker/sync machine has run: since its latest `start`
# event, or since it last changed state when the event list no longer has one.
running="$(jq -r --argjson now "$now" '
  .[]
  | select(.state == "started")
  | select(.config.metadata.fly_process_group == "worker" or .config.metadata.fly_process_group == "sync" or .config.metadata.fly_process_group == "omr")
  | ([.events[]? | select(.type == "start") | .timestamp] | max) as $start_ms
  | (if $start_ms then ($start_ms / 1000 | floor)
     else (.updated_at | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) end) as $start
  | "\($now - $start) \(.config.metadata.fly_process_group) \(.id)"
' <<<"$machines")"

limit=$((max_hours * 3600))
too_long=""
while read -r seconds group id; do
  [ -z "${seconds:-}" ] && continue
  hours="$(awk -v s="$seconds" 'BEGIN { printf "%.1f", s / 3600 }')"
  echo "$group $id running $hours h"
  if [ "$seconds" -gt "$limit" ]; then
    too_long="$too_long $group/$id (${hours} h)"
  fi
done <<<"$running"

if [ -n "$too_long" ]; then
  echo "::error::Machines running longer than $max_hours h:$too_long. Workers and the sync machine should stop themselves; this costs money. Stop them with 'fly machine stop <id> -a $app' and look in Sentry and 'fly logs' for why they did not (docs/spec.md, Cost alerts)."
  exit 1
fi
echo "ok: no worker or sync machine of $app running longer than $max_hours h"
