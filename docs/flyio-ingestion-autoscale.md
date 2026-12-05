# Fly.io Ingestion Autoscale — Cost vs. Speed

> **Status:** analysis + decision record (2026-06). Captures the question "can we make
> note-set ingestion run faster on Fly.io by spinning up more machines for a burst, then
> scaling back to zero — without it costing more?" and the decision to **fan ingestion
> out across machines via a pull queue**, replacing the single-machine processing loop.
> This is a decision record, not a behavior spec — see `spec.md` for how the pipeline
> actually works, and update that file when the pull queue ships. Builds on the throughput
> findings in `ocr-vlm-analysis.md` (OCR is the bottleneck; CPU scale-up over GPU).

## The question

Real ingest is **batch**: a director uploads **one note set at a time**, each **50–100
pages** (memory `project_note_set_batch_size`). The dominant cost is **OCR throughput** —
extract is ~88% of file-phase wall-clock and is CPU-bound (`ocr-vlm-analysis.md`).

We want a burst to run **very fast** and then have the machines **die down again**, rather
than fewer machines grinding for longer. The worry is cost: does going wide cost more?

## TL;DR

**Going wide is essentially cost-neutral, and the absolute cost is trivial — ~1–3 cents of
Fly compute per note set either way.** Fly bills per machine-second, and OCR is
embarrassingly parallel across files (Phase 1 is per-file independent), so *N machines for
1/N the time costs almost the same as 1 machine for the full time*. The only thing that
breaks cost-neutrality is the per-machine cold-start + Paddle-init tax — **pennies**, not
dollars. The thing that *would* blow up cost is the opposite of the goal: leaving machines
running idle. Scale-to-zero (already configured) is the win.

The real obstacle is **architecture, not cost**: today a note set is processed inline on the
single machine that received the upload. **Decision: replace that with a pull queue** so any
number of machines can drain one set's pages in parallel.

## The economics

Fly performance pricing is perfectly linear: **$32.19/mo per vCPU** (with 2 GB RAM), i.e.
**$0.00001225 per vCPU-second**, billed per second only while a machine is running. A
`performance-4x` = 4 vCPU = $0.1764/hr. Stopped machines cost only ~$0.15/GB-month of rootfs.

For CPU-bound parallel work, the cost of one ingest job is:

```
cost ≈ ( W  +  C · b ) · p
        └fixed┘  └tax┘
```

- **W** = fixed OCR work in the job. Measured: 89-page set on `performance-2x`/conc=2 took a
  527 s file phase → **W ≈ 1,054 vCPU-seconds** (`ocr-vlm-analysis.md`).
- **C** = total cores across the fleet (the speed knob).
- **b** = cold-start + Paddle-ONNX-init seconds per machine — the tax. **Assume ~25 s; must
  be measured.**
- **p** = $0.00001225 / vCPU-second.

`W·p` is irreducible: **~$0.013 of OCR compute per set, regardless of how it's sliced.**
Wall-clock ≈ `W/C + b + ~18 s` (Phase 2 — dedupe→analyze→store — is tiny and stays on one
machine).

## Cost vs. speed (89-page set, scale-to-zero, b ≈ 25 s)

| Fleet | Cores | File-phase wall | Total (+Phase 2) | Fly compute / set | vs. cost | vs. speed |
|---|---|---|---|---|---|---|
| 1× perf-4x **(today)** | 4 | ~263 s | **~4.7 min** | **$0.014** | 1.0× | 1.0× |
| 2× perf-4x | 8 | ~132 s | ~2.5 min | $0.015 | 1.1× | ~1.9× |
| 4× perf-4x | 16 | ~66 s | ~1.4 min | $0.018 | 1.3× | ~3.3× |
| 8× perf-4x | 32 | ~33 s | ~0.85 min | $0.023 | 1.6× | ~5.5× |

**Going 8× wider makes ingestion ~5× faster for +$0.009 per set.** Across 1,000 sets/year
that is **~$9/year** of extra burst compute to roughly halve-and-halve-again the runtime.

Two corollaries:

- **Machine *size* vs *count* is a wash.** Pricing is linear, so `2× perf-4x` ≈ `1× perf-8x`
  on both cost and speed (boot cores sit idle during the shared boot window either way).
  Prefer **scaling up per machine first** (fewer redundant Paddle inits, fewer moving parts),
  then out beyond the biggest single machine.
- **The real cost lever is idle time, not width.** One always-on `performance-4x` is
  **$128/mo** — more than *all* burst compute combined. `min_machines_running = 0` +
  `auto_stop_machines = 'stop'` is exactly right; the burst fleet must reap itself the moment
  Phase 1 drains. Do **not** trade scale-to-zero for warm machines to dodge cold starts — the
  cold start is pennies; idle machines are dollars.

Orthogonal: the Anthropic Haiku calls (rehearsal marks ~$0.005/page, cover OCR) are *per-page*
and unchanged by fan-out. They can exceed the Fly compute per set, but they don't move with
the scaling decision.

## The architecture gap

`/api/ingest/process` claims *all* pending files for a set and processes them on the receiving
machine, gated by `pLimit(INGEST_CONCURRENCY)`. Fly's HTTP load balancer can't help — it's one
upload stream to one machine — and there is no `[http_service.concurrency]` block in
`fly.toml`, so the proxy never spills to siblings either. So today: one upload → one machine →
serial-ish drain bounded by that box's cores.

The pieces to fix it already exist: Phase 1 is per-file independent; files land as
`status: 'pending'` with their cleaned blobs already in S3; and `apps/web/worker.ts` already
implements a **pull** model (`WORKER_CONCURRENCY`, polling `/api/clean-next`). The fan-out is an
extension of that design, not a rewrite.

## Decision

**Move ingestion from the single-machine loop to a pull queue, and let Fly autostart/autostop
the workers for the burst.**

1. **Pull queue (committed).** Add a `/api/ingest/claim` endpoint that atomically claims N
   pending files (`UPDATE … RETURNING` with `FOR UPDATE SKIP LOCKED`) and runs
   `processExtractOnly` on each. Workers loop until the queue is empty. Pull beats a static
   per-machine partition because OCR is 4.5–21 s/page (high variance) — a shared queue
   self-balances the tail so the slowest-loaded machine doesn't set wall-clock.
2. **Width on demand.** Either `fly scale count N` at the start of a burst, or set
   `[http_service.concurrency].soft_limit` low so the Fly proxy auto-starts machines as claim
   requests queue. Idle workers get no work → `auto_stop_machines = 'stop'` reaps them → floor
   returns to 0.
3. **Phase 2 unchanged.** `checkNoteSetReady` already fires dedupe→analyze→store on one machine
   once all files finish. It's ~18 s — leave it single-machine.

## Risks to validate before/while building

- **Neon HTTP port exhaustion is the real ceiling** (memory `project_neon_http_port_exhaustion`).
  More machines × concurrency = more concurrent Neon HTTP connections, and we have already hit
  `EADDRNOTAVAIL` stalls where one failed file wedges a set. **Bound total fleet concurrency
  and/or move to the pooled endpoint before going wide.**
- **Measure the boot tax (`b`).** The "+pennies" conclusion rests on cold-start + Paddle init
  being tens of seconds. Pre-creating stopped machines avoids image-pull on cold create
  (resume is fast; stopped machines only cost rootfs), but the in-process Paddle ONNX init
  recurs every cold start regardless. Time it.
- **onnxruntime threading.** If one Paddle call saturates >1 core, on-box concurrency saturates
  early and only *more machines* (more cores) help. The conclusion holds either way (throughput
  tracks total fleet cores), but it changes the optimal per-machine `OCR_CONCURRENCY`. See the
  tuning note in `fly.toml` / `ocr-vlm-analysis.md` (Lever B).
- **Idempotent claims.** A claimed-but-crashed file must return to the queue (visibility
  timeout / status reset), and a re-claimed file must not double-write blobs or stage runs.
