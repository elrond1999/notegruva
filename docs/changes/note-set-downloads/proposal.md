# Download a cleaned note set or a single part

Status: proposed
Date: 2026-12-12

## Why

A director needs a replacement part for rehearsal. The pages are ready in Notegruva, but the set still needs review. Getting a printable copy should not require approving the set or connecting an external archive.

## What changes

A member opens **Last ned** on a set and chooses a combined PDF, a ZIP with a PDF per part, or a single part. Show the page count and explain which pages are left out. Keep the corrected page order and voice names. Downloading leaves review and synchronization untouched.

## Out of scope

Public links, sending files by email, original uploads, bulk export across sets and changes to archive sync.

## Decisions

- 2026-12-12 — Propose including finished pages before approval. A director can print a proof and spot a wrong page order. Show the inclusion rule before download.
- 2026-12-12 — Keep unassigned pages in a separate group so an incomplete assignment cannot silently remove music from the export.
- 2026-12-12 — Exclude the download route from the offline splash. Safari can treat a download as a navigation and save offline.html when assembly takes longer than three seconds.
- 2026-12-12 — Keep multi-page assembly off the shared web machine. The fork demonstrates file generation and ordering. Its inline assembly has not established that large exports are safe on a shared web CPU.

## Open questions

- Should every member who can read the set be able to export finished pages before approval, or should that require a director?
- Is a temporary worker-built file with an in-page ready indication acceptable for large sets?
