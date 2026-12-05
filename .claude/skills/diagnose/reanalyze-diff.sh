#!/bin/bash
# Prove what a production re-analysis changed, set by set.
#
#   .claude/skills/diagnose/reanalyze-diff.sh snapshot <dir> <noteSetId>...   # before the reset
#   .claude/skills/diagnose/reanalyze-diff.sh diff     <dir> <noteSetId>...   # after the run is done
#
# `snapshot` saves, per set, every page's category, voice and duplicate link
# plus the set's voice_summary and split_suggestion flag into <dir>. `diff`
# reads the same now and prints: how many pages changed category (counted per
# "old -> new" pair), every other page change (voice, duplicate), and the
# voice_summary before and after. Read-only (through prod-sql.sh).
# Written 2026-11-17 for the re-analysis after PR 216 (score pages).
set -euo pipefail
# ids hold "-" and "_": sort and join must collate the same way.
export LC_ALL=C
here=$(cd "$(dirname "$0")" && pwd)
sql="$here/prod-sql.sh"
mode=${1:?usage: reanalyze-diff.sh snapshot|diff <dir> <noteSetId>...}
dir=${2:?missing <dir>}
shift 2
mkdir -p "$dir"

pages() {
  "$sql" "select id||'|'||coalesce(page_category::text,'-')||'|'||coalesce(assigned_instrument->>'name','')||'|'||coalesce(assigned_instrument->>'voice','')||'|'||coalesce(duplicate_of_id,'') from files where note_set_id='$1'" |
    { grep '|' || true; } | sed 's/^ *//;s/ *$//' | sort
}
summary() {
  "$sql" "select coalesce(voice_summary::text,'null')||' split='||(split_suggestion is not null)::text from note_sets where id='$1'" | sed -n 3p | sed 's/^ *//'
}

for id in "$@"; do
  [[ $id =~ ^[A-Za-z0-9_-]+$ ]] || { echo "bad id: $id" >&2; exit 1; }
  if [ "$mode" = snapshot ]; then
    pages "$id" > "$dir/$id.pages"
    summary "$id" > "$dir/$id.summary"
    echo "$id: $(wc -l < "$dir/$id.pages" | tr -d ' ') pages saved"
    continue
  fi
  [ -f "$dir/$id.pages" ] || { echo "$id: no snapshot in $dir" >&2; continue; }
  now=$(mktemp)
  pages "$id" > "$now"
  echo "== $id"
  echo "category changes: $(join -t'|' "$dir/$id.pages" "$now" | awk -F'|' '$2!=$6 {print $2" -> "$6}' | sort | uniq -c | tr -s ' ' | paste -sd, -)"
  echo "other page changes (id | before: cat inst voice dup | now: cat inst voice dup):"
  join -t'|' "$dir/$id.pages" "$now" | awk -F'|' '($3!=$7 || $4!=$8 || $5!=$9) {print "  "$0}'
  echo "pages only before: $(join -t'|' -v1 "$dir/$id.pages" "$now" | wc -l | tr -d ' '), only now: $(join -t'|' -v2 "$dir/$id.pages" "$now" | wc -l | tr -d ' ')"
  echo "before: $(cat "$dir/$id.summary")"
  echo "now:    $(summary "$id")"
  rm -f "$now"
done
