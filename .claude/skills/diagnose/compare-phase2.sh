#!/usr/bin/env bash
# Run the analysis (Phase 2) of two checkouts on the same made-up note sets and
# count the rows that come out different. For a change that should not alter
# results: no production data is needed. SKILL.md, *Compare two versions of the
# analysis on made-up sets*.
#
#   .claude/skills/diagnose/compare-phase2.sh <old checkout> [seed ...]
#
# The old checkout needs `pnpm install` and a build of packages/*. Starts two
# throwaway databases and stops them again. Six rounds per seed (80 sets, about
# 2,000 pages): first run, four rounds of member edits, and one more run.
set -euo pipefail
old=$(cd "${1:?usage: compare-phase2.sh <old checkout> [seed ...]}" && pwd); shift
new=$(cd "$(dirname "$0")/../../.." && pwd)
here="$new/.claude/skills/diagnose"
[ $# -gt 0 ] || set -- 7 11 23
out=$(mktemp -d "${TMPDIR:-/tmp}/compare-phase2.XXXXXX")
pids=()
trap 'kill -INT "${pids[@]}" 2>/dev/null || true' EXIT
export DEFAULT_STORAGE_MODE=local

for w in old new; do
  (cd "${!w}/apps/web" && exec node --import tsx scripts/dev-db.mts) > "$out/$w.db" 2>&1 &
  pids+=($!)
done
for w in old new; do
  for _ in $(seq 60); do grep -q '^DATABASE_URL=' "$out/$w.db" && break; sleep 1; done
  grep -q '^DATABASE_URL=' "$out/$w.db" || { cat "$out/$w.db" >&2; exit 1; }
done
url() { sed -n 's/^DATABASE_URL=//p' "$out/$1.db"; }

# Every column the analysis writes. The scan-only voices have no order of their own.
dump() {
  psql "$1" -At -F'|' -c "select id, sort_order, duplicate_of_id, ignored_at is not null, ignored_source, page_category, page_category_source, voice_unassigned_at, assigned_instrument, assigned_instrument_source, page_approved_at, rescan_requested_at, handed_over_to_id, clean_analysis from files order by id"
  psql "$1" -At -F'|' -c "select id, title, composer, arranger, lyricist, recording_artist, cover_file_id, pipeline_status, review_reason, split_suggestion is not null, voice_summary, (select jsonb_agg(e order by e::text) from jsonb_array_elements(case when jsonb_typeof(expected_instruments) = 'array' then expected_instruments end) e), metadata from note_sets order by id"
}
one() { # <old|new> <sets|marks|again> <seed>
  local DATABASE_URL root="${!1}"
  DATABASE_URL=$(url "$1"); export DATABASE_URL
  [ "$2" = again ] || node "$here/made-up-sets.mjs" "$2" "$3"
  (cd "$root" && npx tsx --tsconfig apps/web/tsconfig.json "$here/rehearse-reanalyze.mts" run "$out/$1.json" --root "$root")
  dump "$DATABASE_URL" > "$out/$1.txt"
}
round() {
  one old "$@" > "$out/old.log" 2>&1 & local a=$!
  one new "$@" > "$out/new.log" 2>&1 & local b=$!
  wait $a || { cat "$out/old.log" >&2; exit 1; }
  wait $b || { cat "$out/new.log" >&2; exit 1; }
  local n; n=$(diff "$out/old.txt" "$out/new.txt" | grep -c '^<' || true)
  echo "$1 $2: $(wc -l < "$out/new.txt" | tr -d ' ') rows, $n differ; $(tail -1 "$out/new.log")"
  [ "$n" = 0 ] || { cp "$out/old.txt" "$out/$1-$2.old.txt"; cp "$out/new.txt" "$out/$1-$2.new.txt"; bad=1; }
}
bad=0
for seed in "$@"; do
  echo "seed $seed"
  for w in old new; do psql "$(url $w)" -qc "truncate note_sets, files, stage_runs cascade" 2>/dev/null; done
  round sets "$seed"
  for r in 1 2 3 4; do round marks "$r"; done
  round again 0
done
[ $bad = 0 ] && echo "no difference" || echo "differences: diff the *.old.txt and *.new.txt files in $out"
exit $bad
