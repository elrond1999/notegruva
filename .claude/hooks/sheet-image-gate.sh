#!/usr/bin/env bash
# PreToolUse gate: an agent never sees the staves and notes of a real page.
#
# Sheet music is licensed and must not be sent to an AI model vendor (owner
# rule, 2026-11-20). An agent that opens an image sends it to one. The rule
# used to live only in skills, and the diagnose skill itself said "download
# the page and Read it", so this gate enforces it instead of trusting memory.
#
# Read: an image or a PDF opens only when
#   - the file holds the mark "notegruva:image-ok:". The mask tool
#     (.claude/skills/diagnose/mask-page.mts) writes it on a page whose staves
#     it covered; the screenshot tools write it on what they shoot
#     (.claude/hooks/mark-image.mjs), or
#   - it sits in a folder of app assets (icons, splash screens, brand files,
#     the clef templates).
# Everything else is refused, with how to get a copy that may be opened.
#
# Browser tools: opening a stored page image directly (the blob bucket, or the
# app's /api/files/<id>/image) is refused. A screenshot would show the page.
#
# The mark's text is also in packages/core/src/mask/stamp.ts and in
# mark-image.mjs. Change all three together.
set -euo pipefail

input=$(cat)
tool=$(jq -r '.tool_name // empty' <<<"$input")

if [ "$tool" != "Read" ]; then
  # A browser tool (or a batch of them): look at every URL in its input.
  if jq -c '.tool_input // {}' <<<"$input" |
    grep -qiE 'https?://[^"]*\.s3[.-][^"/]*amazonaws\.com/|/api/files/[^"/]+/image'; then
    cat >&2 <<'MSG'
Blocked: this opens a stored page image in the browser. A page shows licensed
staves and notes, and a screenshot of it would send them to the model.

To look at a page, make a masked copy and open that with Read:
  npx tsx .claude/skills/diagnose/mask-page.mts --out <scratchpad>/masked "<the URL>"
MSG
    exit 2
  fi
  exit 0
fi

file=$(jq -r '.tool_input.file_path // empty' <<<"$input")
[ -n "$file" ] || exit 0
case "$(tr '[:upper:]' '[:lower:]' <<<"$file")" in
  *.png | *.jpg | *.jpeg | *.webp | *.gif | *.bmp | *.tif | *.tiff | *.heic | *.heif | *.avif | *.pdf) ;;
  *) exit 0 ;;
esac
# A missing file or a folder: let Read say so.
[ -f "$file" ] || exit 0

# App assets. A path with ".." in it does not get this shortcut.
case "$file" in
  *..*) ;;
  */apps/web/public/* | */apps/web/src/app/* | */apps/marketing/public/* | */apps/marketing/src/* | \
    */packages/ocr/src/templates/*)
    exit 0
    ;;
esac

if LC_ALL=C grep -a -q -F "notegruva:image-ok:" "$file"; then
  exit 0
fi

cat >&2 <<MSG
Blocked: $file is an image (or PDF) without the "safe to show" mark.

Sheet music is licensed. The staves and notes of a real page must never be sent
to an AI model, and opening an image sends it. So:

- A page of sheet music (a scan, a preview or cleaned blob, a test fixture in
  ~/notegruva-fixtures, a page rendered from a source PDF): make a masked copy,
  with the staves covered, and open that instead:
    npx tsx .claude/skills/diagnose/mask-page.mts --out <scratchpad>/masked "$file"
  It also takes an http(s) URL. A PDF: render the page to PNG first
  (fetch-source-page.mts), then mask that.

- Not sheet music at all (a UI screenshot with no real page in view, a chart, a
  logo, a design): mark it, then open it:
    node .claude/hooks/mark-image.mjs --not-sheet "<what it shows>" "$file"
  Never do this for a page, or for a screenshot of the real app with pages in
  view. If you are not sure what the image shows, treat it as a page.

OCR text is fine to read: rawLines and the stored stage results need no image.
MSG
exit 2
