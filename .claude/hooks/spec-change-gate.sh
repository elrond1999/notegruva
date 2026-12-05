#!/usr/bin/env bash
# PreToolUse (Bash) gate: a PR that changes what Notegruva does goes through a
# change folder (docs/changes/README.md), and the spec never disagrees with the
# code on main. The rule lives in CLAUDE.md and the spec-change skill; this
# asks the question at the one moment it cannot be forgotten, `gh pr create`.
#
# It blocks once (exit 2) when the branch:
#   1. changes code and still has an open change folder (not archived),
#   2. archives a change folder without touching use-cases.md or docs/spec/,
#   3. changes code with no change folder at all.
# A script cannot tell a new rule from a bug fix, so every case can be skipped:
# mark HEAD and retry. The block is there to make the choice a conscious one.
set -euo pipefail

input=$(cat)
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
case "$cmd" in
  *"gh pr create"*) ;;
  *) exit 0 ;;
esac

cwd=$(jq -r '.cwd // empty' <<<"$input")
[ -n "$cwd" ] || cwd=$PWD

sha=$(git -C "$cwd" rev-parse HEAD 2>/dev/null) || exit 0
skip_dir="$(git -C "$cwd" rev-parse --path-format=absolute --git-common-dir)/claude-no-spec-change"
[ -f "$skip_dir/$sha" ] && exit 0

base=$(git -C "$cwd" merge-base HEAD origin/main 2>/dev/null) || exit 0
changed=$(git -C "$cwd" diff --name-only "$base" HEAD)
[ -n "$changed" ] || exit 0

# Code that can change behavior. Tests and stories alone cannot.
code=$(grep -E '^(apps|packages)/[^/]+/(src|scripts)/.*\.(ts|tsx|mts|mjs|astro)$' <<<"$changed" |
  grep -vE '\.(test|stories)\.(ts|tsx)$' || true)
archived=$(grep -E '^docs/changes/archive/[^/]+/' <<<"$changed" | cut -d/ -f1-4 | sort -u || true)
docs=$(grep -E '^docs/(use-cases\.md|spec\.md|spec/)' <<<"$changed" || true)
# Change folders this branch touched that still exist outside the archive.
open=""
for dir in $(grep -E '^docs/changes/[^/]+/' <<<"$changed" | cut -d/ -f1-3 | sort -u |
  grep -vE '/(archive|_template)$' || true); do
  if git -C "$cwd" cat-file -e "HEAD:$dir" 2>/dev/null; then
    open="$open$dir"$'\n'
  fi
done
open=${open%$'\n'}

skip_help() {
  cat >&2 <<EOF

If that is right for this PR ($1), skip the check. In its own command:
   mkdir -p "$skip_dir" && touch "$skip_dir/$sha"
Then retry, and say in the PR body and to the user why there is no change folder.
EOF
}

if [ -n "$code" ] && [ -n "$open" ]; then
  cat >&2 <<EOF
Blocked: this branch changes code and has a change folder that is not archived:
$(sed 's/^/  /' <<<"$open")

Finish the flow (docs/changes/README.md, steps 4 and 5):
1. Apply delta.md to docs/use-cases.md and docs/spec/.
2. Set "Status: done" and git mv the folder to docs/changes/archive/<YYYY-MM-DD>-<name>.
EOF
  skip_help "one PR of several for a large change, with the folder archived in the last one"
  exit 2
fi

if [ -n "$archived" ] && [ -z "$docs" ]; then
  cat >&2 <<EOF
Blocked: this branch archives a change, but docs/use-cases.md and docs/spec/ are untouched:
$(sed 's/^/  /' <<<"$archived")

Apply the folder's delta.md to the documents before the PR opens.
EOF
  skip_help "the delta was applied in an earlier PR"
  exit 2
fi

if [ -n "$code" ] && [ -z "$archived" ]; then
  if [ -n "$docs" ]; then
    what="It also edits the documents directly, with no change folder:
$(head -5 <<<"$docs" | sed 's/^/  /')"
  else
    what="docs/use-cases.md and docs/spec/ are untouched."
  fi
  cat >&2 <<EOF
Blocked: this branch changes code and has no change folder under docs/changes/.
$what
Changed code:
$(head -8 <<<"$code" | sed 's/^/  /')

Ask: would a reader of docs/use-cases.md or docs/spec/ be wrong after this is merged?
If yes, this is a change: stop, and run the spec-change skill (propose, get the
owner's yes, then fold in and archive in this PR).
EOF
  skip_help "a bug fix toward what the documents already say, a refactor, tooling or styling"
  exit 2
fi
exit 0
