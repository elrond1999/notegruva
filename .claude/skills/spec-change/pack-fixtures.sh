#!/usr/bin/env bash
# Pack some private fixture pages (licensed sheet music) for an outside
# contributor, in the same layout as ~/notegruva-fixtures, with a README of
# the rules. The owner decides whether to send it; never commit the zip.
#
#   .claude/skills/spec-change/pack-fixtures.sh <readme.md> <path under the fixtures root>...
#   e.g. ... README.md packages/core/src/clean/fixtures/parts-of-another-page-1.png
#
# A folder path takes every file in it. Writes ~/notegruva-fixtures-for-contributor.zip.
set -euo pipefail
SRC=${NOTEGRUVA_FIXTURES:-$HOME/notegruva-fixtures}
NAME=notegruva-fixtures-for-contributor
OUT=$HOME/$NAME
readme=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); shift
rm -rf "$OUT" "$HOME/$NAME.zip"
cd "$SRC"
for f in "$@"; do
  mkdir -p "$OUT/$(dirname "$f")"
  cp -R "$f" "$OUT/$f"
done
cp "$readme" "$OUT/README.md"
cd "$HOME" && zip -qr "$NAME.zip" "$NAME" && rm -rf "$OUT"
ls -la "$HOME/$NAME.zip"
