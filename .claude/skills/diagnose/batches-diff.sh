#!/usr/bin/env bash
# Sort every past upload again with HEAD's parser and grouping and with your
# working tree, and diff the two. Run it for a parser change too: page credits,
# titles and types all feed the sorting, and replay-sweep.sh does not show that.
#
#   .claude/skills/diagnose/batches-diff.sh <outdir>
#
# Exports the stored OCR once into <outdir> (about 50 MB, read only, reused on
# the next run; delete pages.csv for a fresh one). Give an <outdir> outside the
# repo. HEAD runs from a copy in <outdir>/head, so your files are not touched.
# Builds parser and core in the working tree first.
set -euo pipefail
shopt -s nullglob

[[ $# -eq 1 ]] || { echo "usage: $0 <outdir>" >&2; exit 2; }
out="$(mkdir -p "$1" && cd "$1" && pwd)"
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
skill=.claude/skills/diagnose
head="$out/head"
cd "$root"

query() { npx tsx "$skill/ocr-census.mts" sql | awk -v n="-- $1" 'index($0, n) == 1 {p=1; next} /^-- /{p=0} p' | sed 's/;[[:space:]]*$//'; }
[[ -s "$out/pages.csv" ]] || "$skill/prod-sql.sh" --csv "$(query pages)" > "$out/pages.csv"
[[ -s "$out/batch-pages.csv" ]] || "$skill/prod-sql.sh" --csv "$(query batches)" > "$out/batch-pages.csv"
pnpm --filter "@notegruva/core..." build > "$out/build.txt" 2>&1 || { tail -20 "$out/build.txt" >&2; exit 1; }

rm -rf "$head" && mkdir -p "$head"
trap 'rm -rf "$head"' EXIT
git archive HEAD packages apps/web/src apps/web/package.json package.json tsconfig.base.json "$skill" | tar x -C "$head"
ln -s "$root/node_modules" "$head/node_modules"
ln -s "$root/apps/web/node_modules" "$head/apps/web/node_modules"
# Third-party packages are linked, our own point at the copy.
for p in packages/*; do
  [[ -d "$p/node_modules" ]] || continue
  mkdir -p "$head/$p/node_modules/@notegruva"
  for l in "$p"/node_modules/*; do
    [[ "$(basename "$l")" == @notegruva ]] || ln -s "$root/$l" "$head/$p/node_modules/"
  done
  for d in "$p"/node_modules/@notegruva/*; do
    ln -s "$head/packages/$(basename "$d")" "$head/$p/node_modules/@notegruva/"
  done
  if [[ -d "$p/dist" ]]; then cp -R "$p/dist" "$head/$p/dist"; fi
done
# The copied dist is the working tree's: build HEAD's parser over it.
(cd "$head/packages/parser" && rm -rf dist && "$root/packages/parser/node_modules/.bin/tsc")

census() { npx tsx "$skill/ocr-census.mts" batches "$out/pages.csv" "$out/batch-pages.csv"; }
(cd "$head" && census > "$out/before.txt") & before=$!
census > "$out/after.txt" & after=$!
wait "$before"; wait "$after"
diff "$out/before.txt" "$out/after.txt" || true
