# Require corroboration before suggesting a split

Status: proposed
Date: 2026-12-18

## Why

Page numbers attached to names and stray OCR fragments can make a single work look like two pieces.

## What changes

Strip page-number noise from automatic credits without editing manually entered metadata. Require two supporting pages for a title used as cluster evidence. Restrict publisher evidence to copyright and publishing lines. Retain supported cover boundaries. Hide a stale split suggestion only if every group shares a filename-derived header and there are no corroborated competing titles. Require matches on at least half the pages of each group or on at least five pages covering two thirds of the set. A separated page counter may follow a matching title. Preserve numbers embedded in work titles. Keep manual splitting available.

## Out of scope

Bulk reprocessing, external AI services and automatic edits to reviewed pages.

## Decisions

Test a single work with noisy credits, a genuine two-work upload, a cover and a saved suggestion after a manual title edit.

## Open questions

None at present.
