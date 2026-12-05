#!/usr/bin/env bash
# PreToolUse (Bash) gate: a PR with a significant visual change gets a
# `## Screenshots` section, so the user can see at a glance what the PR was
# about (a human hint, not proof of the design). Asked for on PR 131 and again
# on PR 151 (2026-11-09), both times missed because the rule only lived in a
# skill nobody read at PR time.
#
# On `gh pr create`, when the branch changes UI files and the command has no
# `## Screenshots`, it blocks once (exit 2) with how to add them. A small
# visual change (a word, a spacing, one colour) needs none: mark HEAD as
# skipped and retry. The rule itself is in .claude/skills/dev-env/SKILL.md.
set -euo pipefail

input=$(cat)
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
case "$cmd" in
  *"gh pr create"*) ;;
  *) exit 0 ;;
esac
case "$cmd" in
  *"## Screenshots"*) exit 0 ;;
esac

cwd=$(jq -r '.cwd // empty' <<<"$input")
[ -n "$cwd" ] || cwd=$PWD

# A body in a file (`--body-file <path>`) is not in the command text: read it.
body_file=$(sed -nE 's/.*--body-file[= ]+"?([^" ]+)"?.*/\1/p' <<<"$cmd" | head -1)
if [ -n "$body_file" ] && [ "$body_file" != "-" ]; then
  case "$body_file" in
    /*) ;;
    *) body_file="$cwd/$body_file" ;;
  esac
  grep -q "## Screenshots" "$body_file" 2>/dev/null && exit 0
fi
sha=$(git -C "$cwd" rev-parse HEAD 2>/dev/null) || exit 0
skip_dir="$(git -C "$cwd" rev-parse --path-format=absolute --git-common-dir)/claude-no-screenshots"
[ -f "$skip_dir/$sha" ] && exit 0

base=$(git -C "$cwd" merge-base HEAD origin/main 2>/dev/null) || exit 0
# What a person sees: app components and styles, the marketing site, static
# pages and outbound mail. Tests, stories and the Storybook config alone are
# not a change.
visual=$(git -C "$cwd" diff --name-only "$base" HEAD |
  grep -E '^apps/(web|marketing)/.*\.(tsx|css|astro|html)$|^apps/web/src/lib/mail-layout\.ts$' |
  grep -vE '\.(test|stories)\.tsx$|^apps/web/\.storybook/' || true)
[ -n "$visual" ] || exit 0

cat >&2 <<EOF
Blocked: this branch changes what people see, and the PR body has no "## Screenshots".
Changed UI files:
$(head -8 <<<"$visual" | sed 's/^/  /')

If the change is significant (a new or restyled component, a new state, a layout):
1. Shoot the result with the preview-ui skill (a Storybook story, or the lightbox harness
   with --device "iPhone 13"). Crop to the part that changed. One shot is fine; add
   a before and after pair when the change is a restyle or a move.
2. Upload: .claude/skills/dev-env/pr-shots.sh <branch> <png>...
3. Put the printed lines in a "## Screenshots" section after "## Summary", then retry.

If it is small (a word, a spacing, one colour), skip it. In its own command:
   mkdir -p "$skip_dir" && touch "$skip_dir/$sha"
Then retry, and tell the user you skipped screenshots and why.
EOF
exit 2
