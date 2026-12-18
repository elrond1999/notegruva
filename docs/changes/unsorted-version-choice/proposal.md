# Suggest likely sets across uploads and distinguish editions

Status: proposed
Date: 2026-12-18

## Why

A small OCR mistake can hide a good match. Multiple editions with the same title make it hard to choose the right destination.

## What changes

For an otherwise unmatched title, require at least 70% normalized edit similarity, matching numbers, a matching credit and a compatible expected part before suggesting a near match. Show distinguishing details when multiple sets fit. Keep ambiguous matches in the manual picker. Respect organization boundaries, existing exclusions and dismissals. Only a user action moves a page.

## Out of scope

Bulk reprocessing, external AI services and automatic edits to reviewed pages.

## Decisions

Test conflicting numbers, unrelated credits, different editions and a dismissed match. Keep existing exact identifiers as stronger evidence.

## Open questions

None at present.
