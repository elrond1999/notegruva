#!/usr/bin/env bash
# Fail when the Fly app has more machines than it should.
#
# The app wants about 11 (8 worker, 1 sync, 1-2 web). When Fly has no capacity
# to update a machine in place, `flyctl deploy` launches a replacement and only
# destroys the old one at the end, so a deploy that dies halfway leaves both.
# On 2026-10-29/30 that grew the app to 100 machines, the org hit its machine
# limit and every deploy after failed. This check makes a pile-up fail loudly
# on the first deploy instead of days later.
#
# Usage: fly-machine-count.sh <app> <max>
set -euo pipefail

app="$1"
max="$2"

machines="$(flyctl machines list -a "$app" --json)"
count="$(jq length <<<"$machines")"
summary="$(jq -r 'group_by(.config.metadata.fly_process_group) | map("\(.[0].config.metadata.fly_process_group)=\(length)") | join(", ")' <<<"$machines")"

echo "$app has $count machines ($summary), max $max"
if [ "$count" -gt "$max" ]; then
  echo "::error::$app has $count machines ($summary), more than $max. A deploy that stopped halfway left extra machines. Destroy the extra stopped ones (see the dev-env skill, CI section) before deploying again."
  exit 1
fi
