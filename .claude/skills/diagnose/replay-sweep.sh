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
# The HEAD pass checks out HEAD's version of every changed tracked file under
# packages/, rebuilds the changed packages (core imports @notegruva/parser and
# the other leaves from their dist/), and puts your versions back from a tar
# afterwards, also on error or Ctrl-C. No git stash: the stash is shared with
# every worktree and other sessions. Do not edit packages/ while it runs. New
# untracked files stay in place for both passes.
set -uo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <outdir> [replay-analyze flags]" >&2
  exit 2
fi
out="$(mkdir -p "$1" && cd "$1" && pwd)"
shift
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
here="$root/.claude/skills/diagnose"
cd "$root"

# A deleted file cannot go into the backup tar, and the HEAD checkout would
# bring it back for good, so refuse instead of guessing.
deleted="$(git diff --name-only --diff-filter=D HEAD -- packages)"
if [[ -n "$deleted" ]]; then
  echo "replay-sweep: files deleted under packages/, commit or restore them first:" >&2
  echo "$deleted" >&2
  exit 1
fi
changed=()
while IFS= read -r f; do changed+=("$f"); done < <(git diff --name-only HEAD -- packages)
pkgs=()
for f in ${changed[@]+"${changed[@]}"}; do
  p="$(echo "$f" | cut -d/ -f2)"
  # Core runs from source in the replay; only its dependencies need dist/.
  [[ "$p" == "core" ]] && continue
  [[ " ${pkgs[*]-} " == *" $p "* ]] || pkgs+=("$p")
done

build() {
  for p in ${pkgs[@]+"${pkgs[@]}"}; do
    pnpm --filter "@notegruva/$p" build >/dev/null 2>&1 || { echo "build of $p failed" >&2; return 1; }
  done
}

sweep() {
  local dir="$1"; shift
  mkdir -p "$dir"
  local ids
  ids=$("$here/prod-sql.sh" --csv "select id from note_sets where pipeline_status = 'done' order by created_at" | tail -n +2)
  for id in $ids; do
    npx tsx "$here/replay-analyze.mts" "$id" "$@" > "$dir/$id.txt" 2>&1
    echo "  $id exit $?"
  done
}

backup="$out/working-tree.tar"
if [[ ${#changed[@]} -gt 0 ]]; then
  # Never check out HEAD without a backup of the working tree.
  tar cf "$backup" "${changed[@]}" || { echo "replay-sweep: backup failed, nothing changed" >&2; exit 1; }
  restore() { tar xf "$backup"; build; echo "restored working tree"; }
  trap restore EXIT
  git checkout HEAD -- "${changed[@]}" || exit 1
  build || exit 1
fi
echo "== before (HEAD)"
sweep "$out/before" "$@"
if [[ ${#changed[@]} -gt 0 ]]; then
  restore
  trap - EXIT
fi
echo "== after (working tree)"
sweep "$out/after" "$@"

echo "== diff"
diff -r "$out/before" "$out/after" && echo "no differences"
exit 0
