#!/usr/bin/env bash
# Replay the analyze heuristic over every done prod set twice, with HEAD's code
# and with your working tree, and diff the two. Proves a parser / analyze change
# on all of prod at once: only the pages you meant to fix should differ.
#
#   .claude/skills/diagnose/replay-sweep.sh <outdir> [replay-analyze flags, e.g. --split]
#
# Writes <outdir>/before/<id>.txt (HEAD) and <outdir>/after/<id>.txt (working
# tree), then prints `diff -r`. Run from anywhere in the repo; needs
# apps/web/.env.local (`pnpm env:pull --dev`).
#
# HEAD runs from a copy of packages/ in <outdir>/head, so your files are never
# touched and other work can go on. Both passes run at once, JOBS (4) sets at a
# time each: 141 sets took 53 s on 2026-12-23. Give an <outdir> outside the repo.
set -uo pipefail
shopt -s nullglob

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <outdir> [replay-analyze flags]" >&2
  exit 2
fi
out="$(mkdir -p "$1" && cd "$1" && pwd)"
shift
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
skill=.claude/skills/diagnose
head="$out/head"
cd "$root" || exit 1

rm -rf "$head" "$out/before" "$out/after"
mkdir -p "$head/$skill" "$head/apps/web" "$out/before" "$out/after"
trap 'rm -rf "$head"' EXIT
git archive HEAD packages package.json tsconfig.base.json | tar x -C "$head" || exit 1
cp "$skill"/*.* "$head/$skill/"
ln -s "$root/node_modules" "$head/node_modules"
ln -s "$root/apps/web/.env.local" "$head/apps/web/.env.local"

# Outside packages come from here, our own packages from the copy.
for modules in packages/*/node_modules; do
  to="$head/$modules"
  mkdir -p "$to/@notegruva"
  for entry in "$modules"/* "$modules/.bin"; do
    [[ "$(basename "$entry")" == "@notegruva" ]] || ln -s "$root/$entry" "$to/"
  done
  for dep in "$modules"/@notegruva/*; do ln -s "$head/packages/$(basename "$dep")" "$to/@notegruva/"; done
done

# Core runs from source in the replay; its dependencies need dist/. One that did
# not change has the same dist/ as here.
for dir in packages/*/; do
  p="$(basename "$dir")"
  [[ "$p" == core || "$p" == cli ]] && continue
  if [[ -z "$(git status --porcelain -- "packages/$p")" && -d "packages/$p/dist" ]]; then
    cp -R "packages/$p/dist" "$head/packages/$p/dist"
  else
    pnpm --filter "@notegruva/$p" build >/dev/null 2>&1 || { echo "build of $p failed" >&2; exit 1; }
    (cd "$head/packages/$p" && ./node_modules/.bin/tsc) || { echo "build of HEAD's $p failed" >&2; exit 1; }
  fi
done

ids="$("$skill/prod-sql.sh" --csv "select id from note_sets where pipeline_status = 'done' order by created_at" | tail -n +2)"
[[ -n "$ids" ]] || { echo "no sets read from the database" >&2; exit 1; }

sweep() {
  local from="$1" dir="$2"; shift 2
  cd "$from" || return 1
  echo "$ids" | OUT="$dir" SCRIPT="$skill/replay-analyze.mts" xargs -P "${JOBS:-4}" -I{} sh -c '
    id="$1"; shift
    npx tsx "$SCRIPT" "$id" "$@" > "$OUT/$id.txt" 2>&1 || echo "  failed: $OUT/$id.txt"' sh {} "$@"
}
echo "== $(echo "$ids" | wc -l | tr -d ' ') sets, before (HEAD) and after (working tree)"
(sweep "$head" "$out/before" "$@") &
(sweep "$root" "$out/after" "$@") &
wait

echo "== diff"
diff -r "$out/before" "$out/after" && echo "no differences"
exit 0
