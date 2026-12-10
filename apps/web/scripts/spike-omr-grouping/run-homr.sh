#!/bin/bash
# Spike: run homr (an open-source music reader, AGPL) on many pages, to test the
# music itself as a grouping signal (docs/ideas/grouping-by-music.md).
#
# Usage:
#   scripts/spike-omr-grouping/run-homr.sh <dir> <order file> [jobs]
# <dir>/pages/<id>.png are cleaned pages, <order file> lists one id per line.
# Writes <dir>/xml/<id>.musicxml, <dir>/staffs/<id>.txt (one row per staff: class,
# x center, y center, width, height, as shares of the page) and <dir>/failed.txt
# ("<id> <reason>" for pages homr could not read). Safe to run again: pages that
# have a result or a line in failed.txt are skipped.
#
# homr prints the notes it reads to the terminal. All of its output goes to
# <dir>/logs. Do not print those logs or the .musicxml files in an agent session:
# they hold the notes of a licensed page (see .claude/skills/omr-docs).
#
# One homr process per folder of 12 pages (several image files in one call would be
# merged into one MusicXML), each held to ORT_THREADS threads (default 2) by
# ortcap/sitecustomize.py. Without that cap, processes fight over the cores.
# Five jobs gave about 20 pages a minute on an M2 Max.
# Needs uv (https://docs.astral.sh/uv/). The first run downloads homr and its models.
set -uo pipefail
dir="$(cd "$1" && pwd)"; order="$2"; jobs="${3:-5}"
here="$(cd "$(dirname "$0")" && pwd)"
tag="$(basename "$order" .txt)"
mkdir -p "$dir/xml" "$dir/staffs" "$dir/logs" "$dir/chunks"
n=0; c=0; chunk=""
while read -r id; do
  [ -f "$dir/xml/$id.musicxml" ] && continue
  grep -q "^$id " "$dir/failed.txt" 2>/dev/null && continue
  [ -f "$dir/pages/$id.png" ] || continue
  if [ $((n % 12)) -eq 0 ]; then c=$((c+1)); chunk="$dir/chunks/$tag-$(printf %03d $c)"; mkdir -p "$chunk"; fi
  ln -f "$dir/pages/$id.png" "$chunk/$id.png"; n=$((n+1))
done < "$order"
echo "$(date +%T) $n pages in $c chunks, $jobs at a time"

one() {
  local chunk="$1" dir="$2" here="$3" name
  name="$(basename "$chunk")"
  ORT_THREADS="${ORT_THREADS:-2}" OMP_NUM_THREADS="${ORT_THREADS:-2}" PYTHONPATH="$here/ortcap" \
    uvx --python 3.11 --from 'homr[cpu]' homr --no-title --write-staff-positions "$chunk" > "$dir/logs/$name.log" 2>&1
  rm -f "$chunk"/*_teaser.png
  for f in "$chunk"/*.musicxml; do [ -f "$f" ] && mv "$f" "$dir/xml/"; done
  for f in "$chunk"/*.txt; do [ -f "$f" ] && mv "$f" "$dir/staffs/"; done
  grep -h "An error occurred while processing" "$dir/logs/$name.log" \
    | sed -E 's|.*processing .*/([^/]+)\.png: (.*)|\1 \2|' >> "$dir/failed.txt"
  rm -rf "$chunk"
  echo "$(date +%T) $name done, xml total $(ls "$dir/xml" | wc -l | tr -d ' ')"
}
export -f one
ls -d "$dir/chunks/$tag-"* 2>/dev/null | xargs -P "$jobs" -I{} bash -c 'one "$1" "$2" "$3"' _ {} "$dir" "$here"
echo "$(date +%T) finished $tag"
