---
name: validate-omr
description: Drive the OMR service (apps/omr) end to end with the real homr reader, against a stand-in web app, and get numbers only (bar counts, timings, failure kinds). Use after changing apps/omr/service.py, bar_facts.py, the Dockerfile or the homr version, before claiming it works. The unit tests use a stand-in reader, so they cannot show that homr itself still loads and reads.
---

# Validate the OMR service

`apps/omr/test_service.py` proves the loop with a stand-in for homr. This skill
proves the other half: the real reader, called the way the service calls it.

## The rules first

Sheet music is licensed, and notes written as text count too.

- The driver prints counts, timings and failure kinds. Do not add anything
  that prints bar facts or MusicXML.
- Do not open an image you pass with `--image`, and never the teaser image
  homr writes (the service deletes its temp folder itself).
- A real page may be read this way on this machine (it goes to no vendor),
  but only its numbers come back. Prefer an invented or public-domain page.

## Run it

From the repo root. The first run downloads homr 0.7.1 and its weights.

```bash
# A blank page: homr loads, runs, and must answer NoNotes (about 6 s a page)
uvx --python 3.11 --from 'homr[cpu]==0.7.1' python .claude/skills/validate-omr/drive.py --blank 2

# A page with music: expect ok true and a bar count
uvx --python 3.11 --from 'homr[cpu]==0.7.1' python .claude/skills/validate-omr/drive.py --image <page.png>
```

Flags: `--blank N`, `--image PATH` (repeatable), `--idle SECONDS` (default 3),
`--threads N`, `--page-seconds N`, `--service-dir` (default `apps/omr`).

The summary on stdout:

| field | good |
|---|---|
| `exit` | `0` (the service's own exit code) |
| `downloads` | equals `handedOut` |
| `results[].ok` / `bars` | `true` and a number for a page with music; `false` and `error: "NoNotes"` or `"NoStaffs"` for a page without |
| `results[].ms` | about 6,000 for a blank page, 9,000 to 18,000 for a full page on a laptop |
| `stopped.stopReason` | `idle` |
| `unauthorized` | `0` |

The service's own log lines come on stderr (`ready`, one `page` per page,
`stopped`). They must hold ids, timings and failure kinds only. Nothing else
may appear on stderr: if homr's output shows up, `quiet_output()` is broken.

The driver exits 1 when a page got no answer, the service failed, or a call
was refused.

## In the image, with no network

Proves the Dockerfile: the weights are baked in and nothing is downloaded.

```bash
docker build -t notegruva-omr:local-test apps/omr
```

```bash
docker run --rm --network none --memory 4g --cpus 2 -v "$PWD/apps/omr:/src:ro" -v "$PWD/.claude/skills/validate-omr:/drive:ro" notegruva-omr:local-test python3 /drive/drive.py --service-dir /src --blank 2
```

```bash
docker rmi notegruva-omr:local-test
```

The image is about 640 MB and the build takes a few minutes: run it in the
background.

## What this does not cover

- The web app's side (`/api/omr/*`, the queue, the pass): `omr-routes.db.test.ts`,
  `omr-jobs.db.test.ts` and `music-pass.db.test.ts`.
- A page with music, unless you have an image to give it. No tool that draws
  a tune as a page is installed here, and fetching one with `uvx` was refused
  by the auto-mode check on 2026-12-10. Until the first deploy, the real
  reader has only been run on blank pages.
- Production. After a deploy, look for a `page` line with `ok: true` in
  `fly logs -a notegruva-omr`, and run `pnpm ops music-report --days 1`.

The driver reuses `FakeApp` from `apps/omr/test_service.py`, so a change to
the contract is made there once.

## The deployed service (first deploy 2026-12-10)

Read-only checks that it is healthy. A good start logs `ready` (about 1 s) and, with
nothing queued, `stopped` with `reason: idle` after two minutes. A `claim-failed` line
means the web app refused or could not be reached (`OMR_SECRET` differs: compare the
digests in `fly secrets list` of both apps).

```bash
fly logs -a notegruva-omr --no-tail | grep '"event"'
.claude/skills/diagnose/prod-sql.sh "select recorded_at, duration_ms, detail from stage_timings where stage = 'machine.life' and detail::text like '%omr%' order by recorded_at desc limit 5"
```

`pnpm ops music-pass --execute` from a laptop: `pnpm env:pull` does not pull `OMR_SECRET`
or `OMR_MACHINES_TOKEN`. Without the first it queues nothing, without the second it
starts no machine (`fly machine start <id> -a notegruva-omr` does).
The laptop's run only checks that `OMR_SECRET` is set, it never sends it, so any value will do:

```bash
OMR_SECRET=only-checked-for-presence pnpm ops music-pass --batch <id> --execute
fly machine start <id> -a notegruva-omr
```

First real run (2026-12-10, a batch with mostly percussion pages): 52 pages in 9.5 minutes, about
11 s a page, all read at the first try, about 0.2 kr. Of 14 pages with a candidate set, 5 got a
suggestion (scores 11 to 28), all right by the printed text; 3 of the 5 had no text suggestion.
None reached 30, so none was placed. To judge a run, compare `music_matches` with what the page
prints (`rawLines`: the footer, movement names), never with the page itself. `scored_at` is
set for the whole batch at the end, so count `status = 'done'` to follow the progress.

### Reading every page, not only a batch's unsorted ones (2026-12-10)

`pnpm ops music-read-all --org <id> [--waiting 100] [--execute]` queues pages that have no
`omr_jobs` row, shown ones first, and fills the queue up to `--waiting`. Run it again until
nothing is left. It can place or suggest nothing: its jobs carry a batch id that no batch has,
so `finishMusicPass` stops at "no such batch" (`lib/music-read-all.ts`, proven in its db test).
Run `music-pass` on the batches first, and the queue short: a new upload waits behind it, and
a page that waits two hours is given up.

`pnpm ops music-reference --org <id> [--execute]` gives the sets from before 2026-12-19 a music
reference (two matching voices, `lib/music-reference.ts`). It only marks the sets; the minute sweep
does the work, so no `OMR_SECRET` is needed on the laptop. Run it again without `--execute` to follow it.

`music-pass` measures the staff width of every page in the batch that has none, from storage,
in the dry run and again with `--execute`: 747 pages took about 7 minutes each time. Run it in
the background.

Second real run (2026-12-10, 747 pages in the batch): 122 read in 29 minutes (14 s a page), 0 placed,
20 suggested, only 8 right. So do not expect the first run's 5 of 5. What to know when judging a run:

- A suggestion can be wrong up to a score of about 19. All 12 wrong ones were pages of one piece whose own
  set was not a candidate (its staff width was more than 1% off), so the best of the wrong sets won.
- Compare `read` in the log line `music pass done` (`fly logs -a notegruva`) with the pages queued. It said
  121 of 122: `readBarFacts` leaves out a page whose blob could not be fetched, and a verdict is written
  once, so a hiccup in storage changes the answer for good.
- `.claude/skills/diagnose/music-scores.mts <batchId>` works out every candidate's score again and shows
  what the staging area offers. A difference from `music_matches` means the app judged with a page missing.

Four batches on 2026-12-10 together (267 pages read): 1 placed, right (score 169). 40 suggested: 13 right,
26 wrong, 1 the printed text cannot settle. Right ones scored 9 to 26, wrong ones 8 to 16, so no single
level splits them. The usual wrong one is a page whose song has no set in the batch, and it often prints its
own song name (a player's folder of single pages from many songs gave 7 of them).

To use the readings once an org's pages are read: `.claude/skills/diagnose/music-check.mts` (usage in its
header). `copies` compares every hidden page with the page it hides behind (a true copy has the same
rhythm and pitches in nearly every bar). `sets` scores every page against every set and lists pages whose
music fits another set better. `twins` lists shown pages of one set with the same music: copies nobody hid, a page
with no part name whose part a named page gives away, or two versions of a part (treble and bass clef baritone) that
are both real. All are leads to check against the printed text.

To act on the leads: `pnpm ops apply-sort-plan` (usage in its header) moves pages and merges sets from a plan file.
Rehearse it first on a local copy: the diagnose skill, *Rehearse moves and merges*.

What `sets` was worth over 2,666 pages (2026-12-11), checked against the printed text: for an unsorted page, 25 or
more was the right song 36 times of 38; between 20 and 25 about half; below 20 do not trust it. For a sorted page,
a lead of 20 or more over its own set was nearly always real, under 10 mostly noise (drum parts, pages with few
bars). Two things to read past: many leads between the same two sets, in both directions, mean one song split
in two sets; and the best set can be wrong while the song is right, when that set holds a stray page of the song.
A page with no name is settled by the page before it in the same scan (`source_id`, `source_page_number`).
