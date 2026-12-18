#!/usr/bin/env bash
# Read the portal's own front-end code (public, no login) to learn its rules.
#
#   .claude/skills/styreportalen-docs/bundle.sh chunks [<name filter>]   list JS chunk names
#   .claude/skills/styreportalen-docs/bundle.sh grep <chunk filter> <regex> [<context chars>]
#
# Example: why is a checkbox disabled on the upload page?
#   bundle.sh grep NotefileUpload 'disabled' 200
# Chunks are cached in $TMPDIR/styreportalen-bundle (cleared when the main
# bundle's hashed name changes). Read-only: plain GETs of static assets.
set -euo pipefail

base="https://drift.styreportalen.no"
dir="${TMPDIR:-/tmp}/styreportalen-bundle"
mkdir -p "$dir"

main="$(curl -fsS "$base/notearchive" | grep -o '/assets/index-[A-Za-z0-9_-]*\.js' | head -1)"
[[ -n "$main" ]] || { echo "main bundle not found in /notearchive" >&2; exit 1; }
mainf="$dir/$(basename "$main")"
[[ -f "$mainf" ]] || { rm -f "$dir"/*.js; curl -fsS "$base$main" -o "$mainf"; }
chunks() { grep -o 'assets/[A-Za-z0-9_.-]*\.js' "$mainf" | sort -u; }

case "${1:-}" in
  chunks) chunks | grep -i -- "${2:-}" ;;
  grep)
    [[ $# -ge 3 ]] || { echo "usage: $0 grep <chunk filter> <regex> [<context>]" >&2; exit 2; }
    ctx="${4:-150}"
    for c in $(chunks | grep -i -- "$2"); do
      f="$dir/$(basename "$c")"
      [[ -f "$f" ]] || curl -fsS "$base/$c" -o "$f"
      grep -oE ".{0,$ctx}$3.{0,$ctx}" "$f" | sed "s|^|$(basename "$c"): |" || true
    done
    ;;
  *) sed -n 2,10p "$0"; exit 2 ;;
esac
