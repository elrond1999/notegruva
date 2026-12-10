#!/usr/bin/env bash
# What does this branch add that should not be public?
#
# The repo is public, and a pushed commit stays reachable for good. Run this
# before the FIRST push of a branch, while its history can still be changed.
#
#   .claude/skills/dev-env/public-scan.sh [base] [head]   # default: origin/main HEAD
#
# It looks at every commit in base..head, not only at the final diff, so a file
# that one commit adds and a later one deletes is still found. It reports:
#   - binary files (a compiled Python file holds the folder it was built in)
#   - local folder paths in added text or inside an added binary
#   - email addresses in added text
# It cannot tell a production row id from a test id: read the diff for those
# (`git log -S<id> base..head` says whether the branch adds an id or main had it).
#
# Exit 1 when something was found. A finding is a thing to look at, not always
# a fault. How to take a file out of unpushed history: the dev-env skill.
set -euo pipefail

base="${1:-origin/main}"
head="${2:-HEAD}"
paths='/Users/[A-Za-z0-9._-]+|/home/[A-Za-z0-9._-]+|/private/tmp/|/private/var/folders/'
found=0

echo "Scanning ${base}..${head} ($(git rev-list --count "${base}..${head}") commits)"

# Binary files added or changed by any commit in the range.
binaries="$(git log --format= --numstat "${base}..${head}" | awk -F'\t' '$1 == "-" && $2 == "-" { print $3 }' | sort -u)"
if [ -n "$binaries" ]; then
  found=1
  echo
  echo "Binary files in the range (each with the commit that adds it):"
  while IFS= read -r file; do
    commit="$(git log --format=%h --diff-filter=A "${base}..${head}" -- "$file" | tail -1)"
    note=""
    if [ -n "$commit" ] && git cat-file -e "${commit}:${file}" 2>/dev/null; then
      if git show "${commit}:${file}" | strings | grep -Eq "$paths"; then note="  <- holds a local path"; fi
    fi
    echo "  ${commit:-?}  ${file}${note}"
  done <<< "$binaries"
fi

# Text every commit adds (so a line added and later removed still counts).
added="$(git log --format= -p --no-color "${base}..${head}" | grep '^+' | grep -v '^+++' || true)"

local_paths="$(printf '%s\n' "$added" | grep -E "$paths" || true)"
if [ -n "$local_paths" ]; then
  found=1
  echo
  echo "Added lines with a local folder path ($(printf '%s\n' "$local_paths" | wc -l | tr -d ' ')), first 5:"
  printf '%s\n' "$local_paths" | head -5 | cut -c1-160 | sed 's/^/  /'
fi

emails="$(printf '%s\n' "$added" | grep -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}' | grep -viE '@(example\.(com|org|no)|[a-z0-9.-]*\.test|anthropic\.com|notegruva\.no|[a-z0-9.-]*\.flycast)$' | sort | uniq -c || true)"
if [ -n "$emails" ]; then
  found=1
  echo
  echo "Email addresses in added lines (count, address):"
  printf '%s\n' "$emails" | head -20 | sed 's/^/  /'
fi

if [ "$found" = 0 ]; then
  echo "Nothing found."
fi
exit "$found"
