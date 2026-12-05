# Fly.io ingestion performance tuning

Status: one quick win applied (visibility timeout); the secondary-OCR win was
already shipped on `main` independently. Invasive items still to plan.

## How this was measured

Analyzed the three most recent note sets, all processed on the fly.io worker pool,
using the append-only `stage_timings` telemetry table (see
`.claude/skills/diagnose/SKILL.md` → "Querying stage timings"). Wall-clock comes
from `max(recorded_at) - min(recorded_at)` per set; per-stage `sum(duration_ms)` is
CPU time, not wall-clock (file stages run concurrently across the 8-worker fleet,
and within one page several OCR subprocesses overlap).

The sets:

| Set | Pages | Dups | Wall | Throughput |
|-----|-------|------|------|-----------|
| Det går et festtog gjennom landet! | 89 | 62 (70%) | 221s | 24 pg/min |
| Den store stjerna | 39 | 15 (38%) | 135s | 17 pg/min |
| Loch Lomond | 74 | 9 (12%) | 621s | 7 pg/min |

Architecture (`fly.toml`): 8 × `performance-4x` workers, each draining one page at
a time (`OCR_CONCURRENCY=1`), OCR subprocesses capped at 2 threads
(`OMP_NUM_THREADS=2`). Wall-clock = per-page CPU cost ÷ fleet parallelism. Both
the numerator and the denominator showed problems.

## Findings

### 1. A single straggler cost Loch Lomond ~300s — half its wall-clock

73 of 74 pages finished by ~20:22; the 74th finished **299s later**, alone, with
no failures recorded. That gap ≈ `CLAIM_VISIBILITY_TIMEOUT` (was 300s). Most
likely cause: `auto_stop_machines='stop'` + `min_machines_running=0` reaped the
worker still holding that page's claim, and the stale-claim sweep could not
reclaim it until the visibility timeout expired. Pure dead time, independent of
page content — the largest single latency hit observed.

Idle-gap evidence (max gap between consecutive extract completions): Loch Lomond
299s vs Det går 23s, Den store 15s.

**Lever (APPLIED):** lower `CLAIM_VISIBILITY_TIMEOUT` 300 → 90 in `fly.toml`.
Measured per-file extract p95 ≈ 17s, max ≈ 41s, so 90s is ample headroom and caps
straggler waits at 90s instead of 300s.

**Follow-up (invasive):** don't reap a worker that holds an unfinished claim;
have the kick re-fire while the queue is non-empty but stalled.

### 2. `ocr.secondary` defined the per-page critical path — ALREADY FIXED on main

Within each page's `extract`, one `Promise.all` fires multiple PaddleOCR
subprocesses (base + the secondary upscaled passes) plus CPU template matching, on
4 cores. `ocr.secondary` ran *slower* than the base pass and co-defined the
critical path (~3,800 CPU-s across the analyzed runs, ≈ the entire base-OCR cost)
because it was two passes (1800 + 2400px).

**Status:** `main` already reduced `SECONDARY_OCR_WIDTHS` to a single pass —
**`[2400]`** — based on a base-vs-secondary fixture sweep showing the second pass
was pure redundancy (`extract-stage.ts`, spec "Secondary OCR pass"). This analysis
independently confirmed the same optimization direction; main's `2400` choice is
the better-grounded one (higher fidelity, least likely to drop small text), so no
further change here.

**Follow-up (invasive):** gate the remaining secondary pass entirely on the base
pass — skip it when base already found an `INSTRUMENT_HINT`. Dense conductor
scores need it; plain single-line parts do not.

### 3. `symbol.template` is starved on the critical path

8.7s avg / ~3,650 CPU-s — co-dominant with secondary. It is pure single-threaded
JS (already downscaled to 800px), so its real work is small; it balloons because
it competes with the native OCR subprocesses for cores inside the same
`Promise.all`.

**Follow-up (invasive):** move template matching off the OCR critical path (run it
before/after the OCR `Promise.all`, or in a dedicated phase). De-contended, it
should drop both its own time and the OCR passes' times.

### 4. Up to 65% of file-stage CPU is spent OCR-ing pages later deduped

Det går: 124 dup files cost 791 of 1,226 file-stage CPU-s (**65%**); Den store
37%; Loch Lomond 13%. Because the pull-queue fans pages out blind, every duplicate
rescan/transposition gets the full OCR + template treatment before note-set-level
dedupe discards it. dHash (the dedupe signal) is cheap (~1s) and already computed
in extract.

**Follow-up (most invasive, highest leverage on dup-heavy sets):** a pre-OCR
dHash-only pass that buckets obvious duplicates before the expensive secondary /
symbol passes. Hard in the current blind-fan-out model — needs design.

## Ranked next steps

1. **[done]** `CLAIM_VISIBILITY_TIMEOUT` 300 → 90 (finding 1).
2. **[done on main, independently]** Secondary OCR → single pass (finding 2; main shipped `[2400]`).
3. Gate the remaining secondary pass on base-pass instrument hits (finding 2 follow-up).
4. De-contend `symbol.template` from the OCR `Promise.all` (finding 3).
5. Pre-OCR dHash dedup for dup-heavy sets (finding 4) — design required.
6. Guard worker auto-stop against in-flight claims (finding 1 follow-up).
