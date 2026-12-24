#!/usr/bin/env bash
# Stop hook: at the end of a working session, force one close-gaps review pass.
#
# - Runs exactly ONCE per session end: if stop_hook_active is true, this stop was
#   caused by our own previous block (the review already ran) -> allow it.
# - Skips sessions that used none of the tools in the grep below (edits, Bash, web).
#   Any Bash call counts, even a read-only one like `cat`, so a question answered
#   with a shell command still gets the review.
# - Otherwise blocks the stop and instructs the model to run the close-gaps review,
#   after which it stops again (now with stop_hook_active=true) and is allowed.
set -euo pipefail

input=$(cat)
active=$(jq -r '.stop_hook_active // false' <<<"$input")
[ "$active" = "true" ] && exit 0   # review already ran this session-end; let it stop

transcript=$(jq -r '.transcript_path // empty' <<<"$input")

# Relevance gate: skip the review when no edit, Bash or web tool was used. It looks at
# tool names only, so it cannot tell a read-only Bash call from one that did work.
if [ -n "$transcript" ] && [ -f "$transcript" ]; then
  if ! grep -Eq '"name"[[:space:]]*:[[:space:]]*"(Edit|Write|MultiEdit|NotebookEdit|Bash|WebFetch|WebSearch)"' "$transcript"; then
    exit 0
  fi
fi

reason='[Automated end-of-session review] Before this session ends, invoke the `close-gaps` skill and run its review over THIS session. If there is genuinely nothing durable to capture, reply with one line saying so. Then stop.'

jq -n --arg r "$reason" '{decision: "block", reason: $r}'
