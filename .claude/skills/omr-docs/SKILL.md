---
name: omr-docs
description: Knowledge about optical music recognition (OMR), reading the notes of a scanned page into MusicXML. Which engines exist, their licences, limits and speed, and what the project's rules mean for them. Load before researching OMR or MusicXML, or before proposing a feature that needs the notes themselves (bar count, key, transposing, re-typesetting, playback).
---

# OMR: from a scanned page to MusicXML

Checked 2026-12-09 by web research, plus one spike with homr on one of our sets, and a study on 2026-12-10 (homr on 903 pages of six batches, music as a grouping signal). One thing is built on it: matching untitled pages by their music, behind the `music` org flag (see *What is built* below). Audiveris has not been run on our pages.

## Where the decision stands

- Two older docs reject OMR because the good engines are AGPL: `docs/ocr-vlm-analysis.md` (section 4) and `docs/ideas/director-score.md`. Both were written before the repo itself became AGPL-3.0 (2026-12-05), so that reason no longer holds.
- AGPL engines are allowed. The dependency policy in `docs/spec/architecture.md` was rewritten on 2026-12-10 (owner) for what Notegruva is now: open source, AGPL-3.0-only, public repo, no closed-source edition. What it still asks of an OMR engine: credit CC BY or CC BY-SA weights in the README of the app that uses them, no non-commercial weights or data, and keep any change to the engine's source in this repo.
- Cloud OMR services are AI vendors. The rule "Real pages never go to an AI model" excludes them. Only engines that run on our own machines are candidates.
- "Is this AI?" (owner asked 2026-12-10). homr is: two kinds of trained neural networks, UNet segmentation for staves and note heads, then a transformer (from Polyphonic-TrOMR) that reads each staff into symbols (its README, *How it works*). No language model, and it runs on our own machine, so nothing goes to a vendor: the same kind of thing as PaddleOCR. The spec's AI rule and the `ai` flag are about AI model vendors, which is why music reading has its own flag. Not AI: staff width (pixel code), the page comparison (`llr_sw`, plain math) and running titles (text rules). Say it this way to the owner, and add that a promise of "no AI" in a wider sense than "no vendor" would still be touched by homr.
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

## What is built (2026-12-10)

Matching by music: the spec is `docs/spec/batch-ingestion.md` (*Matching by music*) and `docs/spec/architecture.md` (*OMR service (Fly app)*). Where the code is:

- `apps/omr/` (Python): `service.py` claims a page from the web app, reads it with homr and posts its **bar facts**; `bar_facts.py` reduces homr's MusicXML to them. Tests need Python only (`cd apps/omr && python3 -m unittest test_bar_facts test_service`). The README has the Fly setup and the credit for homr and its weights.
- `packages/core/src/music/`: the bar score (a port of the study's `llr_sw`, same scores as the Python), the plan (which pages to read) and the verdict (place, suggest, nothing). Pure.
- `apps/web/src/lib/music-pass.ts`, `omr-jobs.ts`, `omr-machine.ts`, `/api/omr/*`: the queue, the routes the service calls, and the pass after grouping.
- `pnpm ops music-pass --batch <id>` tries it on a grouped batch, `pnpm ops music-report --days N` says how it went.

What it should cost (an estimate from Fly's list prices and the study's timings, 2026-12-10; nothing measured on Fly yet):

- The OMR machine (performance-2x, 4 GB) is about $0.094 an hour, half of a worker (performance-4x, 8 GB, about $0.188 an hour). The prices are in `apps/web/src/lib/metrics/cost-prices.ts`.
- About 15 s a page gives about $0.0004 (0.004 kr) per page read. A worker page is about 14 s, about 0.007 kr.
- About a quarter of the pages are read, so music adds about 0.001 kr per uploaded page, roughly 10% on top of the machine cost of a page. A 1,400-page day: about 360 pages read, 1.5 hours of the one machine, about 1.4 kr.
- Stopped, it costs only its stored image (about 1 kr a month). Each start ends with 2 idle minutes (about 0.03 kr).
- One machine reads one page at a time, so on a big day the last matches come about 1.5 hours after sorting.
- When real rows exist, do not estimate: `pnpm ops music-report --days N`, the reading-music column of `cost-report.mts`, and **Notelesing** in the *Kostnad* tab.

What the service build found out about homr 0.7.1 (read from its source, since its docs do not say):

- **Calling it from Python**: `homr.main.process_image(image_path, ProcessingConfig(...), XmlGeneratorArguments(False, None, None))` returns the path of the `.musicxml` it wrote next to the image, and also writes `<image>_teaser.png` there. `ProcessingConfig` takes nine fields, all required (see `HomrReader` in `service.py`); `title_detection=False` is the `--no-title` of the CLI.
- **Weights**: `homr.main.download_weights(False, False, False)` fetches the CPU models into the package's own folder (about 180 MB), and does nothing when they are there. The Dockerfile runs it at build time, so the machine downloads nothing.
- **A page with no music fails with a plain `Exception`**, with one of two fixed texts: "No staffs found" or "No noteheads or clefs found" (a blank page gives the second, after about 6 s). The service names them `NoStaffs` and `NoNotes`.
- **Its output cannot be silenced from Python alone**: it prints through `eprint` to stderr, and ONNX Runtime writes to the file descriptors. `quiet_output()` in `service.py` points descriptors 1 and 2 at `/dev/null` and keeps a private copy of stderr for the service's own log lines.
- **Threads**: the same wrap of `onnxruntime.InferenceSession.__init__` as the study's `sitecustomize.py`, done in-process (`cap_onnx_threads`).
- Not proven before the first deploy: the real reader on a page with music inside the service (the tests use a stand-in reader, and the real one was only run on a blank page). No tool that draws an invented tune as a page is installed here. To run the real reader through the service, with numbers only: the `validate-omr` skill.

## Measured on our own pages (homr 0.7.1, 2026-12-09)

One set (27 parts, one page each, 70 bars). The numbers, what it could be used for (score and voices above all) and what must happen before building are in `docs/ideas/musicxml-omr.md`. The owner parked it on 2026-12-09.

In short: key, clef and time signature at the start of a part were right on every pitched part. The bar total was right on only 11 of 27, because of misread multi-bar rest numbers, two staves sharing one row, and percussion (not supported). Note accuracy was not measured.

Run it again with `apps/web/scripts/spike-homr/run.sh <dir> [expected bars]` (the header says how to fill `<dir>/pages`). It takes 9 to 18 s per page on an M2 Max, CPU only, about 2 GB of memory.

Second study, 2026-12-10 (840 pages read, six printer batches): can the music say which piece a page belongs to? Numbers and verdict: `docs/ideas/grouping-by-music.md`. Scripts: `apps/web/scripts/spike-omr-grouping/` (`run-homr.sh` for many pages, `fingerprints.py` for a same-piece score per pair of pages, `mxl.py` a MusicXML reader that prints nothing). What to know before a next one:

- **Note accuracy, best case.** Public-domain string quartet parts drawn as band-like parts (76 pages, clean and scan-like): 99% of bars rhythm-exact, 98.5% pitch-exact, key and clef 76 of 76.
- **Accuracy on real pages without reading them.** Duplicate scans of one page are two blind readings: count the bars where both agree. Wind parts 99.0% of bars (82 pairs), unpitched percussion 88%, multi-bar rest numbers the same on 70 of 88, double barlines in the same bars on 46 of 74. First confirm by stored OCR text that the pair is the same printed page: about a quarter of the pairs flagged as duplicates were not.
- **homr writes a time signature even when the page prints none** (right on 29 of 38 such pages). So "a time signature is printed" cannot tell a part's first page from a later one.
- It writes an empty measure before a repeat start on some pages (17 of 76). Drop empty measures before counting or lining up bars (`mxl.read_bars` does).
- **Same-piece score between two pages** (`llr_sw` in `fingerprints.py`): lines up the bars of two pages and scores equal rhythms and shared dynamic marks. No instrument label needed. On real pages a score above about 26 had no wrong pair inside a batch; the threshold from the clean benchmark (17) is too low. Pieces that share music on purpose score high (a medley and its songs): leave those pairs out when scoring.
- Rhythm alone cannot tell a duplicate from a parallel part or the same part in another clef. That needs pitch.
- Staff width as a share of the page (from `--write-staff-positions`, or from our own detector in `spike-director-score/detect.mts` at 0.14 s a page) is the cheapest same-printing signal: see the idea doc.
- **The bar for a match depends on how many pages are compared.** Every extra reference page is one more chance of a false high score: with our own staff width as the first check and a bar of 15, three reference pages a set gave 0 wrong matches and every reference page gave 10. Tune the bar and the number of reference pages together. Our own staff width is also a little noisier than homr's (median 0.4% apart), so a bar found with one does not carry over to the other.
- Two changes came out of it, both approved on 2026-12-10. Running titles are built (`docs/changes/archive/2026-12-10-running-titles/`; the rule is in the spec, *`groupPages`* → *Running titles*: only a line that prints a page number counts). Matching by music is the other (`docs/changes/archive/2026-12-10-music-suggestions/`; music only for weak pages, behind a `music` flag, homr in a Fly app of its own; see *What is built*).

Traps:

- **homr prints every note it reads to the terminal.** Always send its output to a file and do not print that file. `run.sh` does this.
- It also writes `<image>_teaser.png` next to the input: a picture of the page. Delete it, do not open it.
- With `uvx`, plain `python` is not a tool: use a system `python3 -I` for helper scripts.
- **Several image files in one call are merged into one MusicXML** (written under the first image's name, the others removed, while the log still says "Result was written" for each). To read many pages in one process, pass a **folder**: every image in it gets its own file, and the models load once (about 6 s a page then, measured 2026-12-10 on 4 pages).

Running it on many pages (measured 2026-12-10, 903 pages of six printer batches, M2 Max):

- Use `apps/web/scripts/spike-omr-grouping/run-homr.sh`: it does what the next points say.
- **Several homr processes at once fight over the cores.** homr builds its ONNX sessions with default options, so each process uses every core and spins while it waits. Five at a time, one per folder of 24 pages, gave about 14 pages a minute for the first minutes and 7 over the first half hour (load average 75 on 12 cores, other work running too), which is slower than one process alone. homr has no flag for it and ONNX Runtime reads no environment variable. What works: a `sitecustomize.py` on `PYTHONPATH` that wraps `onnxruntime.InferenceSession.__init__` and sets `intra_op_num_threads`, `inter_op_num_threads = 1` and `session.intra_op.allow_spinning = 0`. With 2 threads and five processes, 627 pages took 31 minutes: about 20 pages a minute, or 15 s a page for one process.
- 63 of the 903 pages (7%) gave no MusicXML: 61 "No staffs found", 2 "No noteheads or clefs found". A folder run goes on after such a page and names it in the log ("An error occurred while processing").
- Where the time goes (homr prints `Segnet Inference time:` once a page and `Inference Time Tromr:` once a staff; grep only those lines): finding staves, barlines and noteheads took a median 1.9 s a page, reading the notes 1.5 s a staff, so about 12 s of a page with 8 staves is note reading (169 pages, five processes at once). Key, clef and time signature come from the note-reading step, not from the first one.
- `--write-staff-positions` writes `<image>.txt`: one row per staff, `class x_center y_center width height` as shares of the page. Staff height and width come from it with no note reading.
- What the MusicXML holds, counted over the 27 files of the first spike: measures, notes, rests, key, clef, time, multi-bar rests, barlines (`light-light`, `heavy-heavy`), endings, dynamics, slurs and ties. No rehearsal marks, no tempo or other words, no printed bar numbers.

## Accuracy in the literature

No engine is close to error-free. A 2026 paper on piano scores measured Audiveris at about 87% and oemer at about 85% on its metric, Soundslice best, and every tool failed on the hard set. homr beating Audiveris comes from a 9-piece informal test. Our own numbers for homr on single-line parts are better than that (see the second study above), but still expect wrong notes on most pages of a wind band part: 99% of bars right leaves about one wrong bar a page.

## What fits Notegruva

- Fits: facts where a few wrong notes do not matter. Bar count per voice (see `docs/ideas/measure-count-completeness.md`), key and clef per part (a part labelled with the wrong instrument), time signature, page order inside a voice, and which piece a page belongs to (`docs/ideas/grouping-by-music.md`: works for wind parts, weak for percussion, scores and covers).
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
| homr's newer reader for multi-bar rest numbers and time signature digits (on `main` since late Nov 2026, not in 0.7.1; not run by us) | https://github.com/liebharc/homr/blob/main/Changelog.md |
| Audiveris stopping early (`-batch -step GRID` or `HEADERS`: staves, barlines, then clef, key and time per staff, no notes; speed not measured) | https://audiveris.github.io/audiveris/_pages/guides/advanced/cli/ |
| Bootleg score (noteheads against staff lines, under 1 s a page, MIT, piano only; no work matches different parts of one piece) | https://transactions.ismir.net/articles/10.5334/tismir.70 |
| Measure Map (a ready format for bars, meters and repeats per bar) | https://github.com/measure-map/specification |
