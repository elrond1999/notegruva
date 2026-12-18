# Reduce false scan warnings near printed text

Status: proposed
Date: 2026-12-18

## Why

Scanners often catch the tip of a letter at the paper edge. Repeated false alarms make a genuine missing staff easy to overlook.

## What changes

Check every suspect edge independently. Discount readable text only where the outermost ink tapers, the line has gaps between glyphs and there is substantially more ink inside it. Keep warnings for continuous staff lines, dense clipped text and ambiguous regions. If local OCR fails, retain the original evidence. Describe the finding as a possible cut and ask the reviewer to check that edge.

## Out of scope

Bulk reprocessing, external AI services and automatic edits to reviewed pages.

## Decisions

Preserve existing batch thresholds and verify the distinction with synthetic staff lines, clipped text and intact text near each edge.

## Open questions

None at present.
