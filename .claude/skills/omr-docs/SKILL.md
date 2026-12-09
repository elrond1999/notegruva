---
name: omr-docs
description: Knowledge about optical music recognition (OMR), reading the notes of a scanned page into MusicXML. Which engines exist, their licences, limits and speed, and what the project's rules mean for them. Load before researching OMR or MusicXML, or before proposing a feature that needs the notes themselves (bar count, key, transposing, re-typesetting, playback).
---

# OMR: from a scanned page to MusicXML

Checked 2026-12-09 by web research, plus one spike with homr on one of our sets. Nothing is built into the pipeline. Audiveris has not been run on our pages.

## Where the decision stands

- Two older docs reject OMR because the good engines are AGPL: `docs/ocr-vlm-analysis.md` (section 4) and `docs/ideas/director-score.md`. Both were written before the repo itself became AGPL-3.0 (2026-12-05), so that reason no longer holds.
- The dependency policy in `docs/spec/architecture.md` (*Disallowed*) still forbids AGPL. Lifting it is the owner's decision (asked 2026-12-09, open). Do not add an AGPL engine to the runtime until the policy says so.
- Cloud OMR services are AI vendors. The rule "Real pages never go to an AI model" excludes them. Only engines that run on our own machines are candidates.
- A MusicXML file made from a real page holds the notes of that page. Agent's reading, not confirmed by the owner: treat it like the page image. A script may print totals (bar count, key, clef, time signature), but do not print or open the file. To look at note-level output, use public-domain pages (Mutopia, OpenScore).

## Engines

| engine | licence | runs on | notes |
|---|---|---|---|
| homr (`liebharc/homr`) | code AGPL-3.0 plus an "app permission" that lets other code call `homr/` and keep its own licence; weights CC BY-SA 4.0 | Python 3.11/3.12, ONNX, CPU is enough (`uvx --from 'homr[cpu]' homr <image>`) | Best candidate. Very active. Reported 8 to 15 s per page on CPU. Reads staffs, clefs, keys, time signatures, bars, notes, rests, repeats, voltas. Limits: multi-bar rests only up to 10, no octave lines or octave clefs. Writes a rough image position per note as an XML comment. `--no-title` skips its own title OCR. |
| Audiveris 5.11 (`Audiveris/audiveris`) | AGPL-3.0 | Java, headless with `-batch -export`, writes `.mxl` | Oldest and most complete. Made for clean printed scans. Reported about a minute per piece. Keeps a `.omr` project file with more detail than the MusicXML. |
| oemer (`BreezeWhite/oemer`) | MIT | Python | Minutes per page on CPU, no commits since April 2025. Skip. |
| LEGATO, SMT++, Zeus | mixed (LEGATO sits on Llama 3.2 Vision, newest Zeus weights are non-commercial) | GPU | Research models, mostly trained on piano music. LEGATO writes ABC, not MusicXML. Skip. |
| Soundslice, Newzik LiveScore, Flat OMR API, Klangio | commercial cloud | their servers | Reported as the most accurate. Excluded by the vendor rule. Flat is the only one with a documented API. |
| PhotoScore, SmartScore, ScanScore, PlayScore 2 | commercial desktop or phone apps | no server API | Not usable in a pipeline. |

The homr FAQ lists the training data licences behind its weights. One open point it names itself: the ImageNet backbones the weights start from.

## Measured on our own pages (homr 0.7.1, 2026-12-09)

One set (27 parts, one page each, 70 bars). The numbers, what it could be used for (score and voices above all) and what must happen before building are in `docs/ideas/musicxml-omr.md`. The owner parked it on 2026-12-09.

In short: key, clef and time signature at the start of a part were right on every pitched part. The bar total was right on only 11 of 27, because of misread multi-bar rest numbers, two staves sharing one row, and percussion (not supported). Note accuracy was not measured.

Run it again with `apps/web/scripts/spike-homr/run.sh <dir> [expected bars]` (the header says how to fill `<dir>/pages`). It takes 9 to 18 s per page on an M2 Max, CPU only, about 2 GB of memory.

Traps:

- **homr prints every note it reads to the terminal.** Always send its output to a file and do not print that file. `run.sh` does this.
- It also writes `<image>_teaser.png` next to the input: a picture of the page. Delete it, do not open it.
- With `uvx`, plain `python` is not a tool: use a system `python3 -I` for helper scripts.

## Accuracy in the literature

No engine is close to error-free. A 2026 paper on piano scores measured Audiveris at about 87% and oemer at about 85% on its metric, Soundslice best, and every tool failed on the hard set. homr beating Audiveris comes from a 9-piece informal test. Expect wrong notes on every page of a wind band part.

## What fits Notegruva

- Fits: facts where a few wrong notes do not matter. Bar count per voice (see `docs/ideas/measure-count-completeness.md`), key and clef per part (a part labelled with the wrong instrument), time signature, page order inside a voice.
- Does not fit today: anything a musician plays from (re-typesetting, transposing a missing part, playback). It needs a person to proofread every page, and it is a new copy of licensed music, so it must be the director's own action.

## Check again before relying on this

- Licence, activity, latest release: `gh api repos/<owner>/<repo> --jq '[.license.spdx_id, .pushed_at]'` and `gh api repos/<owner>/<repo>/releases/latest`.
- homr terms and limits: `LICENSE_FAQ.md`, `LICENSE_EXCEPTION.md` and the symbol table in `IDEAS_FOR_CONTRIBUTORS.md`, all in its repo (`gh api repos/liebharc/homr/contents/<file> -H "Accept: application/vnd.github.raw"`).

## Not captured yet

| topic | where |
|---|---|
| Audiveris scan resolution, multi-bar rests, one-line percussion staves (not verified) | https://audiveris.github.io/audiveris/_pages/handbook |
| A measured comparison of engines (Sheet Music Benchmark, OMR-NED metric) | https://arxiv.org/abs/2506.10488 |
| MusicXML 4.0 format | https://www.w3.org/2021/06/musicxml40/ |
| Flat OMR API (only if the vendor rule changes) | https://flat.io/developers/docs/api/omr/ |
