#!/usr/bin/env bash
# Follow production deploys as a visitor would: ask the app for /api/health once
# a second until each "Fly Deploy" run ends, then say how the run went, how many
# requests failed or were slow, and which machines there are. Reads only.
#
#   .claude/skills/dev-env/watch-deploy.sh            # every run that is queued or running
#   .claude/skills/dev-env/watch-deploy.sh <run id>...
#
# Start it right after the merge, in the background: a deploy takes about 7
# minutes, and a second one waits for the first. Exit 1 when a run failed or a
# request got no 200.
set -euo pipefail
url=${URL:-https://app.notegruva.no/api/health}
slow=${SLOW:-1.5}

runs=("$@")
if [ $# -eq 0 ]; then
  while read -r id; do runs+=("$id"); done < <(
    gh run list --workflow fly-deploy.yml --limit 10 --json databaseId,status \
      --jq 'reverse | .[] | select(.status != "completed") | .databaseId'
  )
fi
[ ${#runs[@]} -gt 0 ] || { echo "No deploy is queued or running."; exit 0; }

dir=$(mktemp -d "${TMPDIR:-/tmp}/watch-deploy.XXXXXX")
failed=0
for run in "${runs[@]}"; do
  log="$dir/$run.tsv"
  while :; do
    for _ in $(seq 20); do
      at=$(date -u +%H:%M:%S)
      # No answer at all is "000", with the time it took to give up.
      answer=$(curl -s -o /dev/null -m 40 -w '%{http_code}\t%{time_total}' "$url" || true)
      printf '%s\t%s\n' "$at" "$answer" >> "$log"
      sleep 1
    done
    state=$(gh run view "$run" --json status --jq .status 2>/dev/null || true)
    [ "$state" != completed ] || break
  done
  result=$(gh run view "$run" --json conclusion,headSha --jq '.conclusion + " (" + .headSha[0:8] + ")"')
  echo "run $run: $result"
  case "$result" in success*) ;; *) failed=1 ;; esac
  awk -F'\t' -v slow="$slow" '
    $2 != 200 { bad++; print "  " $1 " UTC: " $2 " after " $3 " s" }
    $3 + 0 > slow { late++ }
    $3 + 0 > max { max = $3 + 0; at = $1 }
    END {
      printf "  %d requests, %d without a 200, %d over %s s, slowest %.2f s at %s UTC\n", NR, bad, late, slow, max, at
      exit (bad > 0)
    }' "$log" || failed=1
done

echo "machines (group, state, release):"
fly machines list -a notegruva --json |
  jq -r '.[] | [.config.metadata.fly_process_group, .state, .config.metadata.fly_release_version] | @tsv' |
  sort | uniq -c
exit $failed
