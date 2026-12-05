#!/usr/bin/env bash
# Print where a GitHub Actions job spent its time: per step, then per vitest file.
# Usage: ci-timings.sh <run-id> <job-id>   (both are in the job URL: /runs/<run>/job/<job>)
set -euo pipefail
run=${1:?run id}; job=${2:?job id}
repo=hakonkrogh/notegruva

echo "== Steps (seconds)"
gh run view "$run" --repo "$repo" --json jobs --jq \
  '.jobs[] | select(.databaseId == '"$job"') | .steps[]
   | select(.completedAt != "0001-01-01T00:00:00Z")
   | "\((.completedAt | fromdate) - (.startedAt | fromdate))\t\(.name)"'

log=$(mktemp)
# `gh api .../logs` refuses the ANSI colours; `gh run view --log` does not.
gh run view --repo "$repo" --log --job "$job" | sed 's/\x1b\[[0-9;]*m//g; s/\^\[\[[0-9;]*m//g' > "$log"

echo "== Packages tested"
grep -o 'Packages to test: @.*' "$log" || true

echo "== Vitest files, slowest first"
cut -f3 "$log" | cut -c30- \
  | grep -E '^ (✓|×|↓) src/.*\.test\.ts' \
  | sed -E 's/.*(src\/[^ ]+) \(([0-9]+) tests?[^)]*\) *([0-9.]+)(m?s).*/\3\4\t\1 (\2 tests)/' \
  | sort -rn | head -20
rm -f "$log"
