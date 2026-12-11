# The picked filter chip's ring sits on the chip

Status: done
Date: 2026-12-11

## Why

The ring around the picked filter chip on the home page looks jagged on an
ordinary (not Retina) screen. The owner reported it on 2026-12-11. The ring sits
outside a small gap, so two tight curves are drawn close together.

## What changes

The picked chip gets one thin line along its own edge, in its own colour, with no
gap. It still keeps its colour and its bold text.

## Out of scope

What the chips do, and the rings on page thumbnails and the review buttons.

## Decisions

- The folder was made after the code (2026-12-11): the change looked like
  styling only, until the check before the PR found that `use-cases.md`
  describes the gap.
- The owner approved the delta (2026-12-11).

## Open questions

None.
