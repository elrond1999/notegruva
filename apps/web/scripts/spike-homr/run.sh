#!/bin/bash
# Spike: what does homr (an open-source music reader, AGPL) get right on our pages?
# Reads key, clef, time signature and bars per part, and prints totals only.
#
# homr prints the notes it reads to the terminal. This script sends all of its
# output to <dir>/logs. Do not print those logs or the .musicxml files in an agent
# session: they hold the notes of a licensed page (see .claude/skills/omr-docs).
#
# Usage, from apps/web:
#   scripts/spike-homr/run.sh <dir> [expected bar count]
# <dir>/pages/ holds one cleaned page per part as <name>.png. To fill it from a set:
#   .claude/skills/diagnose/prod-sql.sh --csv "select sort_order, cleaned_blob_url,
#     assigned_instrument->>'name', assigned_instrument->>'voice' from files where
#     note_set_id = '<id>' and page_category = 'instrument' and duplicate_of_id is null
#     and ignored_at is null order by sort_order"
#   then curl each URL to <dir>/pages/<sort_order>-<instrument>-<voice>.png
# Needs uv (https://docs.astral.sh/uv/). The first run downloads homr and its models.
set -euo pipefail
dir="$(cd "$1" && pwd)"
truth="${2:-}"
here="$(cd "$(dirname "$0")" && pwd)"
jobs="${HOMR_JOBS:-3}"
mkdir -p "$dir/crops" "$dir/logs"

homr_one() {
  local png="$1" log="$2"
  [ -f "${png%.png}.musicxml" ] && return 0
  uvx --python 3.11 --from 'homr[cpu]' homr --no-title "$png" > "$log" 2>&1 || true
  rm -f "${png%.png}_teaser.png"
}
export -f homr_one

# 1. Staves and bars per line from our own pixel detector (the director-score spike).
npx tsx "$here/../spike-director-score/try-detect.mts" "$dir"/pages/*.png > "$dir/pixel-bars.txt"
rm -f "$dir"/pages/*.overlay.png

# 2. Short staves get their own image: homr misreads two staves that share a row
#    (the "To Coda" end and the coda on the last row of a Hal Leonard part).
npx tsx "$here/crop-short-staves.mts" "$dir/crops" "$dir"/pages/*.png > "$dir/crops.txt"

# 3. homr on every page and every crop.
start=$(date +%s)
find "$dir/pages" "$dir/crops" -name '*.png' -print0 |
  xargs -0 -P "$jobs" -I{} bash -c 'homr_one "$1" "$2/logs/$(basename "$1" .png).log"' _ {} "$dir"
echo "homr: $(( $(date +%s) - start )) s for $(ls "$dir"/pages/*.png | wc -l | tr -d ' ') pages, $jobs at a time"

# 4. Totals.
python3 -I "$here/report.py" "$dir" $truth
