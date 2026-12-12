# Make faint phone scans readable without losing marks at the edge

Status: proposed
Date: 2026-12-12

## Why

A phone can produce a perfectly legible photo that makes a poor part on a music stand. The staff lines look grey, bow near the edges and spread out towards the foot of the page. Cropping tighter can also lose a pencil mark or the end of a slur.

## What changes

During cleaning, look for faint ink on light paper and a consistent pattern of staff lines. Darken the ink and straighten the lines when the pattern supports it. Correct widening or narrowing only when several systems agree. Leave white paper where the correction exposes an edge. Keep the normal cleanup for crisp scans, colour covers and uncertain cases.

## Out of scope

Rotation, cut-off warnings, part recognition and automatic reprocessing of existing sets. No reconstruction of missing music.

## Decisions

- 2026-12-12 — Use staff geometry as evidence. A single indented system or an illustration with horizontal lines can give a misleading page outline.
- 2026-12-12 — Prefer extra paper to lost ink. Keep isolated strokes even where they touch a margin. Require evidence of a scanner edge or a fading shadow before removing it.

A synthetic example from the fork uses an 800 × 1100 page with grey lines at intensity 155 on a 0–255 scale. One line sits at rows 542, 550 and 542 at columns 100, 400 and 700. After cleaning, each sample has ink below 100 within one pixel of row 550. The page keeps its dimensions. This checks one constructed case. Real pages still need review for small marks and uneven spacing.

## Open questions

Should the first version correct perspective as well as curvature on qualifying scans, or should perspective wait for a separate review?
