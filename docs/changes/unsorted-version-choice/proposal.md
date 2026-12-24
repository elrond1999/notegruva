# Suggest a set by a secondary header and its part

Status: approved
Date: 2026-12-24

## Why

The near-title threshold added no matches in the replay. Other header lines helped, but a stricter primary-title check lost existing matches.

## What changes

Add one fallback after existing evidence. Preserve ordinary title matches including archive numbers. Require exact secondary text and a matching part. Keep music-based placement independent.

## Out of scope

Automatic backfills, changes to reviewed data and external model calls.

## Decisions

Approved by the owner on 2026-12-24, after a replay on the stored pages.

The staging experiment is separate. This PR only proposes upstream behavior.

## Open questions

None.
