---
name: diagnose
description: Diagnose a real note set (app.notegruva.no/notesett/<id>) - wrong instrument, voice, cover or page category, voices split over several rows or grouped wrong, wrong duplicates, missing voices, wrong title - or a batch that was sorted into too many or too few note sets, plus pipeline hangs, failures and performance, and a blank or stuck page in the web app or the "gjør seg klar" splash, using direct prod DB queries, a voice-table replay, an analyze replay and a batch-grouping replay that prove a fix on the real OCR, a parser and grouping probe for made-up labels and pages (no database), a census that runs today's parser and grouping over every stored page, a list of known weak spots in voice reading and page sorting (also for a false "Mangler stemmer"), the dev API and server logs. Load whenever a bug report names a note set or says an upload made the wrong sets.
---

# Pipeline Diagnostics

## Never open a real page image: look at a masked copy (owner rule, 2026-11-20)

Sheet music is licensed. The staves and notes of a real page must never reach an AI model, and an agent that opens an image sends it to one. OCR text is fine: `rawLines`, `lines` and the stored stage results need no image.

To look at a page, make a masked copy and open that:

```bash
npx tsx .claude/skills/diagnose/mask-page.mts --out <scratchpad>/masked "<preview_blob_url | cleaned_blob_url | raw_blob_url | local image>" [...]
```

It covers every staff with a grey block and keeps the rest of the scan: title, part name, credits, footer, the label beside a staff, the store's order line up the margin. One line per page says what it wrote: `masked, 11 staves covered, 63% of the page`. It works on a page lying on its side, upside down or tilted, takes 2 to 5 seconds a page, and needs core built (`pnpm --filter "@notegruva/core..." build`).

- **`TEXT-ONLY`** in that line means the page could not be covered safely (a staff was still found after covering, or the file is no image). The file then holds no pixel of the scan, only a drawing of the OCR lines. Pass them with `--lines <json>`: the extract stage's result for the page (`rawLines`, `pageHeight`, `pageWidth`).
- **What the grey hides besides notes:** everything within about three staff spaces of a staff (a tempo mark, a rehearsal number, a credit printed close above the first staff), and more where a high note needs it. Read those from `rawLines`. A ruled table can be covered too, and on a cover the photo band often is.
- **What it can miss:** a stub of staff shorter than 5% of the page's short side at the very edge (a sliver of the next page). The cover is checked twice (its own search again, then the pipeline's `detectMusicRegions`), but it is a mask, not a proof: if a masked copy still shows notes, stop looking at it, tell the user, and add the case to `packages/core/src/mask/mask.pixel.test.ts`.
- **Notes written as text count too** (agent's reading of the rule, 2026-12-09, not yet confirmed by the owner). A tool that reads the music, such as an OMR engine, puts the notes in its output: the MusicXML file, and often the terminal as well. Send that output to a file and print only totals from it (bars, key, clef, time signature). homr prints every note it reads to the terminal unless told otherwise. See the `omr-docs` skill.
- **The unmasked files stay for the tools.** `fetch-source-page.mts`, `probe-orient.mts`, `probe-regions.mts`, the replays and the fixture pages in the private fixtures folder (`~/notegruva-fixtures`) work on real pixels on this machine, and that is fine: read their numbers and text. Only a model must not see the pixels.

**The gate.** `.claude/hooks/sheet-image-gate.sh` (a PreToolUse hook) refuses to Read an image or PDF unless the file carries the mark the mask tool writes, or sits in a folder of app assets. It also refuses a browser tool that opens a stored page image directly (the blob bucket or `/api/files/<id>/image`). The screenshot tools mark what they shoot (Storybook draws fake sheets). For any other image that shows no sheet music: `node .claude/hooks/mark-image.mjs --not-sheet "<what it shows>" <file>`. Never mark a page that way.

**What no hook can stop:** a browser screenshot of the real app with pages in view (a note set, the staging area, the lightbox). Do not take one. Read the page as text (`read_page`, `get_page_text`), or shoot the same view in Storybook.

**A video or photo from the user (a phone filming the iPad, a screen recording):** the mask is made for scans and does not cover it. On 2026-12-13 a 360x480 phone video of the lightbox came out "masked, 0 to 3 staves covered" with whole staves still in view: the staves are small, blurred, tilted and lie on a screen, not on paper. So do not open its frames, masked or not. Instead:

- Ask the user what they saw (stutter while the finger moves, a hitch when the page lands, a blank or blurry page, slow taps), and reproduce it in Storybook or an emulated device, where the pages are fake.
- Numbers from the frames are fine, the pixels are not. There is no ffmpeg on this Mac; `swift .claude/skills/diagnose/video-frames.swift <video> <empty dir>` writes one PNG a second with AVFoundation and prints duration, size and fps. Use the frames only for measured numbers (for example frame-to-frame difference to time a hitch), never Read them.
- If the video shows nothing but app chrome (a menu, a dialog), a frame can be marked with `mark-image.mjs --not-sheet` after a check that reports no staves, but a video of a note set always has pages in view.

**Changing the mask** (`packages/core/src/mask/`): measure before you look. A mask you just changed may not cover what it should, and then a masked copy is an unmasked page.

1. `mask.pixel.test.ts` runs on a made-up sheet (`fixtures/synthetic-sheet.ts`) that knows which of its pixels are music, so a test can demand that every one is covered. Add the case you are fixing there first (a new `SyntheticOptions` switch).
2. `npx tsx .claude/skills/diagnose/mask-check.mts --sheet <scratchpad>/sheet.png ~/notegruva-fixtures/packages/core/src/{orient,clean,split,ocr}/fixtures ~/notegruva-fixtures/packages/core/src/pipeline/stages/fixtures` gives numbers for every real fixture page: staves, cover, ink still visible inside the pipeline's music bands, header ink hidden. Its header says how to read them. Run it with `--raw` too (pages as scanned: sideways, tilted).
3. Only then open the small contact sheet it wrote, and after that a full masked page if a detail matters.

Two misses found this way on 2026-11-20, both now tests: two staves that markings between them joined into one stack of twelve lines (thrown out as a "table" until a table had to be evenly spaced), and the hairline staves of a full score (read in pieces until the smoothed search and the fill between pieces of one staff). A rule that drops something as "not a staff" is where the next miss will be: prefer covering.

**Testing the gate:** a hook added or changed in `.claude/settings.json` is not live in the session that changed it. Pipe sample tool calls into the script (`printf '{"tool_name":"Read","tool_input":{"file_path":"..."}}' | .claude/hooks/sheet-image-gate.sh; echo $?`, 2 means refused), then prove it in a fresh session: `claude -p "Call Read once on <an unmarked blank PNG> and say if it was blocked" --max-turns 6 --model haiku --output-format json`. That session's final answer may be the stop hook's close-gaps line, which still says what happened. Use a blank image for this, never a page.

## Writing down what you find: the repo is public

A finding that goes into a doc, a skill, a change folder, a commit or a PR is read by anyone (public repo since 2026-12-05, rule in the `dev-env` skill). Leave out production ids (batch, note set, file), member and sender names, and org details. Write "one batch" or "a set in prod", and keep the id in the session. Counts, stage names and song titles are fine. Check before you save: on 2026-12-10 a batch id went into this skill with a measurement and had to be taken out again.

## Before theorizing: read the DB

When the user reports a specific wrong-result bug (wrong cover, wrong instrument, wrong classification, missing data, etc.), **go query Postgres directly** before guessing from code. All pipeline data — OCR text, per-stage results, `clean_analysis.imageType`, page categories, cover selection — is persisted.

**First call: `.claude/skills/diagnose/prod-sql.sh "<select>"` from the repo root, alone as the whole command.** A raw `psql "$DATABASE_URL"` is refused in auto mode (again 2026-11-18); the wrapper passed at once. It was refused too on 2026-11-20 ("Unauthorized Access", twice, the second time alone as the whole command), in a session whose task was the page mask and not a bug in a named note set, for a query that listed 40 preview URLs. My reading, not checked: the classifier weighs whether the user asked for production data in this session. Do not work around it: tell the user what you wanted to read and why. The raw `psql` lines below are for a session without the classifier.

- **Two sets of one song from one printer batch, the smaller in "Trenger tilsyn" as "similar"**: grouping compares a new run against the group's name only, with `titlesMatch` (Levenshtein 0.8, or containment). OCR word-spacing breaks both: 2026-11-18 batch `P1TOzH5ak2Xov8HrHv8ru` split "THE HUNCHBACK OF NOTREDAME" (instrument list, scanned first, alone) from the cover "THE HUNCHBACK OF NOTRE DAME FRE DME" (0.74, and no containment because of the missing space). The part pages then matched the cover's group. `replay-batch-grouping.mts <batchId>` shows it in seconds. Fixed on branch hk/hunchback-grouping-cba6db with fuzzy containment (the shorter title found in the longer one, spaces removed, a few edits allowed, same 2-word/6-letter guards). Lowering the 0.8 threshold instead would merge distinct songs. Prove it with `compare-grouping.mts` over all saved batches.

- `DATABASE_URL` lives in `apps/web/.env.local` and `psql` is on PATH.
- **Stale `.env.local`**: prod moved from Neon to PlanetScale on 2026-11-16. An older `.env.local` still points at Neon (`current_database()` = `neondb`, newest set days old, the set you look for "does not exist"). Plain `pnpm env:pull` keeps existing values; run `pnpm env:pull --force` to replace them. Check with `prod-sql.sh "select current_database()"` (should say `notegruva`). `prod-sql.sh` sets `PGSSLROOTCERT` to the OS bundle itself, and so do `replay-analyze.mts`, `replay-split.mts` and `eval-titles.mts` (through `psql-env.mts`; use it in any new script that spawns `psql`); a raw `psql` 14 needs `PGSSLROOTCERT=/etc/ssl/cert.pem`, or it fails with "root certificate file ... does not exist". `prod-sql.sh` refuses backslashes, so write `replace(x, chr(10), ' | ')` instead of `E'\n'` regexes.
- **A score page read as an instrument list, or the other way round** (a "Partitur" row that holds a list, a list page under Partitur, a voice list read from staff labels): print what tells them apart for every page of a set with `npx tsx .claude/skills/diagnose/score-features.mts --sets <id>[,<id>]` (no `--sets`: every stored page, about a minute). Columns: stored category, what today's parser says (`now`), names read on all lines and on the header lines, staff labels in the left margin (`left`) and their median gap in line heights (`gap`, a score is 1.8 or more), copy-count lines, an "Instrumentation" heading (`I`), a score heading at the top (`S`). Rules: docs/spec.md, *Score pages and instrument lists*. A score page cut in two by the multi-voice splitter ("(del 1)" / "(del 2)" on a score, the lower half filed as a part): `npx tsx .claude/skills/diagnose/replay-vsplit.mts [--set <id>]` rebuilds every cut page from its slices' raw blobs and runs the checkout's splitter on it (runs Paddle locally, about 2 s a page). For a test fixture, stack the slices the same way and keep the full resolution in grayscale (`packages/core/src/split/fixtures/rail-riffs-score-page.png`, 4 MB): the same page scaled to 1800 px wide was no longer cut even by the old splitter, so the test would prove nothing. Check a fixture by disabling the new check once and seeing it split. The splitter leaves scores whole since 2026-11-17, but slices cut before then stay: list the slices whose sibling is a score and that are not one themselves with `prod-sql.sh "with s as (select f.*, left(f.original_name, strpos(f.original_name, ' (del ') - 1) stem from files f where f.original_name like '%(del %'), g as (select note_set_id, stem from s group by 1, 2 having bool_or(page_category = 'score')) select s.note_set_id, s.id, s.sort_order, s.page_category, s.assigned_instrument->>'name' from s join g using (note_set_id, stem) where s.page_category is distinct from 'score'"` (7 on 2026-11-17: 6 in Rail riffs, 1 in Sòlas ané). Slices are linked only by that name and consecutive `sort_order`; analysis does not see siblings. A member fixes one with "Merk som partitur" in the lightbox (manual, survives re-analysis).
- **Overview (score) part list with odd voices** ("Bass Trombone 3", "Tuba 4", a part missing from it): the OCR can join the time signature or clef glyphs onto a staff label (raw line "Trombone 2 2:"). Read the score page's `rawLines` near the labels before blaming the instrument parser. Seen 2026-11-16 on set `NfT2szZwPNfmlBYP4_iUp` (3/4 time); handled since by `dropStrayScoreVoices` (docs/spec.md, *Staff labels on a full score*). To prove a change to overview parsing on all of prod, save `replay-analyze.mts <id> | sed -n '/== overview instruments/,$p'` per done set before and after the change and `diff -r` the two folders. **Two rows of staves on one score page** (*New kids on the block*, false "trombone 2" and "flute 2", fixed 2026-12-23): the same staff in the other row ("Tbn. 6 D", voice 1) passed for a real lower voice and kept the stray "Tbn. 2". `staffRows` now splits the rows, on `score` pages only: an instrument list whose columns are read across repeats its first instrument too (*The hunchback of notre dame*), and its "Flute 2" is real.
- **Leftovers around a set**: list the neighbours of its pages in the same upload (`original_name` with the next `side N`, any note set). A second copy of a score often has page 1 hidden as a copy in the set and the rest left in "Skanning fra skriveren". To judge a page that may belong to another set, give `music-check.mts copies --pairs` the page and its likely twin there. `twins` inside one set proves little when the parts play in unison: seven different parts of the set above match one page by 90% or more.
- A fresh worktree has **no `.env.local`** — provision it first with `pnpm env:pull --dev` from the repo root (pulls from Fly; needs `fly auth whoami` to succeed — see `.claude/skills/dev-env/SKILL.md`).
- Use the read-only wrapper (it sets `PGSSLROOTCERT` for PlanetScale; a bare `psql "$DATABASE_URL"` fails with "root certificate file ... does not exist"):
  ```bash
  .claude/skills/diagnose/prod-sql.sh "<one select>"
  ```
  It takes one statement per call (no `;`) and no backslashes (so no `E'\n'` in `regexp_replace`; use `replace(x, chr(10), ' | ')` to flatten OCR text to one line): run several calls in one Bash command instead.
- "N nye sider etter forrige synkronisering" on a set page: `countNewPagesAfterSync` (`lib/new-pages-after-sync.ts`) counts live, non-duplicate files created after `external_ingested_at`. Before PR 284 it counted duplicates too, so a re-scan of a synced song showed 115 "new" pages where 113 were scan twins (set `6Spjdm79JVYYfehz3Iy9q`, 2026-12-04).
- In auto mode the plain `psql` read is refused ("Production Reads"). Use the read-only wrapper instead, which `.claude/settings.json` allows: `.claude/skills/diagnose/prod-sql.sh [--csv] "<one statement>"` (run from the repo root). It runs the statement inside `BEGIN READ ONLY ... ROLLBACK`, takes one statement only (no `;` inside, no backslash, since psql's `\!` runs a local shell command) and greps `DATABASE_URL` out of `apps/web/.env.local` without sourcing it. Call it alone, as the whole command: behind `cd … &&` or a variable it does not match the allow rule. The rule is no guarantee either: on 2026-11-11 the classifier refused the bare call three times with the rule in place, while the user had only asked for a review. After they wrote "let's do this using prod data", the same calls passed, also with `--csv` and `> file`. A session started by another session is in the same spot (2026-11-11): its task text said "production reads go through `prod-sql.sh`", and the first call (by absolute path to another worktree's copy, since its own worktree had no `apps/web/.env.local`) was refused. The other session's words are not the user's. Build and test from the lines in the task first, commit, then ask once. So when a task needs prod data and the user has not said so, do not retry: work with `probe-parser.mts` (below, no database) and ask them to say that prod data may be read.
- The env a prod machine really runs with (Fly secrets override `fly.toml` `[env]`): `.claude/skills/diagnose/prod-env.sh [--group web|worker|sync | --machine <id>] VAR ...`. It refuses names that may hold a credential (KEY, SECRET, TOKEN, URL, ...) and needs a started machine of the group.
- If the user gives a note-set id, query that directly. If they don't but describe a recent issue, grab the most recent note set:
  ```sql
  SELECT id, title, created_at FROM note_sets ORDER BY created_at DESC LIMIT 1;
  ```
- Useful tables:
  - `note_sets` — title, `cover_file_id`, `pipeline_status`, `metadata`, `expected_instruments`.
  - `files` — `page_category`, `page_category_source`, `assigned_instrument`, `clean_analysis` (JSONB with `imageType`, `isBlank`, etc.), `duplicate_of_id`, `sort_order`.
  - `stage_runs` — per-stage results. `stage_runs.result` JSONB holds extract OCR text & lines, orient signals, analyze output, etc. Filter by `stage` and `file_id`.
  - `stage_timings` — per-stage **durations** (performance history), separate from `stage_runs`. For "why is it slow / where does the time go", see [Querying stage timings](#querying-stage-timings-performance).
- Wrong or missing **title**: read the note-set analyze run (`stage_runs` with `stage='analyze' and file_id is null`). `result->>'source'` is `llm` or `heuristic` (for credits/metadata); `result->>'titleSource'` (runs from 2026-10-25) says where the title came from: `headers` (clear page-header vote), `llm` or `heuristic`; `result->>'llmError'` says why the LLM was skipped (also a `pipeline` warning in Sentry). Runs before 2026-10-25 have no `llmError`, so a 28 ms `executeAnalyzeStage` row in `stage_timings` is the only sign the LLM never answered. Plain `console.error` lines (the `[analyze] ...` ones) never reach Sentry and `fly logs` keeps only recent output, so old failures can't be read after the fact; only `logger(...)` warn/error calls become Sentry events (project `notegruva-web`; the Sentry MCP connected in Claude sessions reaches only org `projectx-as`, which has no such project (checked 2026-10-28), so read events from the user's alert email or ask them). Per-page parsed titles: `replay-analyze.mts <id> --titles`.
- Changing how titles or credits are picked (all sets, not one): `npx tsx .claude/skills/diagnose/eval-titles.mts [id ...] [--llm]` prints, per done set, the stored title, the analyze result (LLM or heuristic) with credits, the part-page header vote, what the heuristic path computes now, and the most common page titles. `--llm` also runs the real Haiku call (one per set, mind the rate limit; it sends the set's OCR text to Anthropic, so use it only on sets from an org with the `ai` feature flag, see the privacy-docs skill) and prints the final title, its `titleSource` and credits. Findings 2026-10-25 (4 sets): the header vote was right on all 4, the heuristic's cover-first pick was wrong on 2 ("Kjos concert band", "β SH 4 1"), and heuristic credits are far worse than the LLM's (missing composers, ": Haukson Esplo"). The vote keeps OCR casing ("A CHRISTMAS SUITE").
- Title audit over all sets in one read (no build needed): join each set to its latest note-set analyze run and compare. A stored `title` that differs from `result->>'title'` was edited by hand (there is no other marker). The page-title vote is in `result->'pages'` (`p->>'title'`), so the top titles per set are one more query.
  ```sql
  select ns.id, ns.title, sr.result->>'title' analyzed, sr.result->>'titleSource' tsrc, ns.ingest_title,
         (select count(*) from files f where f.note_set_id = ns.id and f.duplicate_of_id is null) pages
  from note_sets ns left join lateral (select result from stage_runs where note_set_id = ns.id
    and stage = 'analyze' and file_id is null order by created_at desc limit 1) sr on true order by ns.created_at;
  ```
  Findings 2026-11-21 (66 done sets, AI disabled since 2026-11-13): `headers` 47 sets, mostly right; `heuristic` 18, mostly wrong; 2 edited by hand. Causes, biggest first: song books and suites with numbered movements (a movement name wins, or the piece is split into several sets: "17. We Wish You A Merry Christmas", "VI More Like a Canon"); noise winning with 2 or 3 votes when most pages have no title ("Staccato", "(stagger breathing)", "Org.", a composer name); a title cut at a line break or glued to the composer or instrument line; all-caps titles sentence-cased so names lose capitals ("Fairytale of new york").
- **A set named after a movement or one song of a book** ("17. We Wish You A Merry Christmas", "VI More Like a Canon", "“O (from O)" - Composed by …"): movement titles (`isMovementTitle` in `@notegruva/parser`: number and dot, roman numeral, a whole line in quotes) are known since 2026-11-21 (spec, *Movement titles*). They still cut files and keep pages together, but do not name a set, and a song learns the movements read inside it (`movements` on the group) so a file that reads only the movement joins it. If one shows up as a set name again, check first that some page of the set reads another usable title: with none, the movement is the fallback by design. Traps for any change here, all in batch `Tb2YiwFYBQ5oRkIZvLkTS`: treating movements as no title drops the Kadlec carol book (8 pages) into *A Home Alone Christmas*; letting a medley learn a quoted song it shares with a real set merges *When Christmas Comes to Town* (Esplo) into *The Polar Express*. Also replay `JtdSTiWdYYZqj9L7C0Wfs` (*Cirque Du Soleil*: back sides scanned as their own files, one after another song) and `bbc8MtJ23B0e0bbhRBOcj` (*PLAY*). A cheap way to try a title rule before writing code: `replay-batch-grouping.mts <batch> --save x.json`, edit `evidence[].pages[].title` with a script, replay with `--load`, diff the `groups:` blocks. `eval-titles.mts <setId ...>` shows what the set-title pick gives now; "heuristic now" on sets `3o_Yj2eHfkWRMDc_LMRQY` and `hW8n2PqLA9yrWE99AutNd` is a junk cover line ("D e e e M C 4 1", "D o 0") on main too: a cover with an unusable title still beats the header vote.
- **Too many note sets from one upload / scan session, titles that are tempo marks, dynamics or part labels** ("Slower", "56 Gently", "K 3rd Trb."): that is batch grouping, not analysis. Find the batches first: `ingest_batches` (one row per drop / printer session / email, `channel`, `status`, `outcome` jsonb with every set it made), `ingest_batch_documents` (one row per uploaded file, `sort_start`), and on `note_sets` the columns `ingest_batch_id`, `ingest_title` (the normalized OCR title grouping matched on), `review_reason` / `review_candidates`, `duplicate_checked_at`. List a day's sets with `SELECT id, title, ingest_title, ingest_batch_id, review_reason FROM note_sets WHERE created_at > now() - interval '1 day' ORDER BY ingest_batch_id, created_at`. Then replay the grouping offline with `apps/web/scripts/replay-batch-grouping.mts <batchId>` (see `.claude/skills/validate-sftp-ingest/SKILL.md`; it imports core's `dist/`, so run `pnpm --filter "@notegruva/core..." build` first or it dies with `ERR_MODULE_NOT_FOUND`), which prints each page's parsed title, page type (`*` = credited) and the groups `groupPages` makes now; re-run it after a code change to prove the fix on the real batch. A printer session longer than its quiet time (5 min) becomes several batches, and the same song across batches is at most flagged `similar` for review, never merged: that is by design. Findings 2026-10-25 (3 batches, 2 songs, 13 sets): fixed on branch `hk/grouping-noise-titles` (noise-word list, credit-less covers are part pages, titles need weight 2, tolerant arranger surnames, duplicate re-check when the title changes). Findings 2026-10-29 (batch `Lw52REMaX2R8GdZEHhexR`), fixed on branch `hk/grouping-label-titles-scan-order`: an instrumentation-list overview page titled by its first entry ("2-Bb Tenor Saxophone") started a one-page set (instrument names are now notation words; `matchInstruments` is no good for this, it also matches "Trumpet Voluntary"), and an untitled page joined the newest group instead of the one the previous file joined. Which upload file went to which set, in one query: `select d.name, n.title, count(*), min(f.source_page_number), max(f.source_page_number) from files f join ingest_batch_documents d on d.id = f.batch_document_id join note_sets n on n.id = f.note_set_id where d.batch_id = '<batchId>' group by 1, 2 order by 1, 4`. A replay can disagree with `ingest_batches.outcome` and still be right: after analysis, `lib/note-set-duplicates.ts` merges sets of one batch that got the same analyzed title, so a split that grouping made can disappear from prod (seen 2026-10-29, batch `Y2eOgXa-REIbQVn-u2Yiy`: the replay makes a 1-page "3 young band" set, prod has one set). Its log line is `info`, which does not reach Sentry. Sweep of all 591 pages of 2026-10-29: 60% had no usable title and were placed by scan order only; 2 of 7 title pages had a wrong title; credit lines ("By ROBERT W. SMITH (ASCAP)"), the band's ownership stamp ("TILHØRER", "STORE BERGAN SKOLEKORPS") and store watermarks ("Order NNN | copies purchased by") pass `usableTitle`, and a stamp can become a strong title that pulls other songs in by containment. Footers (catalog number like `BDM00030`, "© year publisher") were on 65% of the untitled non-blank pages and unique to one song each: grouping now uses them (`footerFingerprints` in `@notegruva/parser`; the replay prints them per page). They sit at 97-100% of `pageHeight` (`centerY / pageHeight`); digit runs higher up ("992000" at 0.24 on an overview) are notation, and a bare number in the footer is a store order number. Before changing how they are read or used, run `npx tsx --env-file=.env.local scripts/footer-fingerprint-sweep.mts [--sets]` (from `apps/web`): coverage per kind and every fingerprint shared by two songs (a collision). A catalog number like `BDM00030` is zero padded, so do not filter "repeated digits" on it (that dropped it once).
- **Reviewing a whole scan day** (many batches): list the day's batches with doc counts and `jsonb_array_length(outcome)`, replay each batch into a scratch file, then summarize which group and set each PDF's pages went to: `awk '/^== /{if(doc)print doc; for(k in c)printf "    %s x%d\n",k,c[k]; delete c; doc=$0; next} /set=/{match($0,/set=[^ ]+/); s=substr($0,RSTART+4,RLENGTH-4); match($0,/^  g[0-9]+/); g=substr($0,3,RLENGTH-2); c[g" "s]++} END{print doc; for(k in c)printf "    %s x%d\n",k,c[k]}' replay.txt`. A PDF spread over many sets, or one set fed by many songs' titles, is where to look. Pages that "stay unsorted" remain in the batch's staging set (`staging_note_set_id`, title "Skanning fra skriveren", `pipeline_status = 'file_processing'`); they are not in `outcome`. Finding 2026-11-16 (6 batches, ~1,270 pages): one-song PDFs grouped cleanly; a pile of stray Christmas single pages did not, because title-less pages inherited the set of the last titled page in scan order, so two sets swallowed ~8 songs each. Full-score pages have no title header, so a staff label ("Picc." OCR'd as "Pice.") became a title and joined two different scores (Rail Riffs + Mambo, confirmed by the owner), and most score pages stayed unsorted. A publisher's address in the footer ("WI 53213", Hal Leonard) was read as a catalog number and joined a stray page to another Hal Leonard piece. All three are fixed on branch `hk/scanning-noteset-detection-analysis-a67c58` (docs/spec.md, *Scan order counts inside one song only*, *Score pages*, *Footer fingerprints*): scan order now only places a page inside one song, the rest stays loose.
- **Measuring a grouping change** (any edit to `group-pages.ts` or to what `footerFingerprints` reads): do not judge it on one batch. Save every batch that still has pages once, then compare old and new code offline:
  ```bash
  D=<scratchpad>/dumps && mkdir -p $D
  .claude/skills/diagnose/prod-sql.sh --csv "select b.id from ingest_batches b where channel <> 'moved' and exists (select 1 from files f join ingest_batch_documents d on d.id = f.batch_document_id where d.batch_id = b.id) order by created_at" | tail -n +2 > $D/ids.txt
  # one id per line with `while read`: zsh does not split `for b in $ids`, so that loop runs once with every id glued together and saves nothing
  (cd apps/web && while read b; do npx tsx --env-file=.env.local scripts/replay-batch-grouping.mts --save $D/$b.json $b > /dev/null || echo FAIL $b; done < $D/ids.txt)
  git fetch origin && git log --oneline HEAD..origin/main   # must be empty: rebase first, or main's own grouping changes show up as yours
  git show origin/main:packages/core/src/pipeline/group-pages.ts > $D/old-group-pages.ts
  .claude/skills/diagnose/prod-sql.sh --csv "select id, replace(coalesce(title,''), ',', ' ') title from note_sets" > $D/sets.csv
  # the old file imports the parser: point it at the old parser's dist (a copy, with a package.json {"type":"module"} beside it)
  sed -i '' 's#"@notegruva/parser"#"<dir>/parser-old/index.js"#' $D/old-group-pages.ts
  npx tsx .claude/skills/diagnose/compare-grouping.mts $D                    # every batch: sets, unsorted pages, pages that moved
  npx tsx .claude/skills/diagnose/compare-grouping.mts $D --detail <batchId>   # page by page, old and new group
  ```
  16 batches, 2192 pages on 2026-11-17; the save takes a few minutes and reads prod once per batch, the compare runs in a second, so iterate on the compare. The same files from one export, with no database client (`prod-sql.sh` only): `npx tsx .claude/skills/diagnose/save-batches.mts sql` prints the query, `prod-sql.sh --csv "<query>" > $D/batch-pages.csv` runs it (34 MB for 33 batches, 6,888 pages on 2026-12-10), and `save-batches.mts $D/batch-pages.csv $D` writes one file per batch. With `--earlier <dir2>` it also writes each batch together with the pages the batches before it left unsorted, marked `earlier`: use that directory for a rule about pages from earlier batches (the same earlier page shows up in every later batch, so count its moves once). A page's running titles are printed after `~`. Lesson of 2026-12-10 (running titles): the first replay of a rule that looked safe in a study of six batches moved 134 pages and some wrongly, so read every moved page (`--detail`), not the totals, and tally "line read → group joined" before trusting it. A saved file holds the titles, page types and footers as the parser read them at save time: after any parser change (`footerFingerprints`, an instrument alias, title picking), `--load` shows no difference at all, so save again or replay the batch live before trusting the numbers. For a parser change, save every batch twice (old parser into one directory, new parser into another, `pnpm --filter @notegruva/parser build` in between, since the replay imports the built parser) and run `compare-grouping.mts <new-dir> --old-evidence <old-dir>`: old parser plus old grouping against new parser plus new grouping, and `--detail` shows "old title → new title" per page. Run it also on the old directory alone, to prove a grouping change moves nothing when the titles stay. Done on 2026-11-17 for the "hom" alias fix (only batch `Tb2YiwFYBQ5oRkIZvLkTS` moved). Tracing one batch through `groupPages`: copy `group-pages.ts` to the scratchpad, add a `console.log` in `join` and at the top of `resolve` for the pages you watch, and import the copy from a small script; the stack line of each `join` tells which rule placed the pages. What to look for: batches of one song must come out with 0 pages differing; a group whose "now in" names several note sets is a mix (or a song production split); a named group of a few pages with a tempo mark or part label as its title is a junk set, usually cured by a word in `NOTATION_WORDS`. Blank pages have page type `-` and no title; they are ignored in a set, so a group of 66 of them is not a problem. Traps met on 2026-11-17: a title two pages agree on is not always a song (a medley's movements, "156 Mysterioso" on every part), so any rule that lets such a title start a set must be replayed on *Goddess of Fire* and *A Home Alone Christmas* (batch `Tb2YiwFYBQ5oRkIZvLkTS`); a rule that trusts a file's opening pages must be replayed on *The Great Locomotive Chase* (`xmQlwtMGFptMfp5swEOQk`, whose first titled line is a percussion list) and *Sòlas ané* (`50oatAwo6fw4bZ5MhBYbn`, whose first page reads the publisher's logo). A looser segment cut ("the next page that reads a title agrees", skipping untitled pages, so a title on every second page cuts) was tried and dropped the same day: it cut the *Rail Riffs* score at a staff label repeated every few pages ("Pice.", batch `6J-SuDTU87hUBVy4vw6eE`) and a Dutch piece at an unknown part label ("2e KLARINET Bb", batch `h2F-NsX6YmWPQAXnshENE`). Fix how a run is placed instead of where files are cut, and replay those two batches on any rule that trusts two pages agreeing. A rule about files that nothing places (a lone cover, a lone page) must be replayed on *Goddess of Fire* (batch `Tb2YiwFYBQ5oRkIZvLkTS`: its cover was scanned alone **before** its parts) and on batch `Lw52REMaX2R8GdZEHhexR` (the same band scanned the *Spider-Man*, *A Christmas Suite* and *All I Want for Christmas* covers alone **after** their parts). On 2026-11-17 "a cover file stays loose" fixed the first and broke all three of the second; the catalog number was the signal that told them apart. Same day (PR 221): cutting files at every credited part page moved 91 pages (the *A Home Alone Christmas* movements, *Musikk fra TV-serien* split into its movements); acting only inside the placed span (`joinSpan`) moved the 6 wanted pages. A rule that trusts arranger credits must be replayed on *Musikk fra TV-serien* (batch `Tb2YiwFYBQ5oRkIZvLkTS`), where OCR glues two credits into one line. To save every batch for the compare: `prod-sql.sh --csv "select id from ingest_batches where status = 'grouped'"` and loop `replay-batch-grouping.mts --save` over the ids (23 batches, a few minutes).
- **Starting a new analysis from a script does not work for most sets.** Never call `rerunNoteSetPipeline` from a script: it ends in `kickReadyCheck`, and `CLAIM_FANOUT_URL` (the workers' Fly private address) is not in `.env.local`, so the kick runs the whole analysis in the local process against production (with the URL set, a local poke could not reach the workers anyway). Use `apps/web/scripts/reanalyze-sets.mts <id>... [--any-batch] [--write]`: it resets the sets as the button does and leaves the run to production's sweeps. Without `--any-batch` it only takes sets of a batch grouped in the last 24 hours (the batch sweep); with it, any set (the recovery sweep, see the bullet on re-analyzing every set). Before re-analyzing a set in bulk, read `approved_at`, `external_ingest_status` and the pages with a `manual` source or `page_approved_at`: on 2026-11-17 five approved sets already sent to the archive (Locomotive Chase, Jurassic Park and others) had up to 63 hand-edited pages, and were left alone. The hand-edit columns on `files` are `page_category_source`, `assigned_instrument_source` and `ignored_source` (enum `auto | manual`) plus `page_approved_at`; there is no `instrument_source`. One query per set: `select n.id, n.title, n.approved_at is not null, n.external_ingest_status, b.grouped_at, (select count(*) from files f where f.note_set_id = n.id and (f.page_approved_at is not null or f.page_category_source = 'manual' or f.assigned_instrument_source = 'manual')) from note_sets n left join ingest_batches b on b.id = n.ingest_batch_id where n.id in (...)`. The script's window is 24 hours minus a 45-minute margin, counted from `grouped_at`.
- **Asked to re-analyze every set: preview the titles first.** `npx tsx .claude/skills/diagnose/eval-titles.mts` with no ids runs today's title pick on every done set (read-only, about two minutes); compare "stored title" with "heuristic now". A re-analysis writes its title over the stored one (`run-analyze.ts`, `metadataUpdate.title`), so a title a person typed is lost, and while AI is disabled a set analyzed with the LLM gets the heuristic's title and credits instead. On 2026-11-21, after the movement-title fix, 58 of 66 titles stayed, 1 got better ("18 Christmas Songs") and 7 got worse: a hand-fixed "STATUE OF LIBERTY" back to "STATUE OF LIBERTY Thierry Deleruyelle", the approved "Themes from Jurassic Park" to "Jurassic park", three junk cover lines. So re-analyze only the sets the change helps, and tell the owner the rest. That day no batch was grouped in the last 24 hours either, so `reanalyze-sets.mts` refused every set. It now takes `--any-batch`: the reset leaves a set that looks like a lost poke to the recovery sweep (`sweepUnfinished`, lib/ingest-recovery.ts), which covers any set and starts the analysis on a worker. The sweep starts about one set a minute, and after an idle spell the gateway ticks only every 30 minutes, so the first set can wait that long (11 minutes on 2026-11-21). The recovery sweep skips a set that is its batch's staging set (a one-song batch keeps the staging set as the note set: 9 of 58 that day): the script refuses those since the same day, after four were reset and sat in `file_processing` with no page types. Only "Kjør på nytt → Analyse" on the set's page starts them, and the built-in browser may not be signed in to app.notegruva.no (it was on 2026-12-23): open the set's page first, and only if it asks for a login ask the owner to sign in there or to press it. A set with edited pages has the button on the page itself (`find` "Analyser på nytt"), with no menu to open. Find them with `select n.id, n.title from note_sets n where exists (select 1 from ingest_batches b where b.staging_note_set_id = n.id)`. When looping over waves, wait until the wave's sets are `done` and stop if they are not: a loop that moved on after a timeout piled a second wave on a stuck one.
- **Pressing "Kjør analyse på nytt" for the owner in the built-in browser** (done for 9 sets on 2026-11-21, once the owner had signed in in the pane): open `https://app.notegruva.no/notesett/<id>`, wait about 4 seconds (a click before the page is hydrated opens nothing, longer on a set of 300 pages), `find` "Flere handlinger" and click the ref it returns, `find` "Kjør analyse på nytt" and click that. Take the ref from `find` every time: the button was `ref_18` on most pages and `ref_19`, `ref_21` or `ref_22` on others, and a reused `ref_18` hit the "← Notesett" link. Never screenshot the page: it shows real sheet music. On a set stuck in `file_processing` the two re-run items are disabled (`reprocessDisabled` in `more-actions-button.tsx`) and only "Avbryt behandling" is enabled. That one asks with a native `confirm()`, which the pane answers "no" by itself, so set `window.confirm = (m) => m.startsWith("Avbryte behandlingen?")` with the javascript tool first; with no page in work the abort only sets the set to `failed`, and after a reload the re-run item is enabled. Prove each one in the database (`stage_runs` of the set with `file_id is null`), not on the page: one of the 9 (a staging set of 160 pages) went to `file_processing` on the click and never ran, and needed the abort and a second click.
- **Re-analyzing right after a merge**: the analysis runs on the workers, so wait for the code to be live first. `gh run list --branch main --limit 2` shows the "Fly Deploy" run of the merge commit; `gh run watch <runId> --exit-status` blocks until it ends. `flyctl deploy` updates the web, worker and sync groups in one go; check with `fly machines list --app notegruva --json` that every machine's `config.image` has the new deployment tag. A schema change shows in prod only after the web machine boots (`instrumentation.ts` runs the `ALTER`), so a query such as `select enum_range(null::page_category)` is a quick proof that the new release is up. To prove what the run changed, take `reanalyze-diff.sh snapshot <dir> <id>...` before the reset and `reanalyze-diff.sh diff <dir> <id>...` once every set is `done` again: page category changes counted per "old -> new", every voice or duplicate change, and the `voice_summary` before and after (it also saves whether a split suggestion was shown, which nothing else keeps). The sweep runs the sets one at a time (about a minute each on 2026-11-17). A page that loses its type in the diff is usually a new duplicate (`duplicate_of_id`): check its pair's `imageDistance` / `textSimilarity` in the dedupe `stage_runs.result->'duplicates'`.
- **Sorting a printer batch again** (it was sorted wrong and the grouping code has changed since): `apps/web/scripts/resort-batch.mts <batchId> [<batchId> ...]` from `apps/web`, after `pnpm --filter "@notegruva/core..." build`. Without `--write` it is a dry run: where the batch's pages sit now, which sets would be deleted, what stops it (a set that is approved, linked to the archive or being analyzed), and the groups the checkout's code makes. With `--write` it takes every page of the batch back into a new staging set, deletes the sets that leaves empty, and runs the real `groupBatch`; production's sweep then starts the analysis. Give every batch of the session, and get the owner's go-ahead for `--write`: it is a production write that deletes note sets. To try the write path first, copy the org's rows into the throwaway database (`pnpm dev:db`; note_sets, files, ingest_batches, ingest_batch_documents, org_usage, the batch pages' `extract` stage runs and the set-level stage runs) and run it through `scripts/with-local-db.mts` **from `apps/web`** (from the repo root tsx cannot resolve `@/lib`). Checked that way on 2026-11-17 for the three batches of 2026-11-16: no page without a set, no stage run in the wrong set, no duplicate link across sets, and a second run gives the same sets. One page in an approved or archive-linked set blocks the whole batch, and there is no option to leave that set out (2026-11-24, batch `vrelYlkau9BbiZsQWYYsu`: 115 pages in the approved *Jurassic Park*). Use the dry run as the target list instead and reach it in the app: **Slå sammen**, **Flytt til nytt notesett**, **Flytt til notesett…**, then "Kjør analyse på nytt". Two checks first: `groupPages` on the saved evidence (`replay-batch-grouping.mts --save`) gives the page ids of a group, and `select ... where duplicate_of_id in (<ids>) and id not in (<ids>)` (and the other way round) shows whether the pages drag foreign copies along. A new analysis starts without the duplicate links (`clearAutomaticValues`), so pages hidden behind a wrong page come back without a re-sort.
- **Moving pages and merging sets for the owner in the built-in browser** (done 2026-11-24, with the owner's go-ahead). No screenshots: real pages are in view; use `find`, `read_page` with a `ref_id`, and `javascript_tool` to read only. (1) The pane may be hidden with a 0x0 viewport: `resize_window` 1280x900 first, or `read_page` is empty. (2) Pages are `[data-multi-select-id="<file id>"]` with the file name as `aria-label` (`option` refs); click the first one's own `checkbox` ref (from `read_page` on the option), after that a click on an option ticks it. Compare the ticked ids with the wanted ids before moving. (3) Buttons with a `title` are found by the title, not the text: "Sidene blir et nytt notesett" is **Flytt til nytt notesett**, "Samle sidene i ett notesett" is **Slå sammen**. (4) Native `confirm()` is disabled there and returns false, so **Slå sammen** on the home page, **Slett notesett** and **Flytt til usorterte** (whole set) do nothing; do not override it. **Slå sammen med…** in the set's ⋯ menu merges with an in-app picker, and lets you choose which set stays. (5) Move the pages out first and merge after: an analysis in between makes new duplicate links. A set being analyzed can't be moved from. (5b) In the staging area (`/filer?fane=usorterte`) the bar's button is found as "Legg sidene i et notesett"; its picker's rows are not in `find`, so type the title, read `[role=dialog] [role=option]` with `javascript_tool`, and press Return only when the one match is marked "Enter". (6) Read the OCR of every page you are about to move by its own title: the offline grouping put one page headed "YULETIDE FESTIVAL" (`n2l-lvRKzJRjIzwW5XDTc`) into Holiday Cheer. (7) Until 2026-11-24 the first analysis of a set made by **Flytt til nytt notesett** kept the old set's duplicate links (*Holiday cheers* `bfcGW9szkLpTANSsbDhBX` hid "2ND Bb CLARINET" behind the 3rd, with `duplicates: []` in its dedupe run). The ready-check now clears them before a first run; a set made before that needs "Kjør analyse på nytt".
- **Analyze `source = heuristic` with no `llmError`** means the model call was skipped by policy: AI is opt-in per org since 2026-11-13 (the WorkOS Feature Flag `ai`, `aiAllowed()` in `analyze-stage.ts`). Then there are no `llm.call` rows, and `rehearsal.vlm` rows are 0 ms skips, not real calls. Titles like "Ss" or a part label come from the heuristic; the fix for that org is the opt-in (owner's decision), not the parser. But know what the opt-in buys before proposing it: batch grouping never uses AI, and the analyze LLM call (`buildUserMessage`) gets only the OCR text of the pages, no image. A title OCR could not read (an art-font cover) stays unread with AI enabled too; seen 2026-11-17 on the *Goddess of Fire* cover (fixed without AI: a dashed catalog number read anywhere on the page, docs/spec.md *Footer fingerprints* and *The file ends*).
- **Text the page OCR never reads (turned on its side, in a margin)**: the stored `rawLines` hold only text that runs across the page. A store's order line up the left margin ("Ordrenummer 000049457 ...") left nothing in them on 2026-11-19. To see what the extract stage's margin pass reads on pages extracted before it existed (no `marginLines`), run `margin-orders.mts` (header has the `prod-sql.sh --csv` query for a batch's pages; about 0.1 s a page, Paddle locally). `--inject <saved.json> <out.json>` adds `order:<n>` to a `replay-batch-grouping.mts --save` file, so grouping can be replayed with `--load` as if the numbers were stored. That line names the buyer: `--text` masks emails only, so keep its output in the scratchpad. To look at margins by eye, a contact sheet of the left 6% strips turned 90° is quicker than whole pages. In `prod-sql.sh`, an enum column in `coalesce(...)` needs `::text` first (`coalesce(f.page_category::text, '-')`).
- **"A page in Ukategorisert should be in set X"**: the loose pages of a printer/email batch live in the batch's staging set (`ingest_batches.staging_note_set_id`, titled "Skanning fra skriveren"), not in X. Find the page by its OCR (`select f.id, f.note_set_id from stage_runs sr join files f on f.id = sr.file_id where sr.stage='extract' and sr.result->>'ocrText' ilike '%<title words>%' and f.note_set_id <> '<X>'`), then find its line in `replay-batch-grouping.mts` output (the PDF's `== <file>` section, page order) and read the parsed title there. Usually the page read a wrong title (2026-11-17: a two-page cover spread read the dealer logo "HeBu", fixed in `parse.ts` `repeatedTitle`). For a parser title change, prove it with `parse-diff.mts` over a census export (`ocr-census.mts sql` → pages query → `prod-sql.sh --csv`, keep the old `packages/parser/dist` copy first), then rebuild core and re-run the batch replay and `diff` the two outputs.
- **Set not re-analyzed after "Slå sammen", "Hører til…" or "Flytt til…"** (old cover or overview kept, voices from the merged-in pages missing): the target is stamped by `stampPagesAdded` (`lib/note-set-ready.ts`): `pages_added_at = now()` and, when it was finished, `pipeline_status = 'file_processing'`; the ready-check re-runs Phase 2 when `pages_added_at` is newer than the start (`created_at`) of the last note-set run. Compare the stamp with the runs:
  ```sql
  SELECT ns.id, ns.pipeline_status, ns.pages_added_at,
         (SELECT min(created_at) FROM stage_runs WHERE note_set_id = ns.id AND file_id IS NULL) AS last_run_started,
         (SELECT max(updated_at) FROM stage_runs WHERE note_set_id = ns.id AND file_id IS NULL) AS last_run_ended,
         (SELECT count(*) FROM files WHERE note_set_id = ns.id AND status IN ('pending','processing')) AS active
  FROM note_sets ns WHERE ns.pages_added_at IS NOT NULL ORDER BY ns.pages_added_at DESC LIMIT 20;
  ```
  `last_run_started < pages_added_at` with `pipeline_status = 'file_processing'` and `active = 0` is a lost poke: the fire-and-forget claim to a worker (`kickReadyCheck`) never ran the settle timer. Since 2026-12-04 the recovery sweep (`sweepUnfinished` in `lib/ingest-recovery.ts`, every minute from the SFTP gateway while ingest is busy) re-fires it for any set after 2 minutes; before that only `sweepBatches` did, and only for sets of batches grouped in the last 24 h (a page move into a 17-day-old set hung for good). Since 2026-12-22 the poke is checked and tried twice, and an idle worker takes such a set after 5 s (`lib/waiting-sets.ts`), but never a batch's staging set. If one still hangs, "Kjør på nytt" on the set's page. `prod-sql.sh` takes one statement per call (no `;`), so run the note set, files and stage_runs reads as three calls. Runs before 2026-10-26 did not stamp the status, so a stale-but-`done` target from before then is expected, not a bug.
- **Set stuck after a deploy or a machine stop** (pages spin forever, or status stuck in `deduping`/`analyzing`): every merge to main runs `flyctl deploy` (`.github/workflows/fly-deploy.yml`). Since branch `hk/pause-resume-deployment-087e33` a stopping machine hands unfinished pages back to the queue, a Phase 2 run heartbeats its note-set `stage_runs` every 20 s and is re-run when they go 2 min untouched, and `sweepUnfinished` (the gateway's sweep tick, every minute while ingest is busy and every 30 min when idle, + the deploy workflow's last step) re-kicks both (docs/spec.md, *Deploys and shutdown*). Before that, a killed page sat `processing` until someone opened the set, and a killed Phase 2 stayed stuck for good. Find what is still stuck:
  ```sql
  SELECT note_set_id, 'page' AS kind, count(*) FROM files WHERE status IN ('pending','processing') AND updated_at < now() - interval '5 min' GROUP BY 1
  UNION ALL
  SELECT note_set_id, 'phase2', count(*) FROM stage_runs WHERE file_id IS NULL AND status IN ('pending','processing','blocked') AND updated_at < now() - interval '5 min'
    AND note_set_id NOT IN (SELECT note_set_id FROM stage_runs WHERE file_id IS NULL AND status = 'failed') GROUP BY 1;
  ```
  Rows here after a few minutes mean the sweep is not running (is the SFTP gateway up? is `SFTP_INGEST_TOKEN` set as a repo secret for the deploy step?). Logs to look for: `shutdown: handed unfinished pages back to the queue`, `recovery sweep re-kicked unfinished work`, and the Sentry warning `Phase 2 run lost its machine, running it again` (many of those for one set = a run that kills its machine, e.g. out of memory).
- **Review a day of ingestion** ("how did yesterday's scans go"): list the day's batches (`ingest_batches`, `jsonb_array_length(outcome)` sets, documents from `ingest_batch_documents`, whose columns are `name`, `sort_start`, `size`, `received_at`), then export every page in scan order with its first OCR lines and read it top to bottom; that one file shows wrong placements at a glance. Leftover pages sit in each batch's `staging_note_set_id` ("Skanning fra skriveren", still `file_processing`, by design). Then run `replay-batch-grouping.mts <batchId>` per batch for the parsed title of each page. `prod-sql.sh` refuses any backslash, so strip newlines with `translate(..., chr(10)||chr(13), '  ')`, not `regexp_replace(..., E'\\n')`:
  ```bash
  .claude/skills/diagnose/prod-sql.sh --csv "select d.batch_id, d.sort_start doc, f.source_page_number pg, n.title, f.page_category cat, f.assigned_instrument->>'name' inst, (f.duplicate_of_id is not null) dup, f.clean_analysis->>'isBlank' blank, translate(left(coalesce((select string_agg(l->>'text',' | ') from (select l from jsonb_array_elements(sr.result->'rawLines') l limit 6) x),''),200), chr(10)||chr(13), '  ') head from files f join ingest_batch_documents d on d.id=f.batch_document_id left join note_sets n on n.id=f.note_set_id left join stage_runs sr on sr.file_id=f.id and sr.stage='extract' where d.received_at > '<day>' order by d.received_at, f.source_page_number, f.sort_order" > <scratchpad>/pages.csv
  ```
  What to look for in that read (seen 2026-12-03, batches `912Q4dHdIm3lpGCi9qtw9` and `hFOqBOIo_HZ2R9SoigWlv`):
  - A line marked "slice made by the splitter" (`original_name` ends in "(del 2)", no `source_page_number`): the splitter (`packages/core/src/split/index.ts`) cut the page. Up to 2026-12-03 every one of the 46 cut pages in production was a false cut (score pages, cue labels like "Bar. Sax." or "1st Horn", the next tune of a medley). Since then a cut needs the page's heading printed again below it (`repeatsHeading`). `replay-vsplit.mts` replays the splitter on every cut page ("now 1" = left whole); `probe-vsplit.mts [--set <id>]` prints the text and text sizes the splitter's OCR checks read around each cut, which is what to read before changing a rule.
    Pages already stored as two halves are not fixed by a splitter change: `apps/web/scripts/rejoin-split-pages.mts` (dry run by default, `--all` or set ids) stacks the halves back into one page, removes the extra rows and queues the page to be read again. A local script cannot reach the workers, so it queues and lets the recovery sweep start them. When the system is idle that sweep ticks every 30 minutes, not every minute (`SWEEP_IDLE_SECONDS` in the SFTP gateway), so queued pages can sit `pending` that long; the button on the set's page starts them at once. Note for any such script: `ingest_batches.staging_note_set_id` also names real note sets (grouping reuses the staging set as the batch's first set, which is then in `outcome`), so "is a staging set" alone does not mean "holds unsorted pages".
  - A set title that starts with a number in lowercase ("239 snow white fantasy"): an archive number written by hand beside the title. Fixed in the header vote (`withoutArchiveNumber`) when 2 or more pages read the title without it; `eval-titles.mts` before and after shows a title change on every set.
  - A lone instrument-list page left unsorted with a publisher as its parsed title ("BELWIN", `unconfirmed-title` in the replay). Not fixed.
  - A new set that holds a file older than the set: an unsorted page of an earlier batch joined it (`loadUnsortedBatches`), by design. The replay of the new batch alone then says "stays unsorted: no-title" for that group; pass the earlier batch id first to see what production saw.
- **Before changing how the parser picks a page's title**, diff grouping, not only titles: `ocr-census.mts batches` with the old and the new parser source (it imports `packages/parser/src`, no build needed) and `diff` the two outputs. On 2026-12-01 dropping notation lines ("HC", "mf R e • •") from the title candidates fixed Megalovania but moved the tallest pick on hundreds of other pages to other noise: Holiday Cheer split in two, Uprising broke into ten groups. `parse-diff.mts` alone (791 pages, mostly noise to noise) did not show that. To probe one page of a census export, its rows are CSV with doubled quotes: match ids with `/""id"": ""([^"]+)""/` and unquote with `l.slice(1, -1).replace(/""/g, '"')`.
- Prefer `.claude/skills/diagnose/prod-sql.sh "<one select>"` (read-only, allowed without a prompt). Plain `psql "$DATABASE_URL"` against PlanetScale can fail with `root certificate file ~/.postgresql/root.crt does not exist`. `prod-sql.sh` refuses backslashes, so write `chr(10)` instead of `E'\n'` and `like '%side 40)'` instead of a regex with `\(`.
- `prod-sql.sh` refuses any backslash, so the `regexp_replace(..., E'[\\n\\r]+', ...)` examples in this file fail through it. Flatten newlines with `translate(text, chr(10)||chr(13), '||')` instead.
- `.claude/skills/diagnose/prod-sql.sh "<select>"` is the allowed way to read prod. It refuses any backslash (psql meta-commands), so the `E'[\\n\\r]+'` queries below fail there: write `replace(x, chr(10), ' | ')` instead.
- One part split into two voices that differ only in key (e.g. "contrabass clarinet Bb" with p1, a keyless one with p2-p3): the label's key spelling was not read on some pages. Check with `npx tsx .claude/skills/diagnose/probe-parser.mts label "<label>"`, then count parts in a replay: `grep " instrument " out.txt | sed -E 's/.* instrument +//; s/ p[0-9]+$//' | sort | uniq -c` (a name+voice listed both with and without a key is the sign). Seen 2026-12-16 with "B b Contrabass Clarinet" (flat printed apart), set `OaoNLHL0MI5nlZ2jaPsWK`.
- **Evaluate a set's voice grouping** ("is the voice grouping right?"): start with `cd apps/web && npx tsx ../../.claude/skills/diagnose/voice-rows.mts <id> --all`. It prints each row the page shows with its pages as `sort_order:p<pageIndex>[key/clef]`. A row missing a page number while a sibling row has only that page (often both marked `{kort}`) is a split part. Read those pages' first `rawLines` (`string_agg` query above), then run `probe-parser.mts label "<label>"` on the label text to see which voice, key or clef the parser reads. Two parser gaps were found this way on 2026-12-16 (set `OaoNLHL0MI5nlZ2jaPsWK`). First, "Auxiliary Percussion: 3 Toms, Vibes, Shaker" reads as voice 3 (the count before "Toms"). Second, a bare "TC"/"BC" (no periods) after "Euphonium (Baritone)" is not read as a clef, so a page whose clef the image check missed falls into a clef-less row. Both were fixed in `expandParts` (`dropCounts`, `BARE_CAPITAL_CLEF_PATTERN` in `packages/parser/src/instruments.ts`); prove a parser change like these on all of prod with `replay-sweep.sh`. Trumpet, piccolo or other parts with only p1 and p2 are not a gap when no scan in the set (duplicates and ignored pages included) has a "p. 3" label for them.
- In auto mode the permission classifier can refuse `psql "$DATABASE_URL"` as a production read even for a SELECT. Then hand the query to the user to run, or ask for a Bash allow rule; do not route the read through a test or script to get around it.
- `prod-sql.sh` refuses any backslash, so the `regexp_replace(..., E'[\\n\\r]+', ...)` queries below fail there. Use `string_agg(l->>'text', ' | ')` over `jsonb_array_elements(sr.result->'rawLines') l` instead. A `rawLines` entry has `text`, `height`, `centerX`, `centerY` (no `x`/`width`); `result->'imageWidth'`/`'imageHeight'` give the page size.
- **A score page read as one percussion part** (2026-12-12, *That's Entertainment*, Bill Moffit Soundpower, its first score page): the score's wind staff labels are printed sideways, OCR reads only horizontal text, so `rawLines` holds just the horizontal percussion labels ("FIELD DRUMS", "3 PITCH TIMP-TOMS") and the page became drums. `readScoreLayout` cannot fire without the labels. Workaround in the app: lightbox menu, **Merk som partitur**. To see what OCR reads in each direction on a page, `npx tsx .claude/skills/diagnose/ocr-turns.mts <cleaned page.png>` (Paddle only, text out, nothing goes to a model). The change: `docs/changes/archive/2026-12-12-sideways-staff-labels`; turned lines are stored as `turnedLines` on the extract result.
- `fly logs --app notegruva --no-tail` returns only the last ~100 lines (minutes of pipeline output), so a grouping or duplicate-check decision from earlier in the day is gone; reconstruct it from `ingest_batches.outcome`, `note_sets.duplicate_checked_at` (claimed once per title) and the analyze `stage_runs` instead.
- Keep a prod query from writing by accident: `PGOPTIONS='-c default_transaction_read_only=on' psql "$DATABASE_URL" -c "<query>"`.
- **Duplicates can form chains:** 44 prod rows on 2026-11-06 pointed at a page that is itself a duplicate (at most 2 steps). The dedupe stage linked the leaf to the middle page, then voice dedupe demoted the middle page without moving the leaf (fixed in `linkVersion`; old rows last until the set's next re-run). A dedupe stage result does not list voice dedupe's links, so a `duplicate_of_id` missing from `stage_runs.result` is normal. When counting a page's versions, walk to the root (`duplicateRoot` in `lib/page-verdict.ts`) instead of joining `duplicate_of_id` once. Pages hidden by an ignored primary: `files p JOIN files d ON d.duplicate_of_id = p.id AND d.ignored_at IS NULL WHERE p.ignored_at IS NOT NULL AND p.duplicate_of_id IS NULL` (0 rows that day).
- The `GET /api/dev/pipeline?id=...` endpoint is good for stage status and timing. For actual data contents (OCR text, image_type, pageType), go to psql.
- Schema gotchas: `page_category` is an enum of `overview | instrument | cover | score` (since 2026-11-17 a full score's pages are `score` and `overview` is the instrument list; pages analyzed before then are still `overview` until their set is analyzed again; "blank" is `files.clean_analysis->>'isBlank'`, and comparing the enum to `''` or `'blank'` errors). `ingest_batch_documents` has `name` (not `original_name`). The extract result stores no `musicRegions`; see *Title in rawLines but not in ocrText* below.
### "Some sets look off": review every set of a session

When the owner says recent sets look wrong without naming one, review them all before theorizing (2026-11-17: 17 sets, 6 wrong, 7 causes; the write-up is the `prod-review-2026-11-17` memory). One row per set first, then the pages of the odd ones:

```sql
select ns.id, left(ns.title,28) t, count(*) total, count(*) filter (where f.duplicate_of_id is not null) dup,
       count(*) filter (where f.clean_analysis->>'isBlank'='true') blank, count(*) filter (where f.page_category='overview') ovw,
       count(*) filter (where f.page_category='instrument') inst, count(*) filter (where f.page_category is null and f.duplicate_of_id is null and f.ignored_at is null) unlabelled,
       count(distinct f.batch_document_id) docs
from note_sets ns join files f on f.note_set_id = ns.id
where ns.ingest_batch_id in ('<batch>', ...) group by 1, 2 order by 1;
```

Signs that pay off: a title that is a part label, chord symbols or a status bar; many duplicates among live parts (several real parts sharing one wrong label); many unlabelled live pages (unknown part names, e.g. Dutch KLARINET/FLUIT/HOBO); one song split over two sets (score and parts). For the pages, export once with `prod-sql.sh --csv` (set, sort_order, batch document, instrument, voice, dup, blank, `preview_blob_url`, first 120 chars of `ocrText`; strip newlines and commas with `translate(..., chr(10)||chr(13)||',"', '||  ')`, since `prod-sql.sh` refuses backslashes) and read it locally; `contact-sheet.mts` on the same rows with `topFraction 0.4` shows the headers. Test a label or title guess with `probe-parser.mts label|title|page` before reading parser code.

### Title in rawLines but not in ocrText

`lines` / `ocrText` (what grouping and analysis read) drop every OCR line inside a music region, the bands `detectMusicRegions` thinks are staves. When it merges the title block into the first staff system, the page has a title in `rawLines` and none in `ocrText`: grouping sees an untitled page (unsorted, or a set named after junk). Count such pages:

```sql
select left(ns.title,24), count(*) filter (where length(coalesce(sr.result->>'ocrText',''))=0 and exists (
  select 1 from jsonb_array_elements(sr.result->'rawLines') l
  where (l->>'centerY')::float/(sr.result->>'pageHeight')::float < 0.15 and length(l->>'text') > 6)) header_lost
from note_sets ns join files f on f.note_set_id = ns.id join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
where ns.ingest_batch_id in ('<batch>', ...) group by 1 order by 2 desc;
```

Then save the page's `cleaned_blob_url` with `blob-get.mts` and run `npx tsx .claude/skills/diagnose/probe-regions.mts <png>`: a region starting at about 0.03 that covers the header lines' `centerY / pageHeight` is the cause. 2026-11-17: 308 pages in prod (94 in one day's batches), e.g. "When Christmas Comes to Town" (region 0.031 to 0.803 on a part page); the staff-line check fixed most of them.

### Prove a rule change on all of prod: HEAD against the working tree

Four tools compare HEAD's code with yours on stored prod data, read-only, each for one kind of change (they import HEAD's file through `head-copy.mts`, which writes it beside the original under a temporary name and removes it):

| change | tool | what it shows |
|---|---|---|
| parser / analyze (labels, page types, voices) | `replay-sweep.sh <outDir> [--titles]` | every done set's analyze output, before and after, as a diff (needs `PGSSLROOTCERT=/etc/ssl/cert.pem` until the replays set it themselves; HEAD runs from a copy, so you can go on working) |
| parser, credits or grouping (which set a page sorts into) | `batches-diff.sh <outDir>` | the groups of every past upload, before and after (HEAD against your working tree); 13 s once the OCR is exported |
| `usableTitle` (NOTATION_WORDS, noise lines) | `npx tsx .claude/skills/diagnose/compare-titles.mts` | every distinct OCR line in prod (about 20,000) whose title-or-not changes; each one should be junk |
| `detectMusicRegions` (what counts as music) | `npx tsx .claude/skills/diagnose/compare-regions.mts <outDir> [perSet] [maxPages]` | header-lost pages and a random sample per set: regions before and after, and the `ocrText` each gives, rebuilt from stored `rawLines` (`storedMatchesHead` proves the rebuild) |
| `sortPagesInPart` or a page-order hint reader | `npx tsx .claude/skills/diagnose/compare-page-order.mts` | every voice whose shown order changes: today, at deploy, and after an Analyse (hints re-read); the owner wants this list before merge |

Run `batches-diff.sh` for it: on 2026-12-23 a credits fix that looked clean in the sweep moved 2 *Marum* pages and gathered 15 of *Children of Sanchez*. A parser change also moves grouping (titles and page types are its input), and `replay-sweep.sh` does not show that: on 2026-11-24 a title fix left every set's labels right but dropped one page out of its set. Compare all batches with `compare-grouping.mts --old-evidence` (about 10 minutes for 26 batches):

1. Copy the HEAD build first: `cp -R packages/parser/dist <dir>/dist-old`.
2. With your build, save every batch into `<dir>/new` (`replay-batch-grouping.mts --save`, from `apps/web`).
3. Replace `packages/parser/dist` with `dist-old`, save every batch into `<dir>/old`, then `pnpm -r build`.
4. Copy HEAD's `group-pages.ts` to `<dir>/new/old-group-pages.ts` and change its `"@notegruva/parser"` import to the absolute path of `<dir>/dist-old/index.js`; outside the repo the package name does not resolve ("Cannot find module").
5. `compare-grouping.mts <dir>/new --old-evidence <dir>/old`.

A sweep over stored data does not show an extract-stage change: stored `ocrText` stays as it was until the page is extracted again. After a change to `detectMusicRegions` or `headerLines` is merged, `apps/web/scripts/backfill-header-lines.mts` (dry run first, `--write` with the owner's go-ahead) rebuilds the stored text of all prod pages without OCR; then re-sort the affected printer batches (`resort-batch.mts`) and re-run Analyse on the other changed sets. Dry-run the re-sort again after the backfill, not only before: restored headers bring in new lines that can pass as titles. On 2026-11-17 a copyright notice and a cut "nged by PAUL LAVENDER" credit would have split 49 pages off A Home Alone Christmas; two `usableTitle` rules (more than 12 words, a cut credit) fixed it before the write. And a background command started from a subfolder fails quietly in its log (a relative path in it no longer resolves): start long runs from the repo root and read the log's first lines.
- **"When and who uploaded this set?"**: *when* is `note_sets.created_at` plus `ingest_batches` (`channel`, `created_at`) and `ingest_batch_documents` (`name`, `size`, `received_at`) of its `ingest_batch_id`. *Who* is not stored for home-page uploads: no table has an uploader column (checked 2026-10-29 via `information_schema.columns`; only `note_sets.approved_by`, `org_allowed_senders.added_by`, `sftp_accounts.username` exist). For `sftp` the account narrows it, for `email` the sender. The org's name and members live in WorkOS, and the `.env.local` from `pnpm env:pull --dev` has no working `WORKOS_API_KEY` (401), so that lookup needs the prod key. A set titled "Opplasting" is the batch's staging set, not a real note set; after grouping its id lives on as one of the outcome sets (`kind: "new"` in `ingest_batches.outcome`), so a link the user sent earlier can later show a different title and only some of the pages. `files.status` is an enum: cast to `::text` before `string_agg`.
- In a worktree with no `.env.local`, run `pnpm env:pull --force` from the worktree root (pulls from Fly, takes seconds). Do not copy the main checkout's `apps/web/.env.local`: on 2026-11-17 it still pointed at the old Neon database, and `prod-sql.sh` refused it.
- `prod-sql.sh` reads the `.env.local` of the checkout the script itself lives in. The main checkout may be too old to have the script at all (2026-11-17). So from a worktree without one, pull env as above, or call another worktree's copy by absolute path (`/…/worktrees/<other>/.claude/skills/diagnose/prod-sql.sh "<select>"`, still as the whole command). `voice-rows.mts`, `replay-analyze.mts` and `replay-sweep.sh` find the database through their own checkout and do not work that way: for one set, export with the wrapper instead (the census `pages` query with `and f.note_set_id = '<id>'` added gives the stored OCR; `ocr-census.mts pages` on it prints stored voice against voice now, which answers "does a re-run change anything").
- A note set a person is looking at changes while you read it (pages ignored, duplicates swapped): two reads minutes apart can differ. Note the time of each export.

### Missing title, part name or staff: did the scanner cut it? (added 2026-11-05)

Before blaming crop or OCR, compare with the original. Originals are kept for seven days (`files.original_expires_at`) at `<prefix>/original/<fileId>.png` beside `cleaned/`. The retained source PDF is at `<prefix>/source/<sourceId>.pdf`. `pdfinfo -box` gives the PDF page size, crop box, and rotation. Letter is 612 × 792 pt, A4 about 595 × 842 pt, and A3 about 842 × 1191 pt. The *Scan check* section in `docs/spec.md` explains why Letter and A4 can cut oversized band parts. To check our own crop, redo it on the original with `sharp(original).rotate(orientation + skewDeg, { background: "#ffffff" })`. Use `orientation` and `skewDeg` from the page's `clean` stage run, then scale `crop` by `width / 800`. This matched every stored cleaned page in a 53-page upload. `files.scan_cut` holds what the check saw. Pages from before 2026-11-05 have no such record.

**Find the deployed storage before looking on a disk.** For a separate Fly deployment, verify its attached database in Fly. For Fly Managed Postgres, use an authorized `reader` and `fly mpg connect <cluster> --database <database> --username <reader> --file <query.sql>`. Wrap the query in `BEGIN READ ONLY` and `ROLLBACK`, and filter by the requested set's `note_set_id`. Read `files.id`, `source_id`, `source_page_number`, `original_expires_at`, and `scan_cut`. Keep the CLI profile outside the checkout and keep production IDs and downloaded evidence in a private scratch directory.

For blob reads, check `getStorage` in the running image and the presence of its storage settings. A deployment whose `createLocalStorage` uses `TIGRIS_BLOB_BUCKET` resolves both `storage_mode='local'` and `local:///` references through private Tigris. It uses `BLOB_PATH_PREFIX` for the object keys. No matching files on a Machine's disk is expected in this configuration. Use the authorized S3 client on the running app Machine to `GetObject` the exact original PNG and source PDF keys above. The Tigris client uses region `auto`, `TIGRIS_ENDPOINT`, path-style addressing, and the app's `TIGRIS_ACCESS_KEY_ID` / `TIGRIS_SECRET_ACCESS_KEY`. Transfer the bytes over the authorized SSH connection to private scratch and keep the credentials on the Machine. Confirm which objects were copied before opening a masked image or running a pixel probe.

**Check what ink fired `detectScanCut`.** Its edge is in the unrotated image. Map it to the upright page using the PDF rotation or the orient stage, then locate the trigger in the outer strip with local OCR and compare it with the music region. To isolate a suspected footer, mask only its text boxes in a scratch copy and repeat the check in the original orientation. All 11 flags in one rotated PDF cleared when the footer text boxes were covered. For missing voice labels, compare the stored `ocrText` and `rawLines` before trying new OCR. Test the exact header with the parser, including punctuation such as `Part 1, Bb`, clef notation such as `Part 4, B.C.`, and instrument aliases such as `Bass Guitar`.

A set with leftovers after a rescan is the same cause seen from the other side (2026-11-09, set `4AiMZ2mamfd97EJ2UltwG`: 32 active pages with no label, scan-only rows "oboe solo", "horn solo", "bells", and 4 rows whose page 1 lacks its last staff). Find the scan format of each upload before reading any parser code:

```bash
.claude/skills/diagnose/prod-sql.sh --csv "select to_char(min(created_at),'DDHH24MI') batch, source_id, count(*) pages, count(*) filter (where duplicate_of_id is null and ignored_at is null) active, round(avg(file_size)/1024) avg_kb from files where note_set_id='<id>' and source_id is not null group by source_id order by 1"
# per source id, in a new empty folder (same S3 prefix as any raw_blob_url):
npx tsx .claude/skills/diagnose/blob-get.mts "https://notegruva.s3.eu-west-1.amazonaws.com/production/source/<sourceId>.pdf" s.pdf && pdfinfo s.pdf | grep "Page size"
```

What a Letter upload leaves behind, next to a later A3 scan of the same parts:

- The scanner cuts at the bottom of its own frame, so `scan_cut.edge` reads `bottom` on every cut page, and the sheet's feed direction decides what is lost: the header on a sheet fed upside down, the last staff on one fed upright.
- A page cut at the top has no header. It gets no label and stays active (no dedupe folds a page without a label into the good scan). Before 2026-11-10 it could also get a label from text inside the music: "Cue: Oboe Solo" made an "oboe solo" row, "Cue: Horn" a "horn" row. The parser now skips what follows a cue or a "with" (docs/spec.md, *Other parts named in the music*); a percussion label inside the music ("Bells") still labels such a page.
- A page cut at the bottom keeps its header. Both dedupe steps now keep a page with `scan_cut` behind a copy without it, but only after a re-run ("Kjør på nytt → Analyse"). A cut that falls in the white below the music (only the copyright line lost) has no ink at the edge and is not marked, so that copy can stay the shown one. By hand: "Foretrekk denne" on a good copy.
- Pages from before 2026-11-05 have no `scan_cut`. `cd apps/web && npx tsx --env-file=.env.local scripts/backfill-scan-cut.mts <noteSetId>` re-reads them from their source PDF and prints what it would mark; `--write` stores it (a prod write, no email). Then re-run the set. Its detection part was checked on the 4 source PDFs of set `4AiMZ2mamfd97EJ2UltwG`: 44 of 53, 15 of 17 and 2 of 11 Letter pages marked, 0 of 31 A3 pages.

`files.sort_order` restarts for every upload, so a set with several uploads has many pages with sort order 1. Name a page by sort order plus `created_at`, never by sort order alone.

**Our own crop can cut the header too** (found and fixed 2026-12-23 in `detect-bleed.ts`; a page stored before the fix was deployed is still cut, and "OCR + Analyse" reads the cut image: `pnpm ops restore-cut-headers --set <id>` lists such pages and, with `--execute`, stores them whole from the source scan; then "Analyser på nytt" on the set). Signs: a page with no voice, no `scan_cut`, a `crop.top` of about 65 to 75 in its `clean` stage run where its neighbours in the upload have 0 to 15, and other copies of the sheet that do have the name. The source page then shows the name. `detectBleed` takes one short line over a white gap for a strip of the next page: its guard keeps a line with more than 32 px of ink in one row (4% of 800), and on an A4 sheet scanned on A3 glass "Flute" has 15 to 18 and "Horn in F" 25 to 30. "Cornet in Bb" and "Trombone" (33 to 38) sit at the limit, so one copy of four loses its name. See which step cuts:

```bash
cd apps/web && npx tsx --env-file=.env.local ../../.claude/skills/diagnose/fetch-source-page.mts <files.source_id> <files.source_page_number> <outDir>   # downloads the whole PDF; for more pages of it: pdfimages -f N -l M -j <outDir>/source.pdf <newDir>/p
npx tsx .claude/skills/diagnose/crop-steps.mts <outDir>/page-<n>.png   # the box after crop, edge lines, bleed, shadow
```

To read the name yourself, mask the source page and open that copy. Delete the source files after.

`restore-cut-headers` compares with the stored crop, so it can not judge a page that was read again after the cut: "OCR + Analyse" reads the cut image and stores a new crop measured in that. For those, compare text: read the top of each source page with local OCR and list the pages whose stored text lacks those words. On *Pie Jesu* (40 pages) it found both cut pages, one of each kind, and no false ones. 3 to 5 s a page, so run a few sets side by side. Then `pnpm ops restore-cut-headers --page <file id>` for a hit with "turn 0" (all 658 such pages were checked on 2026-12-23: one was cut):

```bash
cd apps/web && npx tsx --env-file=.env.local ../../.claude/skills/diagnose/source-tops.mts <noteSetId> [<noteSetId> ...]
```

Both tools skip hidden copies. A copy that was cut too was hidden behind the cut page, since neither had a name. Once the shown page is whole and the set is analyzed again, that copy no longer matches and comes up as a page with no voice (2 of 12 sets on 2026-12-23). So run the dry run once more on each set after its analysis, and repair what it lists.

### Which part is a page with no header? Ask its music (added 2026-12-23)

```bash
cd apps/web && npx tsx --env-file=.env.local ../../.claude/skills/diagnose/set-music.mts <noteSetId> [--pages <sort order>,...] [--top 5]
```

It scores each unplaced page against the labelled pages of its set, by the music already read, and says which key each is written in. The score ignores the key, so parts with one shared line tie (a small-band edition: flute, clarinet, alto sax and horn all scored 72): the written key and the clef then tell them apart (F is the horn, Eb the alto sax, C in treble clef the flute). Scan order helps as a third sign: such parts are often fed in score order.

### One set, several editions of one piece (added 2026-12-23)

A set can hold a full-band, a flex and a small-band edition with one title. The split check compares titles and says "one piece", every edition's "Clarinet 1" lands in one voice row, all as page 1, and the flex parts lose their "Part N" because fewer than half of the voices print one. Signs: rows with several `p1` pages in `voice-rows.mts`, and header lines that come in two or three layouts. Do not judge the parser on such a set as a whole. Replay each edition alone, picked by a line only it prints, and see which errors are left:

```bash
npx tsx .claude/skills/diagnose/replay-analyze.mts <noteSetId> --only "<regex>" [--not "<regex>"]
```

Which sets are like this, and which sheet goes with which edition (offline, from the export of *Census of every page*):

```bash
npx tsx .claude/skills/diagnose/edition-census.mts <scratchpad>/pages.csv                 # sets with a flex edition beside an ordinary one
npx tsx .claude/skills/diagnose/edition-census.mts <scratchpad>/pages.csv --set <id>      # one set: the header lines of each edition, where each sheet goes
```

It runs the real `detectEditions` (`packages/core/src/pipeline/editions.ts`), so run it before and after a change to the rule. `--flex-is-out` asks what a set that was split already is asked: is there a third edition? What tells editions apart, measured 2026-12-23: printed part numbers (1 of 87 sets, the right one) and, once those are found, the header lines compared as printed, since "Fanfare & Funk!" and "Fanfare & Funk" are two editions and a normalized compare loses that. What does not: bar counts (one arrangement read as 60 to 75 bars, since OMR misreads long rests), header lines alone (14 false of 15), and groups of pages whose music fits (books of short songs and page 2s give most of the hits). The music is the last sign, not the first: a solo sheet scores low against every other part of its own edition, so a low score does not mean another edition.

Errors that stay in a replay of one edition are parser bugs; those that go away need the set split. The voice count ("42 of 42") says nothing here: scans that match no listed voice are added to the list as found.

### "Avskåret?" on pages that look whole (false cut marks, 2026-12-10)

Fixed the same day: `findScanCut` now marks ink within 3.1 mm of the edge, and `pnpm ops recheck-scan-cut` reads the marked pages again and removes the old false marks (a dry run without `--execute`). Until then it marked any ink within 1.4% of the frame, 5.9 mm on an A3 scan. The scanner's own white band is 3 mm, so a page the frame really cut has ink starting exactly there. Ink that starts later is only a small margin: an A4 sheet lying against the top of an A3 frame, often fed upside down, so the "cut" line is the copyright footer. Read the gaps before believing a mark:

```bash
.claude/skills/diagnose/prod-sql.sh "select scan_cut->>'edge' edge, round((scan_cut->>'gap')::numeric,4) gap, count(*) from files where note_set_id='<id>' and scan_cut is not null group by 1,2 order by 1,2"
```

- Real cut: the marks pile up on one value, the 3 mm band. 0.0109 on a Letter frame's bottom edge (57 of the 59 marks in the two Letter files of 2026-11-02 and 2026-11-05).
- False: spread evenly from 0.0072 to 0.0144. On an A3 frame the band is 0.0072 at the top and bottom, 0.0102 at the sides. On 2026-12-10, 88 of 214 pages were marked, 10 of them at the band, and the false "scan again in A3" email went out for a scan that was already A3.
- Counted over every batch, asking for ink at the band keeps the warning on both Letter scans and drops it from every A3 one. Not judged: one browser upload with gap 0 (ink at the very edge).
- The email can also leave early, since the 30% is of the pages checked so far: two batches of 2026-11-30 were mailed, and neither passes the rule with all pages in.

**Changing the scan check: measure both sides (2026-12-24).** Misses: cut real fixture pages yourself (drop the outer part, add 3 mm of white, keep the ones today's check flags) and see that the new check still flags them. Gains: run both checks on the source scans of the marked pages, read as `recheckScanCuts` does (`lib/scan-cut-recheck.ts`), about 1 to 2 minutes for 306 pages in 6 processes. Group the result per upload and frame size: the marks on the Letter scans are real cuts and must stay.

A rule that forgives readable text at the edge missed 0 of 411 made cuts but cleared only 2 of 244 marks. It read each edge one way up, and on many A3 scans the text there is upside down, so OCR gave nonsense. Read the strip both ways up before judging such a rule. How many of the 127 marks left on A3 scans are false is not known.

### Judge a day's uploads on the new code (2026-12-10)

1. Which code ran: compare `files.created_at` with `fly releases -a notegruva --json` (`CreatedAt`). Uploads after the last release already ran the new path, so the stored rows are its result, and the useful comparison is old code against new.
2. Build before any replay (`pnpm --filter "@notegruva/web^..." build`). "does not provide an export named ..." means `packages/*/dist` is stale.
3. Old code: `git worktree add --detach <scratchpad>/old <commit>`, install, build, then `rehearse-reanalyze.mts run --root` on a second fresh database.
4. "Same as before" is not "right": list every hidden page's first OCR lines beside those of the page it hides behind. Both old and new code hid *1st Flute* behind *Junior Flute*, and only that list showed it.
   A hidden back of a sheet prints no part, so judge it by its front: page n+1 (n odd) or n-1 of the same `source_id`. It is a true copy when its front is a copy of the front of the page it hides behind (all 7 of *Chicken Run* were, 2026-12-10).
5. A dismissed split suggestion stays in `split_suggestion` after a re-run, for diagnostics, so `split: true` in the rehearsal's diff does not mean it came back. `split_suggestion_dismissed_at` decides what the app shows and whether voice dedupe runs per piece. To rehearse a dismissal, set that column in the local copy and run again.

6. "Move these pages into that set" needs its own rehearsal before you recommend it: set `note_set_id` in the local copy, run again, compare the voices. On 2026-12-10 two flex pages took a complete set from 26 of 26 to 29 of 30, with a false missing part.

### Do the back pages belong to the part on the front? (2026-12-10)

`npx tsx .claude/skills/diagnose/sheet-pairs.mts` (read-only, about 30 s) pairs the PDF pages (1,2), (3,4) of every scan, names the files where exactly one side of every sheet prints the title, and counts how often two named sides agree. `--set <id>` prints each sheet. Run it before any rule that uses scan order inside a sheet: what held for all 18 sheets of one set was wrong for about half the sheets of the whole library. A back that reads a part from the music ("a def. Picc.") shows as "different".

### Pages of a voice in the wrong order (page 2 before page 1)

The order is `sortPagesInPart` in `apps/web/src/lib/page-order.ts` (docs/spec/note-set-status.md, *Page order within a voice*): a person's dragged order, the printed page number, song numbers (song books only), the first-page sign, bar numbers, the lowest rehearsal letter, scan order. It sorts the whole voice at once, so the result does not depend on the order the pages come in. Each page stores its own evidence in `clean_analysis.pageOrder` (`page`, `songs`, `first`, `bar`, `manual`), written at analysis. So read what the pages store before blaming the sort:

```sql
select left(id,8), sort_order, source_page_number, assigned_instrument->>'pageIndex' idx,
       clean_analysis->'pageOrder' hints, clean_analysis->'rehearsalMarks' marks
from files where note_set_id='<id>' and duplicate_of_id is null and ignored_at is null
order by assigned_instrument->>'name', sort_order
```

- No `pageOrder` at all: the set was analyzed before 2026-11-12. "Kjør på nytt → Analyse" writes it.
- `manual: true`: a person dragged the row; it follows `sort_order` on purpose.
- Hints there but wrong: look at the last `rawLines` of the page (`centerY / pageHeight` above 0.88) and at the numbers in the music; the readers are `footerPageNumber`, `marginPageNumber`, `hasCopyrightFooter` and `barNumberHint` in `packages/parser/src/footer.ts`, and `songNumbers` in `packages/parser/src/movement.ts`.
- Hints older than the parser: a page analysed before a reader changed keeps the old value until "Kjør på nytt → Analyse" (no new OCR). On 2026-12-15 `bar` was older than the stored `rawLines` on 101 pages in 9 sets, and no page had `songs` yet.

To see the order a member sees without a browser, replay the app's own sort on the stored pages: `npx tsx .claude/skills/diagnose/page-order.mts <noteSetId>` (read-only, through `prod-sql.sh`). Per voice it prints scan order and shown order, each page as `sort_order[hints]{song numbers}` (`p3` page number, `s5` lowest song number, `F` first page, `b92` bar number, `M` dragged), and marks the voices where the two differ. `--reread` shows the order after an Analyse instead: `songs` and `bar` read again from the stored lines by this checkout (`rereadHints` in `library-pages.mts`). Run that before pressing Analyse on a member's set.

**The archive file's order** follows the shown order since the change `archive-page-order` (`inShownOrder` in `notefil-plan.ts`); a file that went up before it is in scan order until its set is uploaded again. `npx tsx --tsconfig apps/web/tsconfig.json .claude/skills/diagnose/archive-order.mts [--titles] [--uploaded-before <ISO date>]` (read-only, whole library, a few seconds) counts the voices with a file of ours in the archive whose shown order differs from scan order, per set, says why they differ, and checks that the upload plan has the shown order on every voice (739 of 739 on 2026-12-15) and the order of the voice table itself, built with the app's `computeVoiceValidationSummary` (738 of 739; `--titles` names the rest). Run it after any change to `notefil-plan.ts` or `page-order.ts`. On that day: 112 voices in 15 of 30 uploaded sets differed, 73 of them by printed page numbers. "Differs" is not always "wrong in the archive": 8 of the 112 were "18 Christmas Songs", scanned in the right order and shown wrong (sorted by tempo) until the song book rule; read a set with `page-order.mts` before calling its archive files wrong. **What would the question before a re-sync say?** `npx tsx --tsconfig apps/web/tsconfig.json .claude/skills/diagnose/resync-preview.mts "<set title>"` plans the upload against the set's record as the check does and prints the question's own lines: the replaced voices with what changed in each (`whyChanged`), the new ones, the count (`--all` for every page, the default is the approved ones). It reads each cleaned page into memory to hash it and opens none. Use it to prove a change to `notefil-plan.ts` on real records, or to tell the owner what an upload will replace (2026-12-15: "Celtic ritual" gave "percussion 1: samme sider i ny rekkefølge (side 2 og 3 har byttet plass)"). `--voices` names each such voice under its set, with where the pages of the archive file stand in the shown order ("1 3 2") and what each page reads: use it when the owner asks which voice the question before a re-sync means (2026-12-15: "1 erstattes med ny versjon" on "Celtic ritual" was the percussion voice, pages 2 and 3 by bar number). `page-order.mts` works per row of the voice table, so it shows nothing for a file that spans two rows ("Home for Christmas", tenor sax 1). The tool reads the stored hints, so a set not analysed since an order rule changed still shows its old order: `page-order.mts <noteSetId> --reread` shows the order after an Analyse (2026-12-15: "18 Christmas Songs" was still listed after the song book rule was deployed, and `--reread` gave 0 of 9 voices). One file is one portal voice, which can be two rows of the voice table (a clef read on one page only): such a file is sorted as one voice. A script that imports a web module using the `@/` alias (here `notefil-plan.ts`) needs `--tsconfig apps/web/tsconfig.json`; one that imports only alias-free files (`page-order.ts`) does not.

**Song books** (the set "18 Christmas Songs", Reift flex, 11 pages a part): the pages print no page number, every page starts a new song with its own "Arr.:" line, and the only numbers in the music are tempo marks. Before the song book change of 2026-12-15 the tempo was read as the bar number and 8 of 9 voices were shown sorted by tempo. Now the song number of each heading orders a voice when three or more of its pages start with three different numbers (`isSongBookVoice`), a number after "=" is never a bar number, and a voice of a song book that lacks songs the others have says "kan mangle sang 1 til 16" (`missingSongs` in `voice-completeness.ts`). When a member asks for "page numbers within each voice", run `page-order.mts` first: it is likely a song book analysed before that change.

How far the song rules reach: `npx tsx .claude/skills/diagnose/song-number-census.mts` (read-only, whole library, this checkout's parser and sort). It prints each song book with every voice in scan order, now and after an Analyse, the songs a voice is flagged for, the voices outside song books an Analyse would re-order, voices with only two numbered pages, and the song numbers read outside song books. On 2026-12-15: 2 song books, 10 voices ordered by song, 2 flagged (both true), 8 other voices that an Analyse re-orders. A heading opens with neither a word of the music nor an instrument name, so "3. Bass Clarinet" is a label, while "7. Jingle Bells" counts (only the first word is checked). `movementNumber` read "8. Deck The Halls" as a date until 2026-12-15 ("Dec" was taken for December): a month must be a whole month name or its short form.

Two things about these tools. A set id that starts with a dash goes straight after the script name (`page-order.mts -<rest of the id>`); with `--` before it the script gets `--` as the id and finds no pages. And the archive upload does not use this order: `notefil-plan.ts` builds a voice's file in scan order (`bySortOrder`), so "shown right, uploaded wrong" is possible and is a different bug from a wrong order on the set's page (the change `archive-page-order` is meant to fix that).

#### Trying a model on a set's OCR text (set map spike, 2026-12-15)

To test what a model can tell from a set's OCR text (kind of set, the printed thing that gives page order, a place for each page, gaps, misfiled pages) without the production API:

```bash
npx tsx .claude/skills/diagnose/set-map-input.mts <noteSetId> <outDir>      # input.txt (pages shuffled, no scan order) + key.json
# give a FRESH subagent set-map-prompt.md + input.txt, have it write <outDir>/answer.json (Read and Write only, no code)
npx tsx .claude/skills/diagnose/set-map-score.mts <outDir> <noteSetId> answer.json --truth=song|roman|app [--voice=oboe]
```

OCR text only, never a page image, and only inside a dev session: in production a model call needs the org's `ai` flag (docs/spec/organizations.md). A fresh subagent has no view of your conclusions; pass a cheaper `model` (haiku is what production would use). Subagent token counts include harness overhead, so estimate cost from the text size (the largest set, 131 pages, was 62k characters in and 10k out) and `apps/web/src/lib/metrics/cost-prices.ts`.

What one run per model on three sets showed:

| set | model `seq` (Haiku and Sonnet) | model's `lineRegex` as code | app today | scan order |
|---|---|---|---|---|
| 18 Christmas Songs (song book, `--truth=song`) | 440 of 440 pairs | 440 | 242 | 440 |
| PLAY (warm-ups) (exercise book, `--truth=roman`) | 81 of 81 | 68, 13 undecided | 51 | 43 |
| Chicken Run (ordinary piece, `--truth=app`) | 14 of 15 | Sonnet 6 right 1 wrong, Haiku none | 15 | 3 |

- The model finds an order signal nobody wrote a rule for (roman-numeral exercise headings). On an ordinary piece it adds nothing over the app's rules.
- Gaps found and true: a voice with 1 of 11 pages, a score without song 1, a voice without its first page. Not found: parts the score's staff labels name but the set lacks.
- Misfiled pages: both models flagged a PLAY cover filed in the Chicken Run set and a page labelled oboe that is no oboe part; both held up against the OCR text. Haiku is noisy here (17 doubts against Sonnet's 6) and repeats the app's own "Mangler" rows as gaps.
- Score pages after the first of a song cannot be placed from text (bar numbers restart per song): keep scan order as the fallback.
- A model's regex written against `input.txt` may include the "12%" position prefix of that format; give the lines without it if the regex is the thing under test.

In zsh, quote grep globs (`--include='*.ts'`): unquoted, the shell aborts the whole command line with "no matches found". zsh also does not split an unquoted `$var` into words (`set -- $s` gives one argument), so a loop over "id name" pairs passes both as one: write the calls out, or split with `${s%% *}` and `${s##* }`.

After batch grouping `sort_order` is unique in the set (document `sort_start` plus 100 per page), so the "restarts per upload" rule above is about uploads straight onto a set. A stack fed back sides first gives page 2 first in scan order. Seen 2026-11-11 on set `6Spjdm79JVYYfehz3Iy9q` (Hal Leonard, page number only in the footer, boxed bar numbers and no rehearsal letters): 6 of 22 voices. To measure a change to the rules, score them on the pages whose order is known from a printed number: `npx tsx .claude/skills/diagnose/page-order-pairs.mts` (read-only, whole library, about 20 s). It hides the page number, runs this checkout's `sortPagesInPart`, and counts each pair of one voice as right or wrong, for scan order, for the stored hints, and for the stored hints with `bar` and `songs` read again by this checkout (`rereadHints` in `library-pages.mts`). It also counts the voices whose order depends on the order the pages are handed in. On 2026-12-15, before the song book change: 831 pairs, scan order 615 right, stored hints 764, re-read 791, and 7 of 197 voices with three pages or more unstable; after it: re-read 794 and 37 wrong, 0 unstable. Compare the "re-read" line before and after your change, never "stored" against "re-read": the stored hints were older than the stored `rawLines` on 101 pages in 9 sets (63 in "The Great Locomotive Chase"), and that gap of 27 pairs was first put down to a rule change that in fact moved none of them. A new hint needs `rereadHints` taught to compute it.

### What did a note set cost? (compute + model calls + sync)

Cost is measured from `stage_timings` (docs/spec.md, *Cost telemetry*): `worker.page` rows are the seconds a worker Machine spent per page (with the Machine's size), `llm.call` rows are the model calls with the tokens the provider billed (`detail->'usage'`), `machine.life` rows are how long each worker boot lived (the billed time; the gap to the page seconds is boot plus the idle tail before auto-stop). Price them with:

```bash
npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts <noteSetId>      # one set
npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts --days 30        # a period, with the fleet overhead factor
npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts --days 30 --json
```

In a fresh worktree there is no `apps/web/.env.local`: point `--env-file` at the main checkout's copy (`--env-file=../../../apps/web/.env.local` from the worktree root) instead of copying it. In auto mode the report script was allowed on 2026-10-27 where a raw `psql` read was denied.

**Sync to Styreportalen** is in the report's `sync s` / `sync $` columns: `external.sync` rows (one per upload, wall time on the web Machine, `detail.stepsMs` per step, `detail.outcome`) and `external.voices` rows (the portal read before a sync, `detail.noteSetIds`, split evenly). The web Machine is shared-cpu-1x 2 GB, $0.018/h, so an upload costs about 0.19 NOK per hour. For uploads before those rows existed (before the PR on branch `hk/upload-session-cost-ea00f2`), estimate the upload time from `note_sets.external_parts`: each part has `uploadedAt`, so first to last part is the upload span (add a minute or two for login, the check and creating the entry). Measured 2026-10-27: 33 parts in 34 min, about 60 s per part, ~0.11 NOK, against 2.21 NOK to process the same 96 pages.

Prices are the constants in `apps/web/src/lib/metrics/cost-prices.ts` (Fly Machine presets, per-model token prices, `USD_NOK`). Attribution follows the file (`file_id` → `files.note_set_id`), so a page moved by batch grouping or "Flytt til…" takes its cost with it; `stage_timings.note_set_id` is only the set at processing time. Rows from before 2026-10-26 have no `worker.page`/`llm.call`, so the report flags those sets `cpu-estimated` (stage-sum floor) and counts their `rehearsal.vlm`/`ocr.vision` rows as legacy calls without tokens. Which task is spending (rehearsal-marks fallback vs analyze-metadata vs ocr-vision) is the "Model calls by task" table at the end; failed calls there are rate limits or outages, see [[rehearsal-vision-rate-limit-collapse]].

Proving a deploy can reach the database: the `Fly Deploy` run's step "Check the database from the app" calls `/api/health/db` (`select 1` through the app's pool; `curl https://app.notegruva.no/api/health/db` by hand answers `{"ok":true,"ms":…}`). Before that route existed (2026-11-16), `/api/health` and the signed-out `/` touched no DB, so the proof was a row the new code writes: a `machine.life` row (web machines write one too when they stop idle) with `recorded_at` after the deploy's "reached started state" time in the `Fly Deploy` run log (`gh run view <id> --log`), or any `stage_runs`/`files` update after an upload. On PlanetScale, `select usename, datname, count(*) from pg_stat_activity where datname='notegruva' group by 1,2` (as the notegruva role) also shows the app's pooled connections; check `current_user, current_database()` first, since an admin URL lands in `postgres`. Fly CLI login expires in agent shells; the run log and `prod-sql.sh` need no Fly auth.

Verifying the pieces after a deploy: `machine.life` rows only appear when Fly stops a worker, so after the first burst run `fly machine list -a notegruva` and check `select * from stage_timings where stage = 'machine.life' order by recorded_at desc limit 5` (or stop one idle worker yourself with `fly machine stop <id> -a notegruva`, it restarts on the next kick). The fleet overhead factor in the report is meaningless until those rows exist. Cross-check against the real Fly bill with `fly billing usage -o personal --by app --from 2026-11-01 --to 2026-11-30 [--json]` (flyctl 0.5.27+, checked 2026-12-09: usage before credits per app and product, cents with quantity and unit price; dedicated-CPU rows are the workers and sync, the rest is fixed). Still needs a human: the Anthropic console's usage page (the usage/cost Admin API needs an `sk-ant-admin` key we do not have); Fly's docs page does not render the per-second price table, the report's constants come from its monthly presets (performance-1x 2 GB $33, performance-2x 4 GB $66, extra RAM $6/GB).

Raw queries, when the script's shape is not what you need:

```sql
-- tokens per task and model, last 7 days
select detail->>'task' task, detail->>'model' model, count(*),
       sum((detail->'usage'->>'inputTokens')::bigint) tok_in, sum((detail->'usage'->>'outputTokens')::bigint) tok_out
from stage_timings where stage = 'llm.call' and recorded_at > now() - interval '7 days' group by 1, 2;
-- worker seconds per machine boot vs pages it processed
select detail->'machine'->>'id' machine, duration_ms/1000 life_s, detail->>'pagesProcessed' pages, recorded_at
from stage_timings where stage = 'machine.life' order by recorded_at desc limit 20;
```

### Cost of a page image variant (added 2026-12-13)

`image-variant-cost.mts` (header has the commands) measures what a new stored copy of each page would weigh and take to make, on a random prod sample. 2026-12-13, 200 pages: cleaned is the full scan (median 3474x4660, 2.86 MB PNG); WebP 1600 px q85 is median 201 KB and 230 ms on one Mac core, so about 1.3 GB for all 7,263 pages. HEAD requests (as in the storage numbers below) are enough when only the stored size matters.

### What does the service cost a month, and each org? (added 2026-11-23)

`cost-report.mts --days 30`, or `--from 2026-11-01 --to 2026-11-30` (above), prints it at the end: fixed cost, storage, and one row per org. `docs/spec.md`, *Cost per org*, says how it is split. What the script cannot know:

- **Prices change.** The constants in `lib/metrics/cost-prices.ts` are from 2026-11-23, and the org's directors see them in the *Kostnad* tab. Fly's table for Stockholm is drawn by script from a region picker, so a plain fetch only sees the US prices: open docs.fly.io/about/pricing in the browser, set the `select` to `arn`, read the table. Set `USD_NOK` to today's rate.
- **Estimates:** the disk of stopped machines is a guess (the image was never measured), and `SHARED_SHARE` (Notegruva's part of the database and Cloudflare plans) is 1 until the owner says otherwise.
- **Never visible from a session:** the real invoices and any VAT on them. Ask the owner.
- **It hung once** (`read EADDRNOTAVAIL`, the laptop's network dropped): it normally takes 8 seconds, so stop it and run it again.
- `apps/web/scripts/s3-usage.mts` lists the bucket by kind of blob and by month (there is no `aws` CLI here). `original/` is deleted after 7 days.

### Wrong instrument: compare the pipeline's answer with the stored label first

"X was categorized as Y" is not always a classification bug. The analyze run writes
its per-page answer to `stage_runs.result->'pages'` (file_id null, `pageType`,
`instrument`, `voice`, `key`); `persistAnalyzeResults` in `run-analyze.ts` then skips
every file whose `assigned_instrument_source` (or `page_category_source`) is `manual`.
So read both side by side before touching the parser:

```sql
select f.original_name, p->>'instrument' pipeline_inst, p->>'voice' pipeline_voice,
       f.assigned_instrument->>'name' stored_inst, f.assigned_instrument->>'voice' stored_voice,
       f.assigned_instrument_source src
from stage_runs sr, jsonb_array_elements(sr.result->'pages') p
join files f on f.id = p->>'fileId'
where sr.stage='analyze' and sr.file_id is null and sr.note_set_id='<id>'
  and p->>'instrument' is distinct from f.assigned_instrument->>'name'
order by f.sort_order;
```

A row with `src = manual` means a person set the label: the only writers are the
voice list ("Velg stemme" beside the page, wired in `category-view.tsx`, `updateAssignedInstrument`; until 2026-11-12 a drag onto a voice row)
and `swapDuplicatePrimary`, which copies the demoted file's source. There is no audit
table, so when it happened cannot be read back. Fix: move the page back with "Flytt til annen stemme…" in the page view, or
set `assigned_instrument_source = 'auto'` and "Kjør på nytt → Analyse". To undo a voice
put on a page by mistake, `apps/web/scripts/reset-page-voice.mts <noteSetId> <fileId>... [--write]`
clears it the way `resetFileToAuto` does (no screen offers that) and refreshes the set's stored
summary; a dry run without `--write`. `manual_actions` (action `page.voice.set`, `before`) shows
what the page had before. Used 2026-11-12 on set `rgvFSS4Ao0BPPYCjjuIaz`: two pages dragged onto
"flute" one second apart went back to no voice. From a worktree with no `.env.local`, pass
another checkout's with `--env-file=<abs path>`. Seen 2026-10-26
(set `xwAKftfzn4yBveZz9j6N4`, a Clarinet 2 page labelled oboe).

**One baritone/euphonium part shown as two short voices** ("euphonium" and "euphonium (BC)", one page each, both "kan mangle sider"): the clef is part of these voices' identity, and page 2's header ("EUPHONIUM - 2") prints none, so it took the template clef (extract `result->>'detectedClef'`), often a misread `c` or `percussion`. Also read `note_sets.expected_instruments`: a clef-less overview line ("Euphonium") plus a scan-added `overview-variant` with a clef gives each page its own slot in `match-expected.ts`. Fixed 2026-12-13 (`attachPageClef` takes only treble/bass; `lib/clef-consensus.ts` gives a clef-less page the clef its voice agrees on); sets analyzed before need "Kjør på nytt → Analyse". Sets still split this way (3 on 2026-12-13: Cirque Du Soleil, Kleine Speelmuziek, PLAY (warm-ups)):
`prod-sql.sh "with p as (select note_set_id, assigned_instrument->>'name' n, coalesce(assigned_instrument->>'key','') k, assigned_instrument->>'voice' v, assigned_instrument->>'clef' c from files where duplicate_of_id is null and ignored_at is null and assigned_instrument_source='auto' and assigned_instrument->>'name' in ('baritone','euphonium')) select note_set_id, n, v, k, string_agg(coalesce(c,'-'),',') from p group by 1,2,3,4 having count(distinct c) filter (where c in ('treble','bass'))=1 and count(*) filter (where c is null or c not in ('treble','bass'))>0"`

**Every part gets the same instrument, and the set title is the subtitle line.** A word of
the song title was read as an instrument alias, so the title line became the label and the
next header line became the title. The parser lets an alias match the start of a longer
word (so "Flutes" hits "flute"); a short alias then eats ordinary words. Seen 2026-11-17
(set `lzNF3UV6A9NdYWta2NZa6`): the horn alias "hom" (an OCR misread of "Horn") matched
"Home" in "Home for Christmas", 20 of 21 parts became "horn 1", voice-dedupe then hid 10
real parts as duplicates, and the wrong title split the song over three sets. Confirm in
seconds with `probe-parser.mts label "<title line>"`; the cure is `WHOLE_WORD_ALIASES` in
`packages/parser/src/instruments.ts`. Before shipping such a fix, replay the batch grouping
too: a corrected title can join a score and its parts that sit far apart in one PDF, and
scan order then pulls the untitled pages between them into that song.

**Right page, wrong name.** The long voice name in the page viewer ("Mallet Percussion
(Marimba, …)") is the `raw` of the matching `note_sets.expected_instruments` entry, not
the page's own header. Analyze merges overview entries that share name + voice and keeps
the first `raw` (`analyze-stage.ts`, the `overviewInstruments` loop), so two list lines
that parse to the same name + voice show one line's text on the other's pages. Check
`select e from note_sets, jsonb_array_elements(expected_instruments) e where id='<id>'`
for a missing entry, then probe the parser on the overview's `rawLines` with a throwaway
`packages/parser/_probe.mts` (`matchInstruments([line]).entries`, import `./src/instruments.js`).
Seen 2026-11-03 (set `4AiMZ2mamfd97EJ2UltwG`): "Mallet Percussion" and "Percussion I"
both parse to percussion voice 1.

Until 2026-11-12 `run-dedupe.ts` fed a page into the dedupe stage only when its
*filtered* `ocrText` was non-empty, so a scan twin whose header survives only in
`rawLines` was never compared there. Now such a page enters with its image hash alone
and is paired with another text-less page within 2 dHash bits (`entersDedupe` in
`apps/web/src/lib/dedupe-inputs.ts`). Further apart, two text-less scans are still only
paired by voice dedupe, and only when both read the same voice; a manual label
elsewhere hides them. Extract runs from before `musicRegions` was stored in the result
have empty `ocrText` on most part pages (20 of 31 in that set).

### Same page twice, or the wrong copy shown: replay the dedupe stage

`apps/web/scripts/replay-dedupe.mts` runs what `runDedupe` runs (the links the reset
keeps, the stage's input and order, the stage, the pick for a page a person marked) on
the stored pages of every set, offline. One export, then no more database:

```bash
Q="$(cd apps/web && npx tsx scripts/replay-dedupe.mts sql)"
.claude/skills/diagnose/prod-sql.sh --csv "$Q" > <scratchpad>/dedupe-pages.csv
(cd apps/web && npx tsx scripts/replay-dedupe.mts <scratchpad>/dedupe-pages.csv [noteSetId ...])
```

Run it from `apps/web` (in a subshell, so the shell's directory does not move): the
`@/` imports need that folder's tsconfig. It reads core and the parser from `dist/`, so
build them after a change there. One line per pair, sorted, so a run before and a run
after a code change can be diffed. Each page shows its sort order, upload day, the
voice the parser reads now and the voice stored on it. The marks to look for:
`TWO PAGES TODAY` (a re-run would hide a page that shows today: look at both images
before trusting the pair, a contact sheet does it in one read, see below),
`READS DIFFER`, and `HIDES A HAND-SET VOICE`. Not replayed: voice dedupe, which pairs
more scans afterwards and decides the copy shown when the stage left several.
`replay-voice-dedupe.mts` in this folder replays that step from the same export (see
*A voice lost a page or a whole part*).

A page the parser reads as a full score shows `reads score`, and a pair the score-page
box match made ends in `score=<match>` (docs/spec.md, *Dedupe*, *Two scans of a score
page*). `--no-score` runs the stage without that match, so a diff of the two runs shows
what it adds. The export carries each line's position since 2026-11-17; an older export
(text only) still runs, with no page read as a score. To see why two score pages pair or
not, call `readScorePage` / `matchScorePages` (core, `score-page-match.ts`) on the
pages' `rawLines` and look at the image distance: the match counts only within 10 bits.
Seen 2026-11-17 on *Home for Christmas* (`xjfQziF2mRY-qcoPd6oYF`, score scanned twice,
15 score pages): six pairs. Two scans of *Den store stjerna* page 1 cropped very
differently (25 bits) stay two pages.

Used 2026-11-12 on set `rgvFSS4Ao0BPPYCjjuIaz` ("uncategorized pages we should be able
to categorize"): five pages under *Ukategorisert* were two scans of a page whose label
is cut to "E", a "LARINET 3", and an oboe and an alto clarinet page a person had taken
off their voice, each beside its pixel-identical newer scan. Image distance between two
pages, straight from the export (`imageHash`, 16 hex digits): at 9x8 the hash is coarse,
different parts of one piece sit 6 to 8 bits apart, the same as two scans of one part
with different crops, so it cannot place a page whose label is gone.

To look at several pages at once, `contact-sheet.mts` in this folder takes a csv of
`id, sort_order, created, category, label, preview_url` and writes one image.

### A voice marked duplicate of another: which dedupe did it?

Two stages write `files.duplicate_of_id`. The note-set dedupe (dHash + text) records
its pairs in `stage_runs.result->'duplicates'` (`stage='dedupe'`, file_id null). The
within-voice dedupe (`runVoiceDedupe` inside analyze) records nothing per pair. So a
duplicate missing from that list came from voice-dedupe:

```sql
select d from stage_runs sr, jsonb_array_elements(sr.result->'duplicates') d
where sr.note_set_id = '<id>' and sr.file_id is null and sr.stage = 'dedupe'
  and '<fileId>' in (d->>'fileId', d->>'duplicateOfId');
```

False duplicates were common in some batches (measured 2026-12-10, before the content
guards in `page-identity.ts` were merged the same day: different numbered titles or
different part lines are never duplicates). A set analyzed before that may still
carry such flags.
In a sample of 104 flagged pairs from six printer batches, 28 were not the same printed
page by their stored text: other songs of one carol book, another page of the same part,
parallel parts, clef variants. One batch had 45 false of 48 sampled.
A quick test with no image: compare the pair's stored OCR lines (song title or number,
part label, page number). Two scans of one page read the same there.

Clef variants (euphonium/baritone in treble clef Bb and in bass clef) are kept apart
by voice-dedupe only when **both** pages have a clef and they differ; a missing clef
counts as "can't tell" and the pages merge. The template-detected clef is in the
extract result as `detectedClef`, but the parser applies it only when the page reads
as one instrument name (`attachPageClef`). Seen 2026-10-27 (set `xwAKftfzn4yBveZz9j6N4`):
the label "Solo Euphonium/" + next line "Trombone Bb (TC)" parsed as two entries
(euphonium with no clef, trombone with the clef), so the TC solo lost its clef and the
BC solo was folded into it. Fixed on branch `hk/euphonium-voice-recognition-9d62ea`:
`groupParentheticalContinuations` in `instruments.ts` joins a label ending in "/"
with an instrument line up to two lines below. To prove a voice-dedupe outcome
without the DB writes, run `replay-voice-dedupe.mts` (below, *A voice lost a page or a
whole part*): it calls `executeVoiceDedupeStage` with the slot, clef and
`{ maxPagesPerSlot: 2 }` that `run-analyze.ts` uses.

To check what the parser makes of a page header, write a small `.mts` in the
scratchpad that imports `packages/parser/src/index.js` by absolute path and calls
`parse("", undefined, undefined, { text: lines.join("\n") }, pageClef)` with the
page's `rawLines` texts; print `r.instruments`.

### Voices split over several rows, or a part hidden as another part's duplicate

"X is not grouped correctly" means the voice table on the set's page. See its
rows without signing in (the built-in browser has no session for
app.notegruva.no):

```bash
cd apps/web && npx tsx ../../.claude/skills/diagnose/voice-rows.mts <noteSetId> [--all]
```

It runs the app's own `computeVoiceValidationSummary` on the stored expected
instruments and active pages, and prints each row with its source and pages as
`sort_order:p<pageIndex>[key/clef]`. How rows form:

- A page row is keyed `name|key|voice|clef` (`voice-validation-summary.ts`), so
  one part whose pages read different keys or clefs ("Bb TUBA Treble Clef" on
  page 1, "Bb Tuba T. C. - 2" after) splits into several rows.
- Overview rows come from `expected_instruments` (`source: overview`); scans
  that match no overview slot add `overview-variant` / `scan-only` entries
  (`augmentExpectedWithScans`). Pages are fitted to slots in 3 passes
  (`match-expected.ts`): exact, then ignoring key, then name only; a missing
  clef on either side always fits.
- The overview list itself is merged in `analyze-stage.ts`: same name + voice
  merge when one side has no key or no clef, and the keyless one takes the
  other's key. So a plain "Tuba" plus "Tuba in Eb Treble Clef" with the clef
  unread becomes one "Tuba (Eb)".

A part that seems to be missing pages may have its pages hidden as
duplicates of another part. Two stages set `duplicate_of_id`: the global
dedupe (dHash + text, listed in the note-set `dedupe` stage run's
`result->'duplicates'`) and voice-dedupe in analyze (bucket
`voiceSlot` in `apps/web/src/lib/voice-slot.ts`; NOT listed in any stage
run). A duplicate missing from the dedupe list came from voice-dedupe. Read
what each page points at:

```sql
select f.sort_order, left(sr.result->'rawLines'->1->>'text', 30) hdr, c.sort_order canon,
       c.assigned_instrument->>'key' ck, c.assigned_instrument->>'clef' cc
from files f join files c on c.id = f.duplicate_of_id
join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
where f.note_set_id = '<id>' and c.assigned_instrument->>'name' = '<instrument>' order by 1
```

Different transpositions of the same music share a layout (dHash well under
voice-dedupe's threshold of 15), so two editions in one bucket get folded
together. Since 2026-11-09 the bucket holds the clef for an instrument with
one fixed clef (everything but baritone and euphonium), so a "T. C." part
stays apart from the plain one even when OCR lost its key. For baritone and
euphonium a clef is often only template-detected on one scan, so they still
merge when one side has no clef.

Seen 2026-11-09 on set `4AiMZ2mamfd97EJ2UltwG` (The Great Locomotive Chase,
"World Parts" edition: Tuba, Eb Tuba T.C., Bb Tuba T.C., Trombone, Trombone
in Bb T.C.): 6 tuba rows instead of 3, plain "Tuba - 3" (3 scans) hidden under
"B Tuba T. C. - 3", Trombone T.C. page 1 (3 scans) hidden under plain
Trombone page 1, overview "Tuba (Eb)" and "Trombone (Bb)". Causes: (1) the
parser reads "(Treble Clef)" and "T. C." but not a bare "Treble Clef";
(2) OCR drops the flat ("B Tuba", "B TROMBONE", "2nd B TRUMPET",
"E BARITONE SAXOPHONE"), and only "B Bass"/"E Bass" are repaired
(`keyFromAlias`); (3) the voice-dedupe bucket had no clef; (4) the overview
merge above. Fixed on branch `hk/tuba-voice-grouping-648f1c` (2026-11-09):
the parser reads a bare "Treble Clef" / "Bass Clef" and a lone B / E before
any instrument name as a dropped flat, drops a bass clef on an
always-bass-clef instrument, and `voiceSlot` and `overviewClefsCompatible`
treat a clef on a fixed-clef instrument as another edition. A replay sweep of
all 8 done prod sets changed only this set plus dropped-flat keys on 2 other
sets ("B CLARINET 3", "E ALTO SAXOPHONE 2", all correct). Existing sets need
"Kjør på nytt → Analyse" to pick it up (it clears automatic duplicate flags
first). Not handled yet: Norwegian "Klarinett i Bb" / "Kornett i Eb" read no
key at all (only English "in" is parsed).

### Probe the parser and grouping with made-up text (no database)

To see what the parser reads from a label, a whole page, or what `groupPages`
does with a batch, without any stored OCR:

```bash
npx tsx .claude/skills/diagnose/probe-parser.mts label "Horn 1 F" "Horn 1 Eb" "Trumpet 2-3"
npx tsx .claude/skills/diagnose/probe-parser.mts page "JINGLE BELLS@60|Flute" "(Fl.)|Cl. 1"   # header lines, then text inside the music
npx tsx .claude/skills/diagnose/probe-parser.mts title "Largo" "Trumpet Tune"                  # does grouping count it as a title
npx tsx .claude/skills/diagnose/probe-parser.mts group "-|-|-; C:Loch Lomond|P:Loch Lomond|-"  # files by ";", pages by "|"
```

`page` has no columns: every header line sits in one column, so title and
credit lines between two label lines break a stacked label block. A real page
has them in other columns (`centerX`), and the block folds. Seen 2026-12-04:
"Snare Drum" / "Bass Drum" with the title between them probed as `snare drum
v1`, while the replay on the stored OCR gave `percussion v1`. For a stacked
label, put the label lines next to each other in the probe, or trust
`replay-analyze.mts` on the real set. A set-level step (two percussion parts
in one set, `separateEquipmentParts`) shows only in the replay.

`label` also prints the voice slot (`voiceSlot`, the bucket voice-dedupe
compares scans in): two labels with one slot are treated as one part. `page`
prints the page type, the title and the voice analyze would store. The page
syntax of `group` is in the script's header. It reads the parser and core from
source, so an edit shows at once, with no build. Use it to reproduce a report
before a replay, to try a fix, and when the database read is refused (it needs
none). A replay on the real OCR is still the proof.

`page` puts the header lines right under each other at the top of the page,
as a printed label block is, and gives no x positions. So stacked instrument
names in the header read as one shared part, and a taller line (`@60`) is not
part of the block. `probe-parser.mts` and `ocr-census.mts` import core's
`pickPageInstrument`, which loads the **built** parser: after a parser edit run
`pnpm --filter @notegruva/parser build` before trusting the "page voice".
In a fresh worktree it dies at once with `ERR_MODULE_NOT_FOUND ... parser/dist/index.js`:
run `pnpm install --frozen-lockfile && pnpm -r build` first (about a minute).

**A voice name with a "+" is a shared part** (since 2026-11-11): one sheet
whose label names several instruments, stored as `name:
"trombone+baritone+bassoon"` with the printed text in `label` (docs/spec.md,
*Shared parts*). In SQL, `assigned_instrument->>'name' like '%+%'` finds them.
A set analyzed before that date has the old reading until it is analyzed again.

**Known weak spots** in reading a voice and in sorting pages into sets (labels
naming several instruments, percussion lists, flex parts, a page taken off a
voice that keeps it, unsorted pages joining a new set, titles read as
instruments, cue labels, lost keys, ...) are listed in
`voice-and-grouping-weak-spots.md` in this folder, each with a probe line and
what was seen in production on 2026-11-11. It ends with where to look when a
"Mangler stemmer" flag is false (28 of 34 were that day). Check a report
against it first; delete a row when it is fixed.

### A whole batch: read it in scan order first

For "how did yesterday's uploads go", list the batches (`ingest_batches` by
`created_at`), then read each one top to bottom before querying anything else:

```bash
python3 -I .claude/skills/diagnose/batch-review.py <batchId> --save <scratchpad>/b.csv > <scratchpad>/pages.txt
python3 -I .claude/skills/diagnose/batch-review.py --load <scratchpad>/b.csv --doubtful
```

One prod read, OCR text only. Scan order shows what per-set counts hide: a set
named after a tempo mark that is really page 2 of the set scanned before it, two
pieces interleaved in one file, a file scanned with the labels cut off.
`--doubtful` lists pages hidden as duplicates of another part, splitter slices
and pages with no voice. Join pages by `id`, never by `sort_order` (not unique).
Then replay: `probe-parser.mts label|title|group` (the verb is required) on the
lines that look wrong, and `replay-batch-grouping.mts` for the groups.
`prod-sql.sh` refuses backslashes, so no regex escapes in the SQL.

### Does the split suggestion miss real mixes? (added 2026-12-24)

`npx tsx .claude/skills/diagnose/split-recall.mts <dir>/pages.csv` compares HEAD's piece-cluster stage with yours: which single sets are offered a split, and, since almost no stored set holds two songs, how often the right cut is found when two real sets are joined back to back. A stricter rule always looks good on single sets alone, so read both numbers. On 2026-12-24, over 328 pairs, today's rule found 53 %. Asking for two pages behind a title removed all three false suggestions and found 52 %; taking footers only from copyright lines removed none and found 47 %.

**A contributor's proposal:** look for working code in their fork before you write the rule yourself (`gh api repos/<login>/notegruva/branches`), read it, and replay that. Count what the written rule does apart from what the fork does: on 2026-12-24 a near-title rule changed nothing in 3,406 pages, and all of the fork's gain came from a step the proposal did not name.

### Census of every page (how often does a parser weakness happen?)

One export of the stored OCR of every page, then today's parser and grouping
over all of it, with no more database. Use it to size a suspected weakness
before fixing it, to see what a parser change does to every page, and to check
that pages sit in the right set.

```bash
npx tsx .claude/skills/diagnose/ocr-census.mts sql        # prints the three export queries; paste each into:
.claude/skills/diagnose/prod-sql.sh --csv "<pages query>"   > <scratchpad>/pages.csv
.claude/skills/diagnose/prod-sql.sh --csv "<batches query>" > <scratchpad>/batch-pages.csv
npx tsx .claude/skills/diagnose/ocr-census.mts pages   <scratchpad>/pages.csv
npx tsx .claude/skills/diagnose/ocr-census.mts batches <scratchpad>/pages.csv <scratchpad>/batch-pages.csv
npx tsx .claude/skills/diagnose/ocr-census.mts marks   <scratchpad>/pages.csv
.claude/skills/diagnose/prod-sql.sh --csv "<holders query>" > <scratchpad>/holders.csv
npx tsx .claude/skills/diagnose/ocr-census.mts suggestions <scratchpad>/pages.csv <scratchpad>/holders.csv
```

`suggestions` answers "which unsorted pages would be offered to which set, and how often would that be wrong?" (the staging area's suggestions, docs/spec.md *Unsorted pages* → *Suggestions*). It runs core's `suggestSetsForStagedPages` and `clusterStagedPages` over the pages waiting now, then over every page that sits in a set as if it waited (leave one out), and lists the pages that point at another set: mostly real strays (2026-11-17: Mambo pages inside "Rail riffs", a split-off "Instrumentation" set), so the list doubles as a check for pages in the wrong set. Run it before loosening or tightening the rules (a near title, a copyright line, a vision model). 2026-11-17: 90 waiting, 0 suggested, 21 in title or catalog groups; leave one out 1,093 own set, 12 another, 12 both, 734 none. Exports from before 2026-11-17 lack the set's `org`, `ingestTitle` and `arr`: export the pages again.

`marks` answers "does the lightbox's arrowhead point at the right line on real
pages?" (`printedNameLine` in `apps/web/src/lib/printed-name.ts`, the mark that
shows where a page prints its part's name). It prints how many part pages have
OCR lines with a real place (`centerX`; without it there is no mark), how many
get a mark and by which rule, how far down the page and on which side, and four
lists to read by eye: pages with placed lines and no mark, marks picked by the
"top" rule (the page prints another name than the voice it is filed under: a
misfiled page, or a label the parser reads differently per line), marks below
the top 30 %, and marks on the right. Written 2026-11-13 and run only on a
six-page sample made by hand: the production export was refused that day, since
the user had not said production may be read. The pages query now also exports
`pageWidth`, which decides left or right; on an older export every mark says
left. Change the rules in `printed-name.ts` and run it again to see what moves.

`pages` prints, per set and in total: the page type and voice the parser gives
now, shown pages with no voice and their top lines, stored voice against voice
now, pages that store a voice a person took away, what changes if only the top
of the page may name the part, and lists of lines by shape (read as an
instrument inside the music, a key not read, two numbers, two instruments,
odd keys, long lines, near misses of a name, titles as grouping sees them).
`batches` replays each batch through `groupPages` and shows which note sets
each group's pages sit in now, and the footer catalog numbers per set. On
2026-11-11 prod was 909 pages in 8 sets: the export is 5 MB and both runs take
seconds. Keep the export in the scratchpad (it holds all OCR text). Paste the
query into the command as text: the wrapper must be the whole command for its
allow rule to match. To look at the pages a list points at, `contact-sheet.mts`
(below) with a query on their ids.

**Before/after on the voice table and the archive files of every set:** `replay-voices-files.mts <pages.csv> [--flex]` (run from `apps/web`, over the same export) re-analyzes each set offline and prints its voice rows, what is missing and the planned Styreportalen file names; `!!` marks a set where two voices land in one file. Run it before a change to voice identity or file names is called done: unit tests passed on 2026-12-11 while a set with 21 voices planned 13 files.

**Before/after of a parser change over every page:** `parse-diff.mts` (this folder) runs an old parser build and the current one over the same export and prints every page whose full parse result differs (entries, raw texts, title, scores), which two census outputs do not show. Its header has the three commands (keep the old `dist`, rebuild, diff). On 2026-11-12 (PR 184): 1024 pages, 1 changed, in seconds.

With `--labels` after the two paths it lists only what a person sees: the pages whose page type, own label (`pickPageInstrument`) or title differ, one "was" and one "now" line each. Use both: the plain run counts every changed reading, `--labels` says which pages move to another voice or type. It reads the export of `replay-dedupe.mts sql` too, so one export serves the two dedupe replays and this. On 2026-12-10 (a credit-line rule): 7,024 pages, 26 changed, 22 with another label.

**How often does a line shape occur?** `line-census.mts <export.csv> '<regex>' [--reads]` counts the OCR lines of every page that match, with how far down the page they stand and in which sets; `--reads` keeps the ones the matcher reads as an instrument and says which. Run it before teaching the parser a name or a rule: on 2026-12-10 it showed that "Percussion by ..." stands on pages of three pieces only, and that a bare "Toms" or "Tenor Drum" is an equipment note inside the music on dozens of pages, so only the whole labels ("Quad Toms", "Quint Toms") were safe to teach.

**Which pages would a rule about a whole page hit?** `page-census.mts <pages.csv> '<regex>' '3:<regex>' '!<regex>'` lists the stored pages that meet every condition (some line, at least 3 lines, no line), with the page type, the score-layout flags and the title today's parser gives. Run the exact wording of a rule through it before writing the proposal: on 2026-12-11 the first wording of the flex info sheet rule would have missed 2 of its 4 pages.

### A part did not show up as a voice (pages under "Ukategorisert")

List the pages with no category that are not duplicates, with the top of what OCR read. `ocrText` is often empty on these, so read `rawLines`:

```sql
select f.sort_order, f.original_name,
       (select string_agg(l->>'text', ' / ') from (select l from jsonb_array_elements(sr.result->'rawLines') l limit 8) q) raw
from files f left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
where f.note_set_id = '<id>' and f.duplicate_of_id is null and f.page_category is null
order by f.sort_order;
```

If the part name is readable but is not an instrument the parser knows (flex "Part 1 in Bb"), this is by design, not a bug: no alias reads it, and a re-run gives the same result. The path is the manual "Ny stemme" (docs/spec.md, *Voices made by hand*), which adds a `source: "manual"` entry to `note_sets.expected_instruments`; no such entry means nobody made the voice. Names people typed there are logged in `voice_name_corrections` (`created_as = 'custom'`).

To make such a name automatic, add it to `NAMED_PARTS` in `packages/parser/src/instruments.ts` and its section to `INSTRUMENT_TO_GROUP` (spec, *Parts named by their label*). "Bass Line Reinforcement" was added this way on 2026-11-12 (set `6Spjdm79JVYYfehz3Iy9q`). Before adding one, find the words in all of prod (the `rawLines` pattern query below) and look at every non-part page that has them: that set's cover printed the name as a selling point and became a page of the part until the rule was limited to the top quarter of the page. Prove it with a before/after replay diff.

### Unsorted pages that should be in a set (the staging area, *Usorterte sider*)

Unsorted pages are not "Ukategorisert" (that is pages inside a set with no voice). They sit in a **holder**: the staging set of a grouped batch with `ingest_batches.unsorted_pages > 0` (docs/spec.md, *Unsorted pages*).

1. `npx tsx .claude/skills/diagnose/staged-pages.mts [<holderId>]` lists every holder page with parsed title, page type, footer fingerprints and the raw top and bottom OCR lines. Read the bottom lines: running footers ("A Home Alone Christmas - 2") name the song, and grouping does not use them (the parser reads only the page number from them).
2. Replay the batch: `cd apps/web && npx tsx --env-file=.env.local scripts/replay-batch-grouping.mts <batchId> --save <file>`. The `groups:` part says why each group stayed (`no-title`, `unconfirmed-title`). Re-run offline with `--load <file>`.
3. A song whose title is read on many pages but whose group is `no-title`: shrink it with `npx tsx .claude/skills/diagnose/minimize-grouping.mts <file> <docIndex> "<title regex>"` (delta debugging over the real pages; prints the smallest page list that still loses the title). Turn it into a `probe-parser.mts group` line, then a unit test. The synthetic probe often does NOT reproduce a real case (real page 2s read noise like ">mf" as a title), so minimize from real data first.

Finding 2026-11-17 (batch `Tb2YiwFYBQ5oRkIZvLkTS`, 90 unsorted pages, about 60 belonging to a song): see rows *W* and *X* in `voice-and-grouping-weak-spots.md`. The same batch also split *Stjernestøv* over three sets ("Stjernestøv", "4. Sangen fra Nord", "Musikk fra TV-serien"): a movement title and the subtitle each named a set.

### A voice shows the same page twice (missed scan twin)

Score every same-voice pair on dHash, header text (`ocrText`) and full-page text (`rawLines`):

```bash
npx tsx .claude/skills/diagnose/voice-pair-sim.mts <noteSetId>   # per pair
npx tsx .claude/skills/diagnose/voice-pair-sim.mts --all         # distribution over prod
```

Findings 2026-11-18 (set `NfT2szZwPNfmlBYP4_iUp`, Clarinet 1 and Trumpet 3 twice): a rescan squeezed to another aspect ratio lands 16 to 19 dHash bits from its twin (voice-dedupe threshold 15), while two *different* parts of one layout sit 2 to 6 apart; trimming margins before hashing does not help. `ocrText` is header-filtered, often just "Clarinet in Bb 1", so it scores 1.00 for any two pages of one voice. Full `rawLines` text separates them within a real voice slot (name, key, voice, clef): 271 prod page-1/page-2 pairs max 0.82, other non-twins max 0.86 (alike vocal pages), the two twins 0.93 and 0.98. Voice dedupe now merges at full-text similarity 0.90 (`fullTextThreshold`). Without the key in the slot, transposed editions (Horn in F / Eb) reach 0.92, so judge pairs per slot, never per instrument name alone. Baritone "T.C." and "B.C." in one voice are two different sheets (clef guard), not twins. `prod-sql.sh` refuses backslashes: use `translate(x, chr(10), '|')` instead of `E'\\n'` regexes.

A second scan of page 2 that stays shown beside its twin (three pages in a voice, the director leaves one unapproved): check `assigned_instrument->>'pageIndex'` on both. Page 2 often gets its number only from a running footer ("Holiday Cheer - 2"); a rescan whose footer OCR missed has none. Until 2026-12-03 voice dedupe took a page with no number for page 1, so the pair was "different pages" and never compared (set `LixLBCbG-SKWAiO2x0VWH`, 13 voices, 3 to 13 dHash bits apart). Now a page with no number and no `clean_analysis.pageOrder.first` pairs with a numbered page within 13 bits (`unnumberedDhashThreshold`); a re-run ("Kjør på nytt → Analyse") applies it to an old set. The note-set dedupe stage does not catch these: it needs 5 bits plus header text, and the header `ocrText` of the two scans differs. To check a change to the page guard on all of prod, export every shown voiced page (`row_to_json` of `files` + its extract run, one line each) and run old and new `executeVoiceDedupeStage` side by side (copy the old file from `git show`); print pairs only one of them makes.

### A voice lost a page or a whole part: wrong links from voice dedupe (added 2026-12-10)

"The song is not in my part", a song book that shows one page per part, a "Super Part"
or "Soloist 2" that is nowhere: voice dedupe hid the page behind another page of the
same voice. It pairs two pages of one slot when the dHash is at most 15 bits apart or
the full text is 0.90 alike. Since 2026-12-10 two rules keep such pages apart in both
dedupe steps (`packages/core/src/pipeline/page-identity.ts`: different numbered titles,
different part lines), so a link like that is either older than the rules (the set
needs a new analysis run) or a kind the rules do not read (below).
`replay-voice-dedupe.mts` replays voice dedupe on the stored pages of every set and
marks each pair and each stored link by what the two pages print:

```bash
Q="$(cd apps/web && npx tsx scripts/replay-dedupe.mts sql)"
.claude/skills/diagnose/prod-sql.sh --csv "$Q" > <scratchpad>/dedupe-pages.csv
.claude/skills/diagnose/prod-sql.sh --csv "$(npx tsx .claude/skills/diagnose/replay-voice-dedupe.mts sql)" > <scratchpad>/stage-pairs.csv
npx tsx .claude/skills/diagnose/replay-voice-dedupe.mts <scratchpad>/dedupe-pages.csv --stage <scratchpad>/stage-pairs.csv [--stored] [noteSetId ...]
```

Run each `prod-sql.sh` line alone. One line per pair, sorted, so a run before and a run
after a change can be diffed. `TITLES DIFFER` (both pages read numbered song titles and
share none) and `PART LINES DIFFER` ("Part 3 in C" and "Super Part in C", "PART 3" and
"PART 4", "1 Trombone" and "2 Trombone", "T.C." and "B.C.") are the two rules, asked
through `pageDifference`: a stored link with a mark is wrong, and a replayed pair never
has one. `NOT STORED` is a pair production does not hold:
the replay reads every page afresh, so it differs where the stored voice is older or
set by hand. `--stored` lists every stored link with one of the two marks, whichever
step made it: the sets to analyze again. All of production takes about ten seconds.

Findings 2026-12-10 (`docs/changes/archive/2026-12-10-duplicate-content-guards/`): 108 of 2,984
duplicate links were wrong by text, 104 from voice dedupe. 69 hid another song or
movement of a book (one label, many pages of one layout, 6 to 15 bits apart: *18
Christmas Songs* lost 46 of its pages), 35 another part that got
the same voice (flex parts, "T.C." and "B.C.", percussion parts read as one
"Percussion"), 4 another page of the part with no page number read. The rules mark
100 stored links: 94 of the 108 and 6 the reading had missed (a "3 Trombone" behind
"2 Trombone", "Aspirant Solo 2 in Eb" behind "in C"). Not read by the rules, 14 links:
percussion parts whose label is read from a credit line ("Percussion by ...", *Uprising*
7, *Crazy train* 2), a label that is not a line of its own, and
another page of the part with no page number.

The 9 percussion links had one cause, in the parser (fixed 2026-12-10,
`docs/changes/archive/2026-12-10-percussion-credit-lines/`; the sets need a new
analysis run): a drumline piece prints "Percussion by <name>" or "Perc. arr. by <name>"
on every first page, `matchInstruments` read it as `percussion` voice 1, and on a page
where every name is percussion `pickPageInstrument` takes the "percussion" entry over
"Snare" or "Cymbals". "Aux. Perc. 1" was then dropped as a cue of the credit (same name
and voice, shorter alias). The credit phase did not help: it blanks credit lines in the
header text only, and the unfiltered `rawLines` are matched whole. `isSectionCredit`
(`instruments.ts`) now skips such a line. So when several percussion parts share one
voice, print each page's entries with their `raw` text and look for an entry whose
`raw` is no label. And after a rule stops a line from naming a part, check the pages
that named nothing else: with a title or credits and no instrument they turn into
`cover` ("Quint Toms" and "Synth" did, until the parser learned those names).

The replay runs core from source but the parser from `packages/parser/dist` (core
imports `@notegruva/parser`). After a parser change, `pnpm --filter @notegruva/parser
build` first: without it the replay shows no change at all, which looks like a rule
that does nothing (lost a round to this on 2026-12-10).

How the label line is read matters, and both of these fired wrongly on the first try:
the parser's `raw` drops a count in front ("1 Trombone Bb" reads as "Trombone Bb", so
the 1 that tells it from "2 Trombone Bb" is gone) and joins the label with the lines
under it ("Percussion II - 2" with a bar count "(4)", which then looked like another
part than the same page read with "(8)" first). `page-identity.ts` takes the label's
own line from `rawLines` instead. The score-page box match also paired different songs
of a book (the set titled *Org.*, 0.25 to 0.27), which is why the rules are
asked before it.

A numbered title that the rule does not read: `movementNumber` (parser, `movement.ts`)
takes a name that starts like a month for a date ("17. mai"), and the check is loose,
so "5. Deck The Halls" ("Deck" starts like "dec") is not a numbered title. One page in
production on 2026-12-10, left alone: tightening it also changes which page titles
count as movement titles when a set's title is picked.

What does not tell a rescan from another page (all measured that day, do not try
again): a lower dHash threshold (404 real rescans sit at 6 to 15 bits), a floor on
full-text likeness (real rescans with poor OCR go down to 0.6, wrong pairs up to 0.98),
OCR box positions, header text, the first-page sign, bar numbers, a title in quotes
with no number (OCR drops the quotes on one scan).

Two traps when you measure a new rule:

- **A count by text is a lower bound, and a first pass misses whole kinds.** The first
  test looked for label lines that differ in a number and found 98. "Super Part in C"
  behind "Part 3 in C" differs in a word, and showed up only in the replay.
- **Measure a rule in the replay, not pair by pair.** A page a rule takes off one
  primary can pair with another: a second scan then sits behind its own twin (right),
  or the cap of two pages per voice pairs it again (wrong). Judging the stored pairs
  one by one sees neither. And a rule that looks at "any line near the top with an
  instrument word" fires on a score page and an instrument list, which print many
  labels: read only the page's own label line. Replay the dedupe stage too
  (`apps/web/scripts/replay-dedupe.mts`, build core first): a rule in
  `page-identity.ts` runs in both steps.

### Compare two versions of the analysis on made-up sets (added 2026-12-22)

For a change in Phase 2 that should not alter results (a refactor, a new way to store),
with no production data. Needs a second checkout of the old code:

```bash
git worktree add --detach <scratchpad>/old origin/main
(cd <scratchpad>/old && pnpm install --offline --frozen-lockfile && pnpm --filter "./packages/*" build)
.claude/skills/diagnose/compare-phase2.sh <scratchpad>/old 7 11 23     # seeds; 45 s each
git worktree remove --force <scratchpad>/old
```

It runs both on the same 80 made-up sets (`made-up-sets.mjs`: parts, rescans at every hash
distance, covers, instrument lists, blank pages), six times in a row with member edits in
between, and compares every column the analysis writes. A difference is one of three things:
a real one; a state the app cannot make (fix the edit in `made-up-sets.mjs`); or a tie that
the old code left to the order Postgres returned the rows in. On 2026-12-22 it found a bug
that 1,850 tests had not: the pages were analyzed in the order from before the dedupe step.
It says nothing about real OCR: for that, rehearse on a copy (next).

### Rehearse a re-analysis on a local copy (added 2026-12-10)

Before re-analyzing sets in production, run the real thing on a copy.
`rehearse-reanalyze.mts` copies the rows of one org to a throwaway database, runs the
app's own reset and analysis there, and prints per set what changes: pages shown again
or hidden, voices, categories, title, credits, cover, split suggestion, lost page
approvals, hand-set voices that end up hidden. Production is only read. The offline
replays test one step each, and miss what the steps do together.

```bash
R=<scratchpad>/rehearsal; X=.claude/skills/diagnose/rehearse-reanalyze.mts
npx tsx $X export $R <noteSetId>      # every set of that set's org
(cd apps/web && npx tsx scripts/dev-db.mts)   # own terminal or background; prints DATABASE_URL
export DATABASE_URL=<that>            # anything but 127.0.0.1 is refused
npx tsx $X load $R                    # into an empty database
npx tsx --tsconfig apps/web/tsconfig.json $X run $R/new.json [noteSetId ...]
npx tsx $X diff $R/new.json           # stored against re-run
```

`pnpm install` and a build of `packages/*` come first. For old code against new code, load
a second fresh database, `run` with `--root <checkout of the old commit>` (and that
checkout's tsconfig), then `diff old.json new.json`: the stored rows also hold the effect
of older fixes, so stored against new alone blames today's change for too much. The two
runs can go side by side (107 sets took about 5 minutes). `diff` only counts. Then read
every page that changed, before believing the counts:

```bash
npx tsx $X pages $R $R/old.json $R/new.json [noteSetId ...]   # OCR text only
```

`pages` compares the `after` of two runs. For stored against re-run, make the old file from
one run: copy `new.json` with `after` set to its `before`.

**Sets with edited pages** (`image_edited_at` set, by "Rediger bilde" or `restore-cut-headers`): the run would
queue those pages to be read, and the copy has no images. Clear the stamp in the local copy after `load`
(`update files set image_edited_at = null where note_set_id in (...)`). The rehearsal then shows what the
re-run does to every other page, not what the edited pages become. Look at `page_approved_at` of each
page that is swapped: on 2026-12-23 *Snow white fantasy* had five approved pages hidden behind copies nobody
had approved, and the re-run put the approved ones back, so "6 hidden, 5 shown" was a gain.

It prints each page's first lines, the other side of its sheet, and for a hidden page the
page it hides behind. For a page with no label, compare the other sides: a back is a true
copy when its front is a copy too.

After the production re-run, `npx tsx $X check $R/new.json <noteSetId> [...]` compares production
with the rehearsal, page by page and field by field. Run it before the reset too: it then shows what
the re-run is expected to change (0 for a set the rehearsal left alone).

### Rehearse the music pass (added 2026-12-11)

`rehearse-reanalyze.mts export` also copies `omr_jobs`, `music_matches` and `manual_actions`. Bar facts live in
storage, not the database: copy them to a local blob dir first (read only, `readBarFacts` then `storeBarFacts` into
`getStorage("local")`, with `LOCAL_BLOB_DIR=<dir>`; the local provider writes under `BLOB_PATH_PREFIX`, `development`
when unset, so run the pass with the same prefix the copy used). Then call `finishMusicPass` for each grouped batch
against the local copy, with `@/lib/auth` (flag `music`), `@/lib/omr-machine`, `@/lib/reprocess` and `@/lib/ingest-kick`
mocked. Run it as a plain vitest file in the `unit` project: the `db` project's global setup migrates the database and
fails on a loaded copy. To see what the pass would have done before a person sorted by hand, load an older backup of
the org (the sort-plan backups) with the music tables of today. A replay of the levels says what the rules do; the
rehearsal also finds what the data does (a page credited to another arranger of the same carol, in December 2026).

### Rehearse moves and merges (added 2026-12-11)

`pnpm ops apply-sort-plan` applies a list of page moves and set merges. Before `--execute` on production, run it on
the same kind of local copy. `pnpm ops` loads `.env.local`, so call the entry file yourself with the local address:

```bash
cd apps/web && DATABASE_URL=<local> DEFAULT_STORAGE_MODE=local npx tsx src/ops/index.ts apply-sort-plan --org <id> --plan <file>
```

- A new set asks WorkOS for the org's plan. For a plan with a `"to": "new"`, put this before the command above:
  `WORKOS_API_KEY=stub WORKOS_CLIENT_ID=stub NODE_OPTIONS="--import <full path>/.claude/skills/diagnose/workos-stub.mjs"`.
  For that command only: `rehearse-reanalyze.mts` refuses WorkOS variables.
- Then, from `apps/web`, `rehearse-reanalyze.mts start <out.json>` analyzes the sets the plan left waiting (`run` skips them) and prints each title
  before and after. Run the plan once more for titles and voices.
- Then look at three things: every page that became hidden (`music-check.mts copies --pairs <file>` compares its music
  with the page it hides behind), titles and credits (a cover or score page can spoil them), and parts that went missing.
  In the first plan (174 pages, 15 merges) this took out three steps that looked right on paper.
- An analysis writes the title and credits again, so corrected ones go in the plan's `titles` (`{ page, title, arranger? }`) and are
  set by a second run. They are saved as typed, so later analyses keep them.
- Check that every set is still there after the local analysis. On 2026-12-23 *Gurenge* got the title "Winds Score" (the publisher,
  printed on all its pages), and the duplicate check merged it into a leftover set with that title from the same printer batch. Fix in
  the plan: leave no page behind in a set with a noise title (an emptied set is deleted), and put the right title in `titles`.
- Gathering a song from a printer batch: search the stored text for the publisher's number (`WSJ-20-003`), then read the pages scanned
  right before and after the hits (`source_id`, `source_page_number`). Score pages after the first often lack the number.
- The info sheet of a flexible series ("FLEX-7", a chart of every instrument each part can be played on) becomes a set
  of its own with a long list of missing parts. It belongs to the song scanned right before and after it: the number in
  `swpScanCenter_<ms>` is the scan time. Move it there and list it in the plan's `ignore`: left visible, the chart
  gives the song false missing parts (6 on Pie Jesu).
- Taking a wrong cover out of a set does not clear the credits it gave: an analysis writes credits only when it finds some.
- In production (2026-12-11, 176 pages, 14 merges) the sweep analyzed the 46 changed sets in 50 minutes, the first after
  11; unsorted holders stay `file_processing`, which is normal. Wait for those, ask the owner to press Analyse on the sets
  the command names, then run the command again for titles and voices. The result matched the rehearsal page for page.
- A page wrongly hidden as a copy goes in the plan's `voices` (`{ page, like, voice? }`): the second run shows it again on
  the voice of `like`, set by hand. Always give `voice` when `like` is itself renumbered in the same plan.

To find wrongly hidden pages, run `music-check.mts copies` on the whole library and read the low ones against their
printed text (2026-12-11: 2,962 pairs, 151 under 70% of the rhythm, 11 pages really missing). What the rest were:

- Drum parts, and pairs where one scan read only a few bars (`bars` like `[5, 52]`): the same page, a bad reading.
- A page behind the wrong part whose true twin is visible: nothing is missing. Compare the hidden page with every shown
  page of its set (`copies --pairs`) before calling it lost.
- High rhythm with low pitch (under 0.5) finds trombone 1 behind trombone 2, which the rhythm alone passes.

To try other levels or other candidate sets for the music pass without reading bar facts again, score every pair of
shown pages once: `music-matrix.mts <outDir> --org <orgId>` (from `apps/web`, about 20 minutes for 2,618 pages, 27 MB).
It writes `pages.json` and an n x n float32 `matrix.f32` of `barScore`, scores only. The replay that set the levels of
`docs/changes/music-sorts-more/` (2026-12-11) treats every sorted page as unsorted, with the pass's own rules, and once
more with the page's own set taken away (its song has no set, so every placement is wrong). Two lessons from it:
reference pages must be named pages (with every page of a set as a reference, two *Musikk fra Snøfall* strays in
*Highlights from FROZEN* pulled seven more Snøfall pages there at 28 to 47), and only 869 of 2,487 sorted pages had a
stored staff width, so a replay that needs it covers a third of the library.

To try which pages of a set a stray is compared with (2026-12-19, `docs/changes/archive/2026-12-19-music-reference-voices/`): run the matrix
(about 3,000 pages), then `music-pages-meta.mts <same dir> <orgId>`, then `music-reference-replay.py <same dir>` (needs numpy, use a venv).
Lessons: a set's score is the mean of its two best pages, so one whole voice halves the score of a stray page 2; two do not.
And print the set titles behind the "wrong" placements: most were one piece split over sets, or a page that looks misplaced today.
To check the built picker, call `pickReference(setId)` (`lib/music-reference.ts`, writes nothing) for each set from a short tsx
script in apps/web, and score the pages it returns against the same matrix. Sets that still say `reading` explain most of a gap.
The pile given to `barScore` hardly matters: it can only lower a score a little, since the two pages' own shares count too.

A re-run can differ from its rehearsal in the credits. Re-running *Suddenly* on 2026-12-11 turned three right
credits into misread ones ("JAMES KAZIK" to "JAMES KAZII") though the rehearsal kept them. Likely cause, not
proven: `runAnalyze` reads the set's pages with no `order by`, and `deduplicateNames` takes the first spelling
when two are equally common and equally long.

It cannot show a page that needs extract again (no blobs are copied), or what the LLM
would pick (no keys: it refuses to run when they are set). Found with it on 2026-12-10:

- A re-run writes over a typed title and typed credits (2 typed titles of 103 sets).
- 10 of 17 approved sets would change, so never re-run those in bulk.
- A re-run can make a false split suggestion, and while one stands, voice dedupe runs
  per piece and shows second copies. Dismiss it and run again.
- A copy chosen with "Foretrekk denne" survives a re-run (all 87 did).

In production the same day, 11 sets (801 pages) re-run with `reanalyze-sets.mts --any-batch
--write` matched the rehearsal page for page, in about 14 minutes for the last ten. Two sets
reset that evening took 46 minutes: the first sweep came after 16, kicked both
(`reanalyzed: 2` in `fly logs -a notegruva-sftp`), but only one ran, and the next sweep was
30 minutes later. So a set left in `file_processing` with no stage runs is waiting, not
stuck, until a second sweep has passed. Cost:
about 0.35 kr, nearly all of it the worker starting and waiting to stop (about 130 s a
start, two or three sets each). `cost-report.mts` shows 0.01 kr for it, since a set's row
counts busy seconds only: add up the `machine.life` rows of group `worker` instead. A
worker is `performance-4x`, $0.19 an hour; `performance-1x` in `fly.toml` is `sync`.

### Two parts paired as duplicates ("Trombone 2 is a copy of Trombone 1")

The dedupe stage pairs pages by image hash + stripped OCR text; two first pages of one medley that differ only in "1"/"2" pass both gates. What stops them is the distinct-instrument guard (`hasDistinctInstruments` in `dedupe-stage.ts`), so check what the parser reads on each page. Its stage result has no per-pair reason, so:

1. `apps/web/scripts/replay-dedupe.mts` on an export of the set (filter its `sql` with `and f.note_set_id = '<id>'` for a small export). Lines marked `READS DIFFER` are the suspects.
2. Print each page's parsed entries (`parse(ocrText, undefined, undefined, { text: rawLines joined })` from `@notegruva/parser`, the input `buildDedupeInputs` makes). Stray entries are the usual cause: on 2026-11-19 every page of *The Hunchback of Notre Dame* (`t3KMWoGHgsznH2yFjiPY8`) read "bells" from the song title "The Bells of Notre Dame", with random voices. Fixed by comparing each page's own label (`pickPageInstrument`).
3. Prove a change with the replay before/after on **all** of prod (one 14 MB export, `diff` the two outputs): only the wrong pairs may change.

Gotcha: `prod-sql.sh` refuses any query with a backslash (psql meta-commands), so use `replace()` or `[[:space:]]` instead of `\.` or `\s` in regexes.

### Replay the analyze heuristic offline (prove a classification fix)

To validate a parser/classification change against a real note set **without re-running the pipeline or touching the DB**, replay the heuristic on the set's persisted OCR:

```bash
pnpm -r build   # replay imports core source; its deps must be built
npx tsx .claude/skills/diagnose/replay-analyze.mts <noteSetId> [--titles]
```

`--titles` adds the title the parser read on each page (the input to the part-page title vote).

After editing `packages/parser`, run `pnpm --filter @notegruva/parser build` before the replay: core reads the parser from its `dist/`, so without it the replay still shows the old answer (seen 2026-12-13: the fix looked like it did nothing until the build).

`--parsed <regex>` adds every instrument the parser read on each matching page, before analysis picks one, with key, voice and flex part. Use it when a page lost its key or reads a second instrument. Seen 2026-12-13 (*Fra Jul i Blåfjell*, Trumpet 1 "Part 3 in Bb" with no key): flute cue labels inside the music made the page "trumpet + flute", so `attachPartKey` (single-instrument pages only) skipped the key. The cue filter `withoutCues` did not run because `isHeaderLabel` took the "B." of "(B.B.)" (brass-band notation) for an abbreviated staff label.

`--drop <regex>` leaves out every OCR line that matches, to test a suspected cause before writing a fix (`--drop 'carol of the bells'`: is the title the only thing wrong?). On 2026-11-24 it showed that it was not: the page 1 labels still lost their shared part.

`--split` also runs the piece-cluster stage (`packages/core/src/pipeline/stages/piece-cluster-stage.ts`, the "this set looks like two songs" suggestion of docs/spec.md *Detecting a mixed set*) on the analyzed pages and prints the pieces it would suggest, page by page, with each boundary's evidence (`title`, `cover`, `collisions`, `arrangers`, `footer`, `restart`, `score`), or "one piece". Use it on a set that was wrongly offered a split, or on a known mixed set that was not, before touching the weights: the weights are guesses from synthetic fixtures. A sweep over all 18 done prod sets (2026-10-25) gave 3 suggestions, all false positives, and 0 real mixed sets; the write-up is in the side-session notes (`multi-piece-split-prod-replay.md`). What the sweep taught, and what the stage now does about it (2026-10-26): `pageIndex` is almost never detected on real scans, so page 2 of a part looked like a slot collision (now a collision needs a header, title or credit, on both pages); noise titles that pass `usableTitle` ("56 Gently", "sim.", "Hvn.") out-voted the real title on one side and defeated the same-title veto (now any title read on both sides vetoes, with bare numbers stripped); the stage passed raw arranger names to `arrangersConflict`, which expects lower-cased names (now normalized, surnames fuzzy). After these, all 18 done sets read as one piece.

**Explaining a stored split suggestion** (the "Dette settet ser ut til å inneholde N stykker" banner, `note_sets.split_suggestion`): use `npx tsx .claude/skills/diagnose/replay-split.mts <noteSetId>`, not `--split`. It feeds the stage exactly what `detectPieceSplit` in `run-analyze.ts` does (done, non-duplicate, non-ignored pages; stored `page_category` / `assigned_instrument`; title and arrangers from the last analyze run; `createdAtMs` tiebreak), so it reproduces prod's pieces. `--split` re-runs analyze and includes duplicates, and said "one piece" where prod stored five. It also prints the voice slots shared across each cut with their page numbers, which is the collision evidence. To test what a corrected page type would do before anyone edits it, copy the script next to itself and override `pageType` for chosen file ids (2026-11-17: Rail riffs' cut score halves read as score made the set one piece). Compare old and new stage code over every done set by swapping in `git show origin/main:packages/core/src/pipeline/stages/piece-cluster-stage.ts` for one run (the script imports core source, no build) and diffing the first line of each output.

Known false positive (2026-10-30, set `-E440b3FVT8IiKBfRmsfw`, one song scanned as ~15 printer PDFs, "page 1 of every part", then "page 2 of every part"): `compareSheets` returned `different` whenever the page numbers differed, so page 2 of a part against page 1 or 3 of the same part counts as a collision (a second part). All 11 collisions in that set were this. Counting a collision only when both pages have the same page number made it one piece. The title evidence (0.5) there came from OCR junk read as a title ("TTT", a garbled "By Robert W. Smith (ASCAP)") on runs where the real title was not read, so the same-title veto could not fire. Fixed: `compareSheets` now returns `unknown` for differing page numbers (test "keeps parts scanned page by page"). The junk-title weakness is not fixed; it needs a sweep before touching weights.

To sweep again (needs `DATABASE_URL` in `apps/web/.env.local`):

```bash
DB=$(grep "^DATABASE_URL=" apps/web/.env.local | cut -d= -f2- | tr -d '"')
for id in $(psql "$DB" -t -A -c "SELECT id FROM note_sets WHERE pipeline_status = 'done' ORDER BY created_at"); do
  echo "== $id"; npx tsx .claude/skills/diagnose/replay-analyze.mts "$id" --split | sed -n "/== split suggestion ==/,\$p"
done
```

To check a split-stage change against prod's stored state (what prod suggested vs what the code says now), sweep with `replay-split.mts` instead (core source, no build):

```bash
psql "$DB" -t -A -F' ' -c "SELECT id, coalesce(jsonb_array_length(split_suggestion->'pieces'),0) FROM note_sets WHERE pipeline_status = 'done'" |
  while read id stored; do echo "$id stored=$stored now: $(npx tsx .claude/skills/diagnose/replay-split.mts "$id" 2>&1 | head -1)"; done
```

To judge a hit, read the first OCR lines of every non-duplicate page next to the parsed title per page (`--titles`): the real title usually sits on both sides of a false cut.

```sql
SELECT f.sort_order, f.original_name, f.page_category,
       replace(replace(left(COALESCE(sr.result->>'ocrText', ''), 160), chr(10), ' | '), chr(13), ' ') AS head
FROM stage_runs sr JOIN files f ON f.id = sr.file_id
WHERE sr.stage = 'extract' AND sr.note_set_id = '<id>' AND f.duplicate_of_id IS NULL
ORDER BY f.sort_order;
```

The script (in this skill folder) pulls every file's extract `stage_runs` result via psql, feeds it to `executeAnalyzeStage` with no `ANTHROPIC_API_KEY` (heuristic path — per-page classification never uses the LLM anyway), and prints per-page classification plus the derived expected-instruments list in page order. This is exactly what a "Kjør på nytt → Analyse" would compute, so diff its output before/after a code change to prove the fix. Read-only; safe against prod data.

Before/after diff over all of prod in one command (do not edit `packages/` while it runs):

```bash
.claude/skills/diagnose/replay-sweep.sh <outdir> [--split]
```

It replays every done set with HEAD's code (a copy in `<outdir>/head`, your files are not touched) into `<outdir>/before/` and with your working tree into `<outdir>/after/`, both at once, and prints `diff -r`. About a minute for 141 sets. Only the pages you meant to fix should change. Read every changed line, not just the set you fixed: on 2026-11-09 the sweep caught a regression on another set (a stray bass-clef glyph "Trombone 2 7:" became an extra expected voice) and confirmed 20 new keys on 2 other sets against their headers. 8 sets took about 4 minutes. Voice `v0` in the output is the solo voice (`SOLO_VOICE`), not "no voice".

For a parser change, prove it on every done set, not just the reported one (it caught two more mislabelled "MALLET PERCUSSION" pages, 2026-11-03). Without the shared stash: copy the changed source files aside, `git checkout HEAD -- <files>`, rebuild, replay, copy them back, rebuild, then `diff -r old new`. The shell is zsh, so keep the file list in an array (`FILES=(a b c)`); a space-separated string in `$FILES` is not split and every step silently does nothing.

```bash
S=<scratchpad>; mkdir -p $S/old $S/new
psql "$DB" -t -A -c "SELECT id FROM note_sets WHERE pipeline_status = 'done' ORDER BY created_at" > $S/ids.txt
pnpm -r build >/dev/null && for id in $(cat $S/ids.txt); do npx tsx .claude/skills/diagnose/replay-analyze.mts "$id" > $S/new/$id.txt 2>&1; done
# then the same into $S/old with the change set aside, and: diff -r $S/old $S/new
```

Find a label pattern across all of prod (how widespread is a case, e.g. "Solo"/"soli"?). `rawLines` is the unfiltered OCR; `lines` can be empty on pages whose label sits in the margin:

```sql
select l->>'text', count(*), string_agg(distinct coalesce(f.assigned_instrument->>'name','-') || ' v' || coalesce(f.assigned_instrument->>'voice',''), ', ')
from stage_runs sr join files f on f.id = sr.file_id, jsonb_array_elements(sr.result->'rawLines') l
where sr.stage = 'extract' and l->>'text' ~* '\msolo'   -- add: and sr.note_set_id = '<id>'
group by 1 order by 2 desc;
```

Gotcha: `npx tsx -e "<inline script>"` at the repo root cannot resolve `@notegruva/*` workspace imports — write a real `.mts` file instead (the replay script imports core by relative path so it runs from anywhere).

### Garbled voice name (long label with words from other instruments)

The voice heading shows the `raw` of the matching `note_sets.expected_instruments` entry (from the overview/cover page), not the part page's own label. Find it with `psql ... -At -c "select jsonb_pretty(expected_instruments) from note_sets where id='<id>'" | grep '"raw"'`. A raw that mixes entries ("Percussion II (Suspended 4 Horn in F | Conductor Cymbal, …") is the parser's paren join (`groupParentheticalContinuations` in `packages/parser/src/instruments.ts`) running across columns. Dump the overview page's lines with positions to see the layout:

```sql
select round((l->>'centerX')::numeric) x, round((l->>'centerY')::numeric) y, round((l->>'height')::numeric) h, l->>'text'
from stage_runs sr, jsonb_array_elements(sr.result->'rawLines') l where sr.stage='extract' and sr.file_id='<fileId>';
```

A raw that holds two list rows with their copy counts ("Bb Trumpet 1 4 - Bb Trumpet 2", with a false voice 4 beside it) is OCR reading two stacked rows as one line about 2.5 times as tall as its neighbours. Since 2026-11-11 `splitGluedListLine` cuts such a line (seen on set `6Spjdm79JVYYfehz3Iy9q`; what is still open: row V of `voice-and-grouping-weak-spots.md`).

A short name with junk at the end ("Horn in F 6", "Percussion HH", "Drum Set H") comes from a set with no instrument list: its names are the score's staff labels, and OCR glued a clef or a time signature on. `trimStaffNoise` in `analyze-stage.ts` drops it since 2026-12-24 (*New kids on the block*; re-analyze older sets). The part pages' own labels are usually right, so compare the overview `raw` first. A key that makes no sense for the instrument ("flute (D)") has the same cause and can come from a later score page than the one that gave `raw`, since pages merge. It gives a second, `overview-variant` row for the real page. Until 2026-12-24 the hidden overview row counted too, so 8 voices read "10/10"; a stored `voice_summary` keeps the old count until it is refreshed.

Since 2026-11-02 the join uses `centerX`/`centerY` (column by estimated left edge, stop when > 2 line heights below), fixed on set `4AiMZ2mamfd97EJ2UltwG` (3-column Belwin list). Lines OCR itself merged across columns ("Bass Drum, Hi-Hat Cymbal) 2 Tuba in Bb Treble Clef") are still lost. To test the parser on one page alone, write a `.mts` in the scratchpad that imports `<repo>/packages/parser/dist/index.js` by absolute path and calls `matchInstruments(texts, undefined, { centerX, centerY, heights })` on the extract result's `rawLines`.

### Manual action log: everything members did by hand

Since 2026-11-12 every manual action on a note set or its pages is a row in `manual_actions` (`apps/web/src/lib/manual-actions.ts`; docs/spec.md, *Manual action log*). `before` is the state right before, `after` what the member chose, `machine` what analysis and OCR had said at that moment (kept even after a re-run or a delete): `machine->'pages'` on a page action, `machine->'set'` on a set action. Rows start on that date: older edits are not there. A row never says who did it (no email, id or hash), by decision; do not add it.

```sql
-- what people do most
select action, count(*), count(distinct note_set_id) sets, count(distinct org_id) bands
from manual_actions group by 1 order by 2 desc;

-- voice corrections: what the machine said, what the member chose, the page's top text
select created_at::date, note_set_id, f id,
       machine->'pages'->f->'analysis'->>'instrument' machine_said,
       before->'pages'->0->>'assignedInstrumentSource' was,
       after->'instrument'->>'name' chose, after->'instrument'->>'voice' v,
       machine->'pages'->f->'ocrTop' top_text
from manual_actions, jsonb_array_elements_text(file_ids) f
where action = 'page.voice.set' order by created_at desc limit 50;

-- one set's history
select created_at, action, file_ids, after from manual_actions where note_set_id = '<id>' order by created_at;
```

A correction of an `auto` value is a pipeline miss; a change of a `manual` value is the member changing their own mind (and a sign of an undo). The periodic analysis and its evidence bar are described in the spec; it is not built yet.

### Is the review flowing? Pauses between actions, and the wait after a move (added 2026-12-22)

The same log answers "where does the reviewer's time go". Three traps: `machine` is what the pipeline had read, not who acted (every row is a person, so never filter on it being null); never select the whole row (`before` and `machine` are large); a pause of over 10 min is a break, so leave it out.

```sql
-- pause before each action, inside a set and when changing set
with a as (select note_set_id, extract(epoch from created_at - lag(created_at) over w) gap, lag(note_set_id) over w prev_set
  from manual_actions window w as (partition by org_id order by created_at))
select case when prev_set is distinct from note_set_id then 'between sets' else 'same set' end k, count(*),
  round(percentile_cont(0.5) within group (order by gap)::numeric,1) p50_s, round(percentile_cont(0.9) within group (order by gap)::numeric,1) p90_s,
  round((sum(gap)/60)::numeric) minutes
from a where gap < 600 group by 1;

-- after a move: how long until dedupe starts, for both sets
with m as (select created_at, note_set_id src, after->>'targetId' tgt from manual_actions where action = 'pages.move')
select created_at,
  round(extract(epoch from (select min(s.recorded_at - s.duration_ms * interval '1 millisecond') from stage_timings s where s.note_set_id = m.src and s.stage = 'dedupe' and s.recorded_at > m.created_at) - created_at)::numeric) source_wait_s,
  round(extract(epoch from (select min(s.recorded_at - s.duration_ms * interval '1 millisecond') from stage_timings s where s.note_set_id = m.tgt and s.stage = 'dedupe' and s.recorded_at > m.created_at) - created_at)::numeric) target_wait_s
from m order by 1;
```

Measured 2026-12-22 (12 Nov to 20 Dec): 2.9 s in a set, 65 s between sets (p90 305 s), about 26 % of active time. The time between sets includes choosing a set and looking at its first page, so it is not all waiting.

A wait of about 16 s is normal (a worker boots, 3 s settle), and Phase 2 itself takes about 10 s. A wait of over 2 minutes with nothing between 1 and 2 minutes is a lost poke that the recovery sweep picked up. In all 10 logged moves at least one of the two sets waited like that, against 3 of 40 plain re-runs. A move sends two pokes at once, the worker service has `hard_limit = 1`, and `fanOutClaims` swallows the error: that fits, but it is not proven. Since 2026-12-22 the poke is tried twice (`lib/ready-check-wake.ts`) and an idle worker looks for waiting sets itself (`lib/waiting-sets.ts`), so after that change is deployed no wait should be over 1 minute: run the second query again to check.

Approvals left on a version that is not in use (a version swap that was never sent, since the lightbox sent swaps only on close until 2026-12-22; a later re-analysis that picked another primary would look the same). 8 pages in 4 sets on 2026-12-22, and the number should not grow after the fix:

```sql
select count(*), count(distinct f.note_set_id) sets from files f where f.duplicate_of_id is not null and f.page_approved_at is not null and f.ignored_at is null;
```

### Voice renames: where members say the parser named a voice wrong

Since 2026-11-03 a member can rename a voice on the set's page. The current names are on `note_sets.voice_names` (`{ "<name>|<key>|<voice>|<clef>": "Percussion I" }`); every rename is also a row in `voice_name_corrections` (detected heading, the overview's OCR text, before and after, who). Use it as a work list for the parser: each row is a voice we named wrong.

```sql
select created_at::date, note_set_id, instrument->>'name' inst, instrument->>'voice' v,
       detected_name, overview_raw, previous_name, new_name
from voice_name_corrections order by created_at desc limit 50;
```

`new_name` null means the member reset it to the detected name. A row with `merged_into` set (since 2026-11-03) is a merge: the new name matched another voice of the set and the member moved the pages there ("Flytt sidene dit"), so the parser made two voices out of one part. The merged voice is in `note_sets.merged_voices` and its overview entry is left out of the voice list. Several rows for one `voice_id` are the member trying names; the last one is what they meant. Then debug the voice as in *Garbled voice name* below and prove the fix with the before/after sweep. A rename survives re-analysis, so after a parser fix the set still shows the member's name; that is intended.

**Voices made by hand** (since 2026-11-11): "Ny stemme" writes to the same table, with `created_as` set. `custom` is a part name the parser does not know (`new_name` is a candidate alias, `instrument->>'group'` the section the person chose); `known` and `existing` are pages whose label the parser could not read, though the name is a normal instrument. `page_text` is the page's first OCR lines. Rename rows have `created_as` null.

```sql
select created_at::date, note_set_id, created_as, new_name, instrument->>'group' grp, page_text
from voice_name_corrections where created_as is not null order by created_at desc limit 50;
```

### Before/after sweep over every set (any parser or analyze change)

Replay is ~1 s per set and prod had only 9 note sets on 2026-11-02, so sweep all of them, not just `done`. Script: loop `replay-analyze.mts` over `SELECT id FROM note_sets ORDER BY created_at` into `<dir>/<id>.txt`. Run it with the change, then `git stash push -m <tag> -- packages`, `pnpm --filter @notegruva/parser --filter @notegruva/core build`, run it into another dir, `git stash apply <sha>`, drop the entry, rebuild, and `diff` per file. Every diff must be explained by looking at the page (one "lost" page index here was a bar-repeat "(4)" glued on by the old join, i.e. a fix). A fresh worktree needs `pnpm install` before the build.

`replay-sweep.sh` does all of this in one go. While it runs, `packages/` holds HEAD's files for the "before" pass, so run no tests and make no edits there until it prints `restored working tree` (2026-11-10: a vitest run in parallel tested the old files and passed). The same goes for `packages/*/dist`: the HEAD pass rebuilds it, so `tsc` in `apps/web` and Storybook show false errors ("types ... and '"score"' have no overlap") until the sweep ends; rebuild (`pnpm --filter @notegruva/parser --filter @notegruva/core build`) before trusting them again (2026-11-17). Add `--titles` when the change can move which lines count as instrument lines: the title pass uses what is left.

### Rebuild a wrongly-split page for a fixture

When the multi-voice splitter cut a page it shouldn't have, the original cleaned page is reconstructable: each slice's `raw` blob is its cut of the cleaned page, so stacking the "(del 1)"/"(del 2)" raw blobs vertically (sharp `composite`) reproduces the exact pre-split buffer. Feed it straight to `detectVerticalSplits` in a test — no orient/clean prep needed. Used for `christmas-suite-percussion-ii.png` in `packages/core/src/split/fixtures/` of the private fixtures folder. A new fixture page goes in that folder, never in the repo (see `test-support/private-fixtures.ts`).

### Look at the actual page when classification is disputed

For wrong-instrument / wrong-category bugs, don't stop at OCR text: **look at the page, as a masked copy** (see *Never open a real page image* at the top; the staves are grey, the header, labels and footer are as scanned). `files.preview_blob_url` (600px webp), `files.raw_blob_url` and `files.cleaned_blob_url` are object addresses in a private bucket: a plain `curl` answers 403. The mask tool and the other tools here take them as they are and read them with the app's AWS key (`blob-read.mts`, which loads `apps/web/.env.local`). To save a blob to a file, use `npx tsx .claude/skills/diagnose/blob-get.mts <address> <out file>`, never `curl`. A `NoSuchKey` error means the object is gone (deleted note set).

```bash
npx tsx .claude/skills/diagnose/mask-page.mts --out <scratchpad>/masked "<preview_blob_url>"
```

Never `curl` a page to disk and Read it: the gate refuses the file, and the rule is why.

A page with no voice whose top lines hold the end of a part name ("LARINET 3") has a
label the scanner cut at the left edge. `completeCutLabels` (`analyze-stage.ts`) gives
it a voice only when exactly one voice of the set fits; `replay-analyze.mts` shows the
result, and `readCutLabel` (`@notegruva/parser`) what one line reads as.

Then Read the `.masked.png`. This settles in seconds what OCR lines can only hint at (label position, multiple songs per page, whether a "list of instruments" is a percussion part header vs a real instrumentation page). Compare `stage_runs` extract `rawLines` (everything OCR saw, with `height`/`centerY` and, on Paddle lines, `centerX`; `pageWidth` is often null, the raw image width is not) against filtered `lines`/`ocrText` (spatial top-of-page filter; on layouts where the instrument label sits in the left margin, it often survives only in `rawLines`).

Many pages at once: `contact-sheet.mts` (this folder) puts 12 pages on one image with a caption on each, the whole page or only its top part (headers). It masks every page first, so the sheet may be opened (about a second per preview the first time; the masked pages are cached in `img/`).

```bash
.claude/skills/diagnose/prod-sql.sh --csv "select id, sort_order, to_char(created_at,'DDHH24MI'), coalesce(page_category::text,'none'), coalesce(assigned_instrument->>'name','none'), preview_blob_url from files where note_set_id='<id>' and duplicate_of_id is null and ignored_at is null order by created_at, sort_order" > pages.csv
npx tsx .claude/skills/diagnose/contact-sheet.mts pages.csv out 4 480 0.3   # 4 columns, 480 px wide, top 30% of each page
```

## Pages left sideways or upside down ("not aligned", real parts in Ukategorisert)

A part page that sits in "Ukategorisert" and is not a duplicate is often a page
orient never turned upright: OCR then reads nothing, so analyze has no label.
Find them by the stored rotation, the odd ones stand out from the rest of the scan:

```sql
select source_page_number pg, page_category, clean_analysis->>'orientation' ori, clean_analysis->>'imageType' type,
       clean_analysis->>'staffSystemCount' staves, clean_analysis->'crop' crop
from files where note_set_id = '<id>' and duplicate_of_id is null order by sort_order;
```

Then read what orient saw: `stage_runs` with `stage = 'orient'`, `result->'signals'`.
`coarse` at confidence 0 next to `structural` 90 at confidence 1, with
`imageType: cover` on a music page, means the staff count came out under 3 both
ways, so orient called the page a cover and skipped the quarter-turn
(`orient/index.ts`, "Structural cover check").

Reproduce on orient's real input (not the `raw/` blob, see `fetch-source-page.mts`):

```bash
npx tsx .claude/skills/diagnose/probe-orient.mts [--bands] [--whole] <outDir>/page-N.png ...
```

It prints the staff count as scanned and turned 90 (counted as orient does: on
the content crop, along the page's tilt), the cover verdict, the coarse verdict
and the crop, with no OCR. `--bands` lists each ink region the staff test saw;
`--whole` counts on the whole image with no tilt handling, as orient did before
2026-11-12.

Seen 2026-11-12 (set `Zcd_TgHB7RNAzmabQM9ca`, 117 pages, 6 left sideways): A4
sheets lying sideways on an A3 glass, so the sheet is half of the 4676x6613
image. `countStaffSystems` measured against the whole image: at 800/1600 px the
five staff lines fused into 1 or 2 bands and the widest row reached about 0.20,
never the 0.40 fallback. Failing pages counted 2 staves, a passing one 5 of 9,
so every page of such a scan passed by luck. A tilt does the same on its own:
side 81, 3.1 degrees off, counted 1 of 7 even on the crop. Fixed that day: orient
counts on the content crop and along the measured tilt (docs/spec.md,
*Structural cover override*). Pages stored before the fix stay sideways:
"Kjør på nytt" does not redo orient, they must be reprocessed from the source PDF.

The text check behind the geometry (orient's 4-way OCR fallback) missed the same
pages: it counted every OCR character, and sideways music reads as dozens of
loose characters (62 on side 103, over its "no text" limit of 40), so the
sideways rotations were never tried. It now scores real words (`wordScore`,
runs of 4+ letters): wrong rotations score 0 to 15, upright ones 22 to 1370,
except continuation pages with almost no text (4 and 5), which only the
geometry can place. To see a page's scores at all four rotations, OCR it with
`detectWithPaddle` from `packages/ocr/dist/index.js` at 1600 px wide per
rotation and sum `mean × letters`.

To check a change to the count on a whole scan: `pdfimages -png source.pdf p`
gives every page (`p-090.png` is side 91; same size as the worker's render but
not the same pixels, so settle a single page with `fetch-source-page.mts`),
then loop the probe over them with and without `--whole` and diff the verdicts.

No ImageMagick on this machine: for a contact sheet use `contact-sheet.mts`. To
look at one of these pages, mask it first (`mask-page.mts <outDir>/p-090.png`);
the rendered pages themselves are for the tools, not for Read.

### Staff lines not quite level (pages tilted a little)

Do not open the page: measure it. `npx tsx .claude/skills/diagnose/page-tilt.mts <cleaned image, folder or address> [...]` prints the tilt left on each page in degrees, from two independent readings (the pipeline's sweep, and the slope of each staff), with a summary line. Numbers only, so it is safe on unmasked pages. With `--orient [--turn 180]` the files are original scans (`fetch-source-page.mts`): it turns each one by the angle orient would pick, then measures what is left, so a change to the sweep can be tested on hundreds of pages in a minute (no OCR). The full `orient()` took about 8 minutes for 221 pages on a laptop.

What orient applied is `stage_runs` (`stage = 'orient'`), `result->>'skewDeg'` (and `result->>'correction'` for the turn). It is a rotation, so its sign is the opposite of the tilt. Compare it with what is left: when the two are the same size on page after page, half the tilt was taken out. That was the bug found on 2026-12-16: the sweep's right answer was averaged with the OCR box angle, and PaddleOCR v5 boxes are always upright, so that angle is always 0. A `skewDeg` ending in 5 hundredths was the sign of it in the database, since the sweep itself gives whole tenths.

- Check a home-made measure on pages turned by a known angle before believing it. One based on row sharpness said "0.00 on all 220 pages": it could not see a tilt under about 0.1°.
- The spread between the staves of one page shows a bent sheet (0.1° is normal, 0.5° is a bent one). One rotation cannot level it.
- A cover has no staves. Judge its angle by running Paddle on the page at each candidate angle: the boxes of long text lines are lowest when the text is level.
- Stored pages keep their tilt: "Kjør på nytt" does not redo orient.

### A line, shadow or leftover at the page edge

Do not open the page: measure it. `npx tsx .claude/skills/diagnose/edge-profile.mts [--edge bottom|top|left|right] [--depth 60] [--all] <image or URL> [...]` prints, per row or column from that edge at the 800 px width clean analyses at, the share of ink pixels and the mean brightness (numbers only, so it is safe on unmasked pages). Three things that cost time on 2026-12-04 (set `-WaYx4XHVBYlWVIHK8up2`, a paper-edge line under every page):

- `raw_blob_url` is the page **after** clean. The clean input is the `original` blob (`production/original/<fileId>.png`, public, kept 7 days: `files.original_expires_at`). Run `clean()` from `packages/core/src/clean/index.ts` on it in a script to test a change.
- The crop adds 25 analysis px of padding, so the outermost content of a cleaned page sits about 38 rows from the edge of an 800 px wide copy. A thin band there, below the footer, is the leftover.
- The mask covers thin lines too (it reads them as staves), so a masked copy cannot show that a line is gone. Prove it with the profile.

Clean is not re-run by "Kjør på nytt": stored pages keep their old crop until they are scanned again.

## Wrong scan shown as the primary ("I had to pick a less cut one")

A member's manual pick of a twin is stored as `files.page_approved_at` on the
twin they chose, so `page_approved_at is not null` lists every swap they made.
The primary order is approved, then not `scan_cut`, then earliest
(`voice-dedupe-stage.ts`). `scan_cut` only sees ink at the scanner frame's edge:
a photocopy that was cut before scanning, lying inside an A3 frame, is never
flagged ("Highlights From GREASE", 2026-12-14: 1 of ~30 cut pages flagged).
Check the frame size with `pdfimages -list` on the source PDF
(`fetch-source-page.mts`); 4676x6613 at 400 dpi is A3. Then:

```bash
npx tsx .claude/skills/diagnose/twin-clip.mts <noteSetId>
```

prints, per stored twin group, how many letters each twin shows more than the
primary, head to head, with the same code both dedupe steps use
(`lettersGained` on `edgeLines`: header and footer only, letters cut inside a
word only); 4 or more switches the primary. It made 5 of the 9 member picks on
that set; on the other 4 the cut copy lost only 0 to 3 letters of what OCR
read. When tuning that rule, replay all of production with
`apps/web/scripts/replay-dedupe.mts` ("unclipped" lines) and
`replay-voice-dedupe.mts`, then make masked copies of a few switched pairs:
the first versions switched on OCR noise (notes read as "aaaa", tiny
copyright text, "5 in tempo" against "in tempo") in 29 sets. In the page
export those replays read, a page's OCR is `rawLines` (with `centerY`) and
`pageHeight`; `lines` is the filtered set and is often near empty, so a
helper script that reads `lines` sees no cut at all. Core's `tsc` build writes
`dist/` even when it fails to type-check: run `npx tsc --noEmit` in
`packages/core` before trusting a replay. A cut
label also breaks the voice name ("ARITONE SAXOPHONE" became plain
"saxophone").

### The copy shown has pencil on it (added 2026-12-17)

Both dedupe steps prefer a copy with less pencil (`files.pencil_marks`, docs/spec, *Copies with pencil marks lose canonical*). A page stored before 2026-12-17 has null there until `pnpm ops backfill-pencil-marks` reads it, and then takes no part. To measure pages without the column (or try a new threshold), save their raw blobs with `blob-get.mts` into a scratchpad folder and run `measurePencil` from `packages/image/src/pencil.ts` on each (numbers only, never open the files), into a csv of `id,pencil`. Both replays take it: `replay-dedupe.mts <export> --pencil <csv>` prints `clean <written-on> pencil=N -> <clean> pencil=M` lines, and `replay-voice-dedupe.mts <export> --pencil <csv>` against a `--no-pencil` run shows what voice dedupe moves. On *Christmas Joy* the `--no-pencil` voice replay matched production with 0 differences, a good check that the replay itself is sound before trusting the pencil diff.

## Voice warnings: which signal fired

"X is missing a page" reports are often about a different warning than the user
names. Read the page text first (`get_page_text` in Chrome), then map the text to
its source. All of it is computed live in `apps/web/src/app/notesett/[id]/_components/voice-validation-summary.ts`;
the pure checks are in `voice-completeness.ts` beside it.

| UI text | meaning | source |
|---|---|---|
| banner "Mangler stemmer: mangler X", row "Mangler" | an `overview` entry in `note_sets.expected_instruments` matched no page. The banner uses the instrument name only, so "mangler vocal" can mean "Opt. SATB Choir" while the vocal solo is fine; check each overview entry's `raw` | `isMissing` / `missingNames` |
| row "N sider — kan mangle sider" | structurally short: a page-index gap, missing rehearsal letters vs the set consensus, or few staves with no final barline | `isVoiceStructurallyShort` |
| banner "mangler saxophone" with alto/tenor/bari pages present | a family-plural overview line ("SAXES", "CORNETS") parses to the generic or voice-1 name, and `isOverviewCovered` only matches that exact name, so sibling instruments do not cover it (set `rISbKMM70Kt4DQRdbW01Y`, 2026-12-12) | `isOverviewCovered` |
| row "Valgfri" | optional overview entry ("Opt.", "ad lib", "valgfri") with no page; never missing | `isOptionalPart` in `@notegruva/parser` |

"I can't give this page a voice" / "X is missing" on a set with shared parts: an overview entry can be folded into a shared-part row (seen 2026-12-01, set `6zO6QD-PHMNAA4bpcZwx3`: "Oboe (opt.)" and "Bells (opt.)" both went into the "Oboe-Bells" row under OBO, so SLAGVERK had no bells row). The voice picker search (`filterPickerGroups` in `voice-picker-model.ts`) matches only the row heading and the section name, not Norwegian aliases, so "klokkespill" finds nothing there. Read the live list as text (`get_page_text`, never a screenshot) to see which rows exist. To see what "+ Ny stemme" would do with a name, call `resolveNewVoice` (`lib/custom-voice.ts`) from a throwaway `*.test.ts` in `apps/web/src/lib` with the set's voices and run it with `npx vitest run <file>` (delete it after).

The per-page inputs live in `files.clean_analysis`: `rehearsalMarks` (letters
with confidence), `hasFinalBarline`, `staffSystemCount`. Page markers ("- 2")
are `assigned_instrument.pageIndex`.

```sql
select assigned_instrument->>'name', assigned_instrument->>'voice', clean_analysis->'rehearsalMarks',
       clean_analysis->'hasFinalBarline', clean_analysis->'staffSystemCount', assigned_instrument->'pageIndex'
from files where note_set_id = '<id>' and duplicate_of_id is null and page_category = 'instrument' order by 1, 2;
```

These per-page values are computed in the **clean** stage, so "Kjør på nytt"
does not refresh them. After a fix to the final-barline detector, re-detect with
`cd apps/web && npx tsx --env-file=.env.local scripts/backfill-final-barlines.mts <noteSetId> --recompute`
(a prod write; it only writes changed values). It covers every non-ignored file,
duplicates and covers included. To test a detector change on all of prod first,
download every `raw_blob_url` of those same files (not just non-duplicate
instrument pages, or the write count will surprise you) and diff the old and new detector
outputs (a copy of the old file from `git show HEAD:...` imported beside the new).
Sparse percussion parts (few staves, mostly rests) are the usual false
"kan mangle sider": they rely on the final barline to override the low staff count.

The set list reads a stored copy, `note_sets.voice_summary`, refreshed only at the
end of analysis and after a manual voice edit. After changing the completeness
logic, existing sets keep their old status on the list until "Kjør på nytt →
Analyse".

## Styreportalen upload warnings ("N av M sider: resten er ikke godkjent")

A member's "Gi tilbakemelding" mail (`lib/note-set-feedback.ts`) holds only their
free text; when it is a list of upload warnings, they pasted the result panel
(`external-ingest-panel.tsx`, messages from `styreportalen/portal-sink.ts`) and are
asking whether something is wrong. Page approval is `files.page_approved_at` /
`page_approved_by` (set page by page by the director). Read it per voice:

```sql
select sort_order, assigned_instrument->>'name' inst, assigned_instrument->>'voice' v,
       page_approved_at, original_name
from files where note_set_id = '<id>' and page_category = 'instrument' and duplicate_of_id is null
order by inst, v, sort_order;
```

Seen 2026-12-02 (*Holiday cheer*, `LixLBCbG-SKWAiO2x0VWH`, 14 voices "2 av 3"): every
unapproved page came from one printer PDF that was a second scan of page 2. Its OCR
(`stage_runs` extract `rawLines`) matched page 2 ("70 Richly", "86 Winter Wonderland",
"Optional Ending") minus the "Holiday Cheer - 2" footer. Dedupe had missed the twins,
the director rightly skipped them, and the upload was correct. So check first whether
the left-out pages are unmarked scan twins (a dedupe miss) before treating the
warning as an upload bug.

### A screenshot of the confirm step ("Bekreft") with no set id (added 2026-12-04)

The confirm step (`sync-confirm.tsx`, lists built by `styreportalen/voice-plan.ts`
`nameChanges` and `proposeMissingVoices`) shows portal voice names, not our labels, and
no title. Find the set by an unusual voice in the list, newest first:

```sql
select f.note_set_id, s.title, count(*) from files f join note_sets s on s.id = f.note_set_id
where f.assigned_instrument->>'name' = 'horn' and f.assigned_instrument->>'key' = 'Eb'
group by 1, 2 order by max(f.updated_at) desc limit 8;
```

Then `voice-rows.mts <id>` gives the voices to hold against the screen, and the printed
label of each page is `stage_runs` (stage `extract`) `result->>'ocrText'` (there is no
OCR column on `files`). "Holdes tilbake" means no approved page, "Uten sider som ikke er
godkjent" means some. The band's own voice list is only in the portal (sign-in needed,
`styreportalen-docs` `portal.mts list`), so whether a proposed new voice already exists
there under another name cannot be read from the database.

## Status stuck ("can't get it to Publisert / Godkjent")

The status badge is derived, never stored: `noteSetStatus()` in
`apps/web/src/lib/note-set-status.ts`. "Publisert" needs
`external_ingest_status = 'done'` and `external_ingested_at` >= the last
content change (`pages_added_at`, or the newest `files.created_at`); "Godkjent"
needs `approved_at` >= the same. Compare the stamps first:

```sql
select pipeline_status, external_ingest_status, external_ingested_at, approved_at, pages_added_at,
       (select max(created_at) from files where note_set_id = ns.id) latest_page,
       external_sync_check - 'pages' last_check
from note_sets ns where id = '<id>';
```

A sync older than the content change keeps the set at "Godkjent". If
`last_check.state` is `unchanged`, the director clicked "Last opp" and the
check found nothing to send; before 2026-12-04 that left `external_ingested_at`
alone, so the set could never reach "Publisert" (fixed in `runSyncCheck`,
`lib/external/sync-check.ts`). Seen on set `6Spjdm79JVYYfehz3Iy9q`.

Screen recordings (`.mp4`) the user sends of a set's page show real pages: do not
extract or open frames. Ask what they clicked and read the DB instead.

## Quick reference

### Diagnostic API

- `GET /api/dev/pipeline` — overview of all note sets with stuck/failed stages and active runs.
- `GET /api/dev/pipeline?id=<noteSetId>` — detailed per-file and per-stage breakdown.
- `POST /api/dev/pipeline?id=<noteSetId>` — abort current run, reset, and re-trigger pipeline.
- `DELETE /api/dev/pipeline?id=<noteSetId>` — abort a running pipeline without re-triggering.
- `DELETE /api/dev/pipeline` — abort **all** active pipeline runs.

Source: `apps/web/src/app/api/dev/pipeline/route.ts`

### Server log format

All pipeline stages emit structured JSON logs prefixed with `[pipeline]`:

```
[pipeline] {"ts":"...","pipeline":"dedupe","noteSetId":"abc12345","message":"executeDedupeStage started"}
[pipeline] {"ts":"...","pipeline":"dedupe","noteSetId":"abc12345","message":"executeDedupeStage done","durationMs":1234}
```

Logging utilities: `apps/web/src/lib/pipeline-log.ts` (`pipelineLog`, `pipelineTimed`)

## Abort system

Every note-set pipeline run is registered with an `AbortController` in `pipeline-log.ts`. The signal is threaded through every stage runner (`runDedupe` → `runAnalyze`; `store` is an inline no-op at the end of `runAnalyze`).

Between operations, each runner calls `checkAborted(signal)` which:
1. Yields to the event loop via `setTimeout(0)` — keeps the server responsive
2. Throws `"Pipeline aborted"` if the signal is aborted

Fetch calls use `AbortSignal.any([signal, AbortSignal.timeout(30_000)])` so they respect both abort and timeout.

To abort from code: `abortPipelineRun(noteSetId)` from `pipeline-log.ts`.
To abort via API: `DELETE /api/dev/pipeline?id=<noteSetId>`.

When a stage catches an abort, it marks the stage_run and note set as `"failed"` with error `"Aborted"` and stops the chain.

## Which machine is doing the work?

"Are we starting enough workers?" Check first that the work goes to workers at all. Until 2026-11-13 (branch `hk/fly-servers-ocr-reanalysis-95ecd8`), "Kjør på nytt → OCR + Analyse" (`/api/ingest/reextract`) ran orient + clean + OCR inside the web request, 3 pages at a time on the small web machine, and started no worker. Seen on set `6zO6QD-PHMNAA4bpcZwx3`: 4 of 51 pages in 10 minutes (about 54 s extract, 18 s clean, 13 s orient per page, one `ocr.paddle-base` pass of 105 s), 1 worker up but only answering ready-check pokes ("48 files still active, waiting" plus proxy `hard limit` warnings), and a Sentry error "Connection terminated unexpectedly" on a `stage_timings` insert from `POST /api/ingest/reextract`: the starved CPU dropped DB connections. Now the route queues the pages (`files.rerun_mode = 'raw'`, `lib/rerun-pages.ts`) and the workers read them; the Phase 2 starts from the web (`rerunAnalysis`, a page category change, `/api/ingest/uploading`) go through `kickReadyCheck`; "Kjør AI OCR" queues its page with `rerun_mode = 'vision'`. Signs that pages are processed on web again:
- `stage_timings` for the set has `extract` rows but no `worker.page` rows (only workers write `worker.page`).
- `fly logs -a notegruva --machine <web id> --no-tail` shows `[pipeline]` lines, or `fly machine list -a notegruva` shows the worker group stopped while pages are `processing`.
- A page queued by a re-run keeps `files.rerun_mode` until its read is stored: `select status, rerun_mode, count(*) from files where note_set_id = '<id>' group by 1, 2`.
To re-survey for heavy work on web: `rg -l "processAndStore|checkNoteSetReady|startNoteSetPipeline|executeExtractStage|sharp" apps/web/src/app` and check each caller. `applyImageEdit` (one sharp rotate/crop + preview) stays on web on purpose: docs/spec.md *Fast requests on the web machine* allows light image work on one page, and the lightbox save is optimistic. The "God dag / gjør seg klar" screen ("våkner fra dvalen" before 2026-12-04) is the web machine cold-starting (web has `min_machines_running = 0`) or a request stalled behind heavy work: check the machine's `Starting machine` time against the click.
Expected fleet for a queued set: `ceil(pending / PAGES_PER_MACHINE)`, max `MAX_FLEET` (10 and 8, `lib/ingest-fanout.ts`).

## Diagnosing a hang

1. **Hit the API** to find which note set and stage is stuck:
   ```bash
   curl http://localhost:3000/api/dev/pipeline | jq '.noteSets[] | select(.stuckStages | length > 0)'
   ```

2. **Check elapsed time** — `stuckStages[].elapsedMs` shows how long it's been in "processing". Anything over 30s for note-set stages (dedupe/analyze/store) is suspicious. File-stage processing (clean/orient/extract) can take 10-30s per file due to PaddleOCR.

3. **Abort if stuck** — don't wait, just kill it:
   ```bash
   curl -X DELETE "http://localhost:3000/api/dev/pipeline?id=<id>"
   ```

4. **Check server logs** for the last `[pipeline]` entry for that note set ID — it tells you exactly which operation started but never completed.

5. **Get detail** for the specific note set:
   ```bash
   curl "http://localhost:3000/api/dev/pipeline?id=<id>" | jq .
   ```
   Look at `noteSetStages` for the stage with `status: "processing"` and high `elapsedMs`.

## A blank or stuck page in the web app (not the pipeline)

Ask for the URL, browser/device and whether a reload or new tab clears it first: a screenshot has no address bar. Then check the server: `curl -s -o /dev/null -w "%{http_code} %{time_total}s\n" https://app.notegruva.no/api/health`, `fly status -a notegruva` (which `web` machines are started) and `fly logs -a notegruva --no-tail` (all process groups mixed; worker machines dominate).

Three layers paint the paper color `#faf9f7` while the server is slow or down, and **all three show text** ("Notegruva gjør seg klar …", greeting, dots) plus a paper grain:
- `public/sw.js`: a navigation that takes over 3 s, fails or answers 5xx gets the cached `public/offline.html`. Production only, and only for returning users (the worker installs on a warm visit).
- `_components/cold-start-guard.tsx`: in an already loaded tab, a stalled or failed fetch whose `/api/health` probe also fails puts a fixed overlay with `<WakingScreen>` over the page.
- `offline.html` parks on "Prøv igjen om litt" after two auto-reloads in a minute.

So a screenshot that is **one flat color with no text and no grain** is none of these. Measure it instead of eyeballing it (PIL is not installed; use sharp from `packages/image`):
`cd packages/image && node -e "require('sharp')('<png>').raw().toBuffer({resolveWithObject:true}).then(({data,info})=>{const m=new Map();for(let i=0;i<data.length;i+=info.channels){const k=data.slice(i,i+3).join();m.set(k,(m.get(k)||0)+1)}console.log([...m].sort((a,b)=>b[1]-a[1]).slice(0,5))})"`
Seen 2026-11-09: a flat `250,249,247` screenshot while prod was healthy; cause not found (no URL given).

## The "gjør seg klar" splash right after an action (added 2026-11-12)

The layers that show the splash are listed under *A blank or stuck page in the web app*. In a loaded tab it is most likely `cold-start-guard.tsx`: a fetch stalled and the `/api/health` probe failed too. So a splash after an action, on a machine that was awake, means the `web` machine (one shared vCPU) was busy or down. Check in this order:

1. Was it a deploy or a crash? `fly logs -a notegruva --no-tail | sed 's/\x1b\[[0-9;]*m//g' | grep -e <web machine id>` (ids from `fly machines list -a notegruva`, process group `web`). A deploy shows `Pulling container image` and `SIGTERM received`; an OOM shows exit 137. Since the web machines are replaced blue-green (2026-12-22), a deploy should show no splash: the new machines have new ids and pass `/api/health/ready` before the old ones stop. A splash in a deploy is then a fault in that, not normal. `proxy[...] Starting machine` for the second web machine with neither means the first one was too busy to take requests.
2. Did a server action do heavy work inline? Time it from the rows it writes. For an action that logs to `manual_actions` and then stores a stage result:
   ```bash
   .claude/skills/diagnose/prod-sql.sh "select a.created_at logged, round(extract(epoch from (sr.updated_at - a.created_at))) work_s from manual_actions a join stage_runs sr on sr.file_id = a.file_ids->>0 and sr.stage = 'extract' where a.action = '<action>' and a.created_at > now() - interval '2 days' order by 1 desc limit 15"
   ```
   On 2026-11-12 this gave 8 to 19 s for `page.image.edit`: `applyImageEdit` ran `executeExtractStage` (OCR) in the request. Fixed by queueing the read for the workers (docs/spec.md, *Image edits* and *Fast requests on the web machine*).
3. Grep the action for `executeExtractStage`, a vision call or an awaited Phase 2. `fly.toml` says `web` runs no OCR; any such call in `apps/web/src/app/**/actions.ts` breaks that. (`rerunVisionOcr`, the last one that did, was removed on 2026-12-15 with the "Kjør AI OCR" button.)

4. Was the web vCPU throttled? This is the usual cause when steps 1 to 3 find nothing. `shared-cpu-1x` runs on a CPU balance and is cut to 1/16 of a CPU when it hits 0, and a fresh machine (every deploy) starts at about 4,500 instead of 50,000. Read balance, throttle, busy CPU and responses per minute with the read-only `fly-metrics.sh` (it sends the `FlyV1` token; `Bearer` gives 401):
   ```bash
   W='instance=~"<web id 1>|<web id 2>"'; S=$(date -u -v-60M +%Y-%m-%dT%H:%M:%SZ); M=.claude/skills/diagnose/fly-metrics.sh
   $M "min by (instance)(fly_instance_cpu_balance{app=\"notegruva\",$W})" $S
   $M "round(sum by (instance)(rate(fly_instance_cpu_throttle{app=\"notegruva\",$W}[1m]))*100)" $S
   $M "round(sum by (instance)(rate(fly_instance_cpu{app=\"notegruva\",mode!=\"idle\",$W}[1m]))*100)" $S   # 10000 = one full vCPU
   $M "sum by (instance,status)(increase(fly_app_http_responses_count{app=\"notegruva\",$W}[1m]))" $S
   ```
   Seen 2026-12-13 (v286): about 1,000 `302`s a minute, which are `/api/files/[id]/image` redirects from thumbnails and lightbox preloading. Each one runs the session and org check and a DB read. The balance went from 5,400 to 0 in 3 minutes, then CPU ran at 100% while throttled, `/api/health` timed out (the splash said "Kobler til …"), and a query died with `Connection terminated unexpectedly`. The same minutes, the set's stored Styreportalen check (`startSyncCheck`, a headless Chromium that runs on `web`, not on `sync`) failed with `VOICE_CHECK_FAILED: page.goto: Timeout 60000ms`, and it was most of the CPU: busy CPU went from about 10 % to 100 % as the check started (20:32 Oslo time). So when a splash and a portal timeout show up together, look for a check or a portal login on `web`. The 2026-12-04 case below has the same signs. Fixes proposed to the owner: put bucket URLs straight into the page, give web a dedicated vCPU (`performance-1x`, like `sync`), and make web boot without loading sharp, onnxruntime and pdfjs.

   Seen again 2026-12-14 (v298, Chromium already off `web`): a 208-page re-extract at 12:21 led to about 240 `200`s a minute on `web` for 7 minutes (polling while the workers ran: a processing set page runs three loops every 3 s per tab, `getFileStatuses` for all unfinished pages in `use-note-set-state.ts`, `router.refresh()` plus a `POST /api/ingest/process` re-kick in `note-set-detail.tsx`, and `/api/activity`; about 100 requests a minute per tab, hidden tabs included, so 240 a minute is 2 or 3 tabs), busy CPU about 33 %, and the balance fell from 11,400 to 0 by 12:28. It had only climbed back to about 2,000 when the owner approved many pages at 12:38 (busy CPU 45 % to 80 %); the balance hit 0 at 12:39, throttle jumped, and a new DB connection died with `ECONNRESET` "socket disconnected before secure TLS connection was established" after 18 s (`closeQuietBatches` in the SFTP sweep). That DB error is a symptom of the throttle, not a database fault: check the balance before blaming the pooler. The pool in `apps/web/src/db/index.ts` has no `connectionTimeoutMillis`, so a starved connect hangs until the socket resets.

Seen again 2026-12-14 (v299, after PR 53 calmed the polling, all workers stopped): the balance hit 0 six times between 13:11 and 14:06 UTC with only 10 to 30 requests a minute, yet busy CPU at 100 %. Few requests, full CPU means each request is heavy: line the CPU minutes up with the owner's clicks, per minute and action:
   ```bash
   .claude/skills/diagnose/prod-sql.sh "select date_trunc('minute', created_at) m, action, count(*) from manual_actions where created_at > now() - interval '70 minutes' group by 1,2 order by 1"
   ```
   Every spike matched a burst of `page.verdict.set` (22 to 32 a minute: Enter in the lightbox). `setPageVerdict` calls `revalidatePath` on the set page it runs from, so each keypress re-renders the whole set page and layout (signed image links for every page, `listPickableSets`, header counts, and the org-wide `loadStaged` + `suggestPlaces` in `UnsortedSuggestionSlot`), although the lightbox already keeps the verdict optimistically. Look for `revalidatePath` of the current page in any action a member fires many times a minute. The Sentry connector in these sessions reaches another org (not Notegruva), so there are no traces to time a render with; `manual_actions` plus the metrics are the evidence.

Seen again 2026-12-14 (v293, deploy of PR 40 at 08:32 Oslo time, web still `shared-cpu-1x`): the fresh machine started at a balance of about 5,000. From 08:39 the owner approved sets and browsed pages: 100 to 640 `302`s a minute (image redirects) plus about 100 `200`s. The balance hit 0 at 08:43, the throttle went to about 90 %, `/api/health` failed at 08:44, the proxy woke the second web machine, and the splash said "Kobler til …". The stuck machine stayed `started` with a critical check and kept getting requests. Memory was fine (1.2 GB free). There were no `app[...]` lines after `[server] ready`, so logs alone show nothing: go straight to step 4. Look up the machine ids with `fly status`. Use `fly logs -i <id>` to read one machine. `fly ssh console` is refused in auto mode, so you can't see the processes from inside the machine, and the metrics are enough anyway.

5. **Balance fine, CPU spike, few requests: one render blocks the event loop.** Seen 2026-12-16 (v316): two "Ikke her" clicks (`pages.suggestion.dismiss`, 12:06:52 and 12:07:03) gave the splash with the balance still at 7,800 and no throttle, but busy CPU 63 % for that minute from about 1 % before. Node is single-threaded, so a render that does seconds of sync work also stalls `/api/health`, and the splash shows after 3 s. The cause: `dismissSuggestion` calls `revalidatePath` on the set page, and every set page render runs `loadSuggestionForSet` → `loadStaged` → `readPageEvidence` (`lib/staged-page-evidence.ts`), which runs the full parser over every unsorted page in the org (about 2,000), about 1.8 s CPU on a laptop and several seconds on `shared-cpu-1x`. To find what a server function spends its CPU on, time and profile it read-only against prod from `apps/web` (a throwaway script under `apps/web/scripts/` so `@/lib` resolves; delete it after):
   ```bash
   cd apps/web && cat > scripts/_probe.mts <<'TS'
   import { loadSuggestionForSet } from "@/lib/staging-area"
   for (let i = 0; i < 3; i++) { const t = performance.now(); const c = process.cpuUsage(); await loadSuggestionForSet("<org>", "<set>"); const u = process.cpuUsage(c); console.log(Math.round(performance.now() - t), "ms wall", Math.round((u.user + u.system) / 1000), "ms cpu") }
   process.exit(0)
   TS
   NODE_OPTIONS="--cpu-prof --cpu-prof-dir=<scratchpad>/prof" npx tsx --env-file=.env.local scripts/_probe.mts; rm scripts/_probe.mts
   node ../../.claude/skills/diagnose/cpuprofile-top.mjs "$(ls -S <scratchpad>/prof/*.cpuprofile | head -1)"
   ```
   Seen again 2026-12-17, no Fly metrics (the flyctl login had expired), timed from `manual_actions` alone: verdicts at about 30 a minute went fine, then closing the lightbox sent six `page.duplicate.swap` in pairs at :19, :25 and :38. The gaps between the pairs are the render time: each swap's `revalidatePath` re-rendered the whole set page while the actions queue one at a time. So a growing gap between rows of one burst of actions is itself the sign of a heavy render.
   `fly machines list` or `fly-metrics.sh` saying `unauthorized` / `401` right after a fresh `fly auth login` means the login is a Fly account that is not in the app's org: the owner has more than one; ask them to log in again with the account that deploys (`fly releases` shows its email in the USER column). Until then, time the event from `manual_actions` alone.
   The first run includes module load; read runs 2 and 3. Get the org and set from `manual_actions` (`note_set_id`, `org_id`) for the click times.

Seen 2026-12-04 (v247), cause not found at the time (most likely the CPU throttling in step 4): the deploy itself took 20 s (`Pulling container image` 11:22:25, `[server] ready` 11:22:45), but the splash stayed for minutes. The fresh web machine then logged nothing for about 3 minutes, the proxy started the second web machine (`Starting machine`, 11:24:29), the first one's health check failed 11:26:01 to 11:28:01, and one page query died with `Connection terminated unexpectedly` (11:27:34). So a long splash after a deploy is not the deploy: read the web machine's `health[...]` lines and the gap in its `app[...]` lines after `[server] ready`.

## Worker OOM crash loop (pages retried over and over)

Signs: a big upload crawls (1 page/min), the same pages show many `orient` rows in `stage_timings`, and `fly logs -a notegruva --no-tail` shows `Out of memory: Killed process ... (MainThread) anon-rss:~7.8GB` (or `Command failed with exit code 137: tsx server.ts`, 137 = killed) on worker machines about 2 min after each boot. One page (the lowest `sort_order` still pending) looks like a poison page because the stale-claim sweep hands it out first every time, but it is a bystander. Found 2026-10-29 on set `DN7oXBy3oLH_cdpVGHtsq` (289 pages).

Cause seen then: several drains running in one worker process. `OCR_CONCURRENCY=1` and the proxy's `hard_limit=1` are meant to give one page per machine, but `fanOutClaims` fires claim requests with plain `fetch` (undici's default 300 s headers timeout) and the claim route drains before it answers. After 5 min the caller gives up, the proxy frees the slot, and the next kick starts a second `drainQueue` in the same process. Each page then peaked at about 6 GB RSS in a long-running worker (mostly OCR crop copies, fixed 2026-11-09, see *Per-page memory peak*), so two at once killed an 8 GB worker. Fixed in PR #121, merged 2026-10-29 (`lib/drain-runner.ts`: the claim route allows one drain per process and answers extra claims `queued`). Verified in prod the same day: the set went from 1-4 to ~10 pages/min, and every overlap and OOM after the deploy was on the one worker the half-failed deploy left on the old image; if overlap shows up again after that deploy, look for another path that calls `drainQueue`. Slow but no OOM (about 5 pages/min): count the workers that write `worker.page` rows. `fly logs -a notegruva --no-tail --machine <id>` showing `machine can't start at the moment` means Fly has no capacity in arn, so the fleet runs short; nothing in the app can fix that. Check each worker's image in `fly machine list` (IMAGE column) against the latest deployment. Check for overlap per machine:

```sql
with w as (select detail->'machine'->>'id' m, recorded_at - make_interval(secs => duration_ms/1000.0) s, recorded_at e
           from stage_timings where stage = 'worker.page' and recorded_at > now() - interval '3 hours')
select a.m, count(*) n_overlap, min(b.s)::time first_overlap
from w a join w b on a.m = b.m and a.s < b.s and b.s < a.e group by 1;
```

Any row means more than one page ran at once on that machine.

Quick status from logs alone (no DB): `fly logs -a notegruva --no-tail` keeps only the last ~3-4 minutes, so save it once and count kills per machine: `fly logs -a notegruva --no-tail | sed 's/\x1b\[[0-9;]*m//g' > fly.log; grep "Out of memory: Killed process [0-9]" fly.log`. A worker logs nothing between `[server] ready` and its kill (no page or note-set id), so the logs show *that* it loops, never *which* page; for that you need the `stage_timings` queries above. Read the queue with `prod-sql.sh` (auto mode refuses plain `psql` against prod). Seen 2026-11-09 on v139 (set `gnb9GJjtO3xuiSUSiRXcE`, 242 pages from 14 printer PDFs of 6-37 pages, ~1.2 MB JPEG per page): each worker finished 5-14 pages, then died on the next; every page that killed a worker later finished on another one, `OCR_CONCURRENCY` was really 1 and there was no overlap. Cause: memory that grows **per page of a cached source PDF**. `lib/source-cache.ts` keeps up to 2 parsed PDFs per worker, and unpdf's `extractImages` (used by `extractPageImage` in `lib/pdf-split.ts`) calls `pdf.getPage(n)` and never `page.cleanup()`, so pdfjs keeps every page's decoded image (26 MB for an A4 colour scan at 300 DPI) until the PDF is evicted or destroyed. On top of the per-page peak (then ~6 GB, see *Per-page memory peak*) that tipped an 8 GB worker over. 1-bit black and white scans decode small, which is likely why it showed up with these JPEG scans. Measure it with `cd apps/web && node --expose-gc --import tsx ../../.claude/skills/diagnose/source-pdf-memory.mts [--pages N] [--size WxH] [--cleanup] [file.pdf]`: it opens one PDF like the cache does, runs the real `extractPageImage` per page and prints RSS / `arrayBuffers` after a GC. Without `--cleanup` `arrayBuffers` grew 26 MB per page (12 pages: +337 MB); with `--cleanup` it stayed at 24 MB. (RSS on macOS still crept ~17 MB/page with cleanup: freed memory the allocator keeps, not live objects.) Fixed the same day: `extractPageImage` now calls `page.cleanup()` itself (tests in `lib/pdf-split.test.ts`); with it the script showed RSS flat at ~900 MB over 12 pages (1271 MB before). If workers OOM on big uploads again, run the script on the real source PDF first.

After that fix (v140) one page still killed every worker that took it, alone and right after boot: `TyKO_n8PdgBQu5z7K8uDv` (page 13 of a 14-page, 17 MB printer PDF in set `gnb9GJjtO3xuiSUSiRXcE`). Its trace (`select recorded_at, stage from stage_timings where file_id = '<id>' order by recorded_at`) runs orient, clean, music-regions, `symbol.template`, `ocr.paddle-base` and then stops, each stop a few seconds before an `Out of memory` line in `fly logs`. That is the per-page peak in extract, not a buildup (fixed in PR #156, see *Per-page memory peak*). Find such a page: files with 3+ `orient.staff-count` rows whose last stage time matches a kill time. Since PR #154 the claim fails such a page after `MAX_PAGE_CRASHES` (4) worker deaths, and every take-over is a Sentry warning (`page taken over from a worker that died or stalled`, with `fileId` and `crashes`), so start from Sentry instead of `fly logs`. `files.stale_claims` holds the count per page.

**Still OOM after that fix (2026-11-09, v140, same batch `kecTMHZdMUVooFrL4lX8g`):** three workers were OOM-killed in the 11 min after v140 went live (19:09, 19:11, 19:14 local); the page behind such kills is in the paragraph above. Better evidence than `fly logs`: each machine's event log keeps every exit since the last deploy (a deploy resets it), so read it soon after the run: `for m in $(fly machine list -a notegruva --json | jq -r '.[] | select(.config.metadata.fly_process_group=="worker") | .id'); do echo "== $m"; fly machine status $m -a notegruva | sed -n '/Event Logs/,$p' | grep exit; done` (`oom_killed=true` = memory). To see the fleet shrink, count workers per 5 min:

```sql
select date_trunc('minute', t.recorded_at) - (extract(minute from t.recorded_at)::int % 5) * interval '1 minute' bucket,
       count(distinct t.detail->'machine'->>'id') machines, count(*) pages
from stage_timings t join files f on f.id = t.file_id
where f.note_set_id = '<staging or note set id>' and t.stage = 'worker.page' group by 1 order by 1;
```

That batch ran 8 workers for 10 min, then 3-5 for 45 min. Two causes, both fixed on branch `hk/single-active-worker-f2d837`: (1) a worker restarted after an OOM got no claim and idled until stopped (`machine.life` rows of ~5-6 min with no pages); (2) Fly's auto-stop stopped busy workers about 6 min after boot, because the kick's claim request gives up after 5 min and Fly then saw no traffic (worker `d418` finished a page at 17:51:20 and got SIGTERM at 17:51:50, 6.5 min after boot). Since that branch, Fly auto-stop is disabled for workers and each worker drains queued pages from boot on and stops itself after 2 min with no work (`lib/worker-loop.ts`, docs/spec.md *Workers own their lifetime*). If the fleet shrinks again, check `machine.life`: `stopReason` says `idle` or `stalled` for a self-stop, and no row at all means a crash (look at the event logs above). Before that branch, `machine.life` said `drains: 0, pagesProcessed: 0` for every boot (the counters lived in a module copy `server.ts` never saw); ignore those two fields on older rows.

Check the effective config, not just `fly.toml`: the app has **Fly secrets** `OCR_CONCURRENCY` and `INGEST_CONCURRENCY` (same digest, so same value; found 2026-11-09), and on Fly a secret overrides an `[env]` var of the same name (https://fly.io/docs/reference/configuration/). So `OCR_CONCURRENCY = '1'` in `fly.toml` may not be what workers run; above 1, a worker runs that many pages at once (before the 2026-11-09 memory fix two pages killed a worker; see *Per-page memory peak* for what fits now). `fly secrets list` shows only names and digests, and `fly machine list --json` `.config.env` shows only the `fly.toml` value; read the real one with `.claude/skills/diagnose/prod-env.sh --group worker OCR_CONCURRENCY INGEST_CONCURRENCY`. A page whose worker dies goes back to the queue after `CLAIM_VISIBILITY_TIMEOUT` (90 s in prod, 300 s code default); since PR #154 the claim fails it after `MAX_PAGE_CRASHES` (4) such deaths and reports each one to Sentry. After the fix deploys, make sure every machine really runs it: a deploy can fail halfway with `no capacity available in arn` (seen 2026-10-29, release v111 marked failed, one worker left on the old image, extra `sync` machines created). Compare images with `fly machine list -a notegruva --json | jq -r '.[] | [.id, .config.metadata.fly_process_group, .state, .image_ref.tag] | @tsv'` against the newest tag in `fly releases -a notegruva`. Zero `worker.drain` rows for the period means no drain ever finished (it is written only at drain end). Per-attempt trace of one page: `select recorded_at, stage from stage_timings where file_id = '<id>' order by recorded_at` (each attempt starts with `orient.staff-count`). The app logs no memory figures, and Fly's Prometheus API (`api.fly.io/prometheus/personal/...`) worked on 2026-11-11 with `-H "Authorization: FlyV1 $(fly auth token | tail -1)"` (`Bearer` answers 401; an auto-mode session may still refuse to mint the token; `fly_instance_memory_mem_available` is per machine, not per page), so measure memory per page locally with `page-memory.mts`, see *Per-page memory peak*.

## Per-page memory peak (what one page costs a worker)

A worker page used to peak at 6-7 GB, which is why prod runs one page per 8 GB worker. Since 2026-11-09 it peaks at about 1.5 GB, and two pages at once peak at about the same. Memory is no longer what limits pages per worker; CPU is.

What drove it, in order of size (all inside PaddleOCR, which runs in the worker process through ONNX Runtime, not as a subprocess):

1. **A page copy per text box.** ppu-paddle-ocr decodes the page into a full-size `@napi-rs/canvas` `Canvas` and cuts each text box out with `drawImage(pageCanvas, ...)`. `@napi-rs/canvas` before 1.0.8 copied the whole source canvas on every `drawImage` from a canvas (upstream PR #1325, "snapshot canvas source in drawImage to avoid per-call pixel copy"; ppu-ocv asks for `^0.1.69`, so we ran 0.1.97), which left the small crop canvas holding its own copy of the whole page (55 MB for a 3100x4400 scan). V8 does not count that memory, and forcing a GC every 10 crops did not bring RSS down either (260 crops of a 3345x4752 canvas: +6.6 GB without, +8.4 GB peak with). One full-resolution extract pass with 43 boxes held 2.3 GB; orient's 1600 px passes (~15 MB per box) about 1.9 GB. Fixed by `installBoxPixelCrop` in `packages/ocr/src/paddle.ts`: it copies only the box's pixels (getImageData / putImageData), byte for byte the same crop. `paddle.pixel.test.ts` fails if a library upgrade drops the `recognitor.cropRegion` method it replaces; at runtime that case logs `[ocr] ppu-paddle-ocr has no recognitor.cropRegion`.
2. **ONNX Runtime's CPU arena** kept the detection activations after the first page (400-700 MB, for good). Disabled with `session: { enableCpuMemArena: false }`.
3. **The rest of the canvas copies.** The page decode (ppu-ocv's `loadImage` draws the decoded image onto a canvas) and detection's resize also draw from the full-page canvas, which `installBoxPixelCrop` does not reach. `pnpm-workspace.yaml` overrides `@napi-rs/canvas` to `~1.0.13` (also in `apps/web/package.json`), which removes the copy itself: another ~0.3-0.4 GB off the peak and off the RSS left after a page (table below). The lockfile also holds ppu-ocv 3.3.0, which asks for canvas `^1.0.0` itself (3.1.0 asked for `^0.1.69`), so the override is a ceiling and no longer forces a major version. `packages/ocr/src/paddle-memory.test.ts` fails if an old canvas comes back. 1.1.0 changes the default text renderer, which PDF page renders (`renderPage` in `lib/pdf-split.ts`) use, so check renders before moving past 1.0.x.
4. **glibc malloc arenas**: freed native memory spread over per-thread arenas is not handed back, so the floor between pages crept up (0.8 to 1.4 GB over six pages). `MALLOC_ARENA_MAX = '2'` in `fly.toml` `[env]` keeps it flat at about 0.95 GB.

The OCR output did not change: text, confidence and boxes were byte-identical on 14 real pages at full, 2400 and 1600 px width, with and without each fix, and the core tests pass. Speed is the same.

Exact peak RSS (Linux `VmHWM`, Docker box below, 4 CPUs, `OCR_CONCURRENCY=1`). One page in a fresh process, including the ~0.3 GB the loaded models take:

| Page, as the worker gets it | Before | After |
|---|---|---|
| A4 colour JPEG upload, 2480x3508 | 2.7 GB | 1.2 GB |
| A4 colour PDF scan (embedded JPEG), 2480x3508 RGB | 3.1 GB | 1.1 GB |
| A3 colour PDF scan, 3508x4961 RGB | 3.6 GB | 1.0 GB |
| 1-bit A4 PDF scan, 300 or 600 DPI (rendered 3307x4677 RGBA) | 3.9 GB | 1.2-1.3 GB |
| 1-bit A3 PDF scan, 300 DPI (rendered 4677x6614 RGBA) | 4.8 GB | 1.1 GB |
| 6 real scans in a row, one process (a worker drain) | 7.0 GB | 1.5 GB |
| 12 real scans, 2 at a time (`OCR_CONCURRENCY=2`) | not run | 1.5 GB |
| The page that OOM-killed 8 GB workers in prod (`TyKO_n8PdgBQu5z7K8uDv`, 3345x4752 RGB, 133 text lines) | 7.0 GB (extract alone 5.7 GB) | 1.1 GB |

The copy cost grows with the number of text boxes (about 64 MB each at 3345x4752), so pages dense with text were the ones that killed workers, not big pages: `TyKO_n8PdgBQu5z7K8uDv` was measured from its public `raw/` blob (the cleaned page, extract's input) and gave the same OCR output before and after. The real worker process (Next server) adds a few hundred MB, which put it at the 8 GB limit.

Per step, after: orient +0.5 to 0.8 GB (the paddle detection pass at 1920 px, plus its first-page warm-up), clean, staff count, final barline and rehearsal marks almost nothing, extract +0.5 to 0.6 GB (detection on the full page, the page held as an image and a canvas). Orient's tesseract pair (child processes, only on legible pages where paddle is unsure) adds up to 0.18 GB outside the node process. Before orient, `extractPageImage` adds 0.06 to 0.32 GB for a PDF page, freed after. A 1-bit PDF page is always rendered at 400 DPI: pdfjs hands over a packed 1-bit raster, which unpdf's `extractImages` skips (it keeps only 1, 3 or 4 bytes per pixel), so `extractPageImage` falls back to `renderPage`, whatever the scan's own DPI.

What that allows (not changed here, `OCR_CONCURRENCY` and machine sizes stay as they are): two pages per 8 GB worker fit with room to spare (~1.5 GB, plus up to ~0.4 GB of tesseract). In the Docker box (4 CPUs, arm64) 12 pages took 150 s one at a time and 121 s two at a time, so about 1.24x more pages per worker; the `OCR_CONCURRENCY=2` thrash in `fly.toml` predates tesseract's `OMP_THREAD_LIMIT=1`, so test it on one worker before changing it fleet-wide. One page would also fit a 4 GB machine (`performance-2x`), with half the CPU. The probe does not load the Next server, so add a few hundred MB for the real worker process.

On top of the box crop, the canvas pin (same box, same flags as above plus `MALLOC_ARENA_MAX=2`, one page per fresh process; the "neither" column is an older probe run without the arena flags):

| Page (400 DPI printer scan, A3 frame 4676x6613, cleaned to about 3345x4752) | Neither fix (canvas 0.1.97) | Box crop, canvas 0.1.97 | Box crop + canvas 1.0.13 |
|---|---|---|---|
| `TyKO_n8PdgBQu5z7K8uDv` (260 detected boxes), peak / left after | 8.4 GB (extract 8.4, orient 3.9) | 1.49 GB / 0.99 GB | 1.11 GB / 0.71 GB |
| page 24 of source `miigpbAC7KVhsAVg2h9RV` (150 boxes), peak / left after | 6.5 GB | 1.40 GB / 0.90 GB | 1.16 GB / 0.74 GB |

Page size is not the risk any more. The `TyKO` scan upscaled to 70 MP and 124 MP (4x the pixels) peaked at 2.4 and 2.6 GB, against 1.8 GB at its real 31 MP (macOS, sampled peaks, 2026-11-09; Linux runs lower, 1.11 GB for the real page). Only extract grows with the page (+0.1, +0.3, +0.7 GB); orient works at a fixed analysis size. So a pixel cap on uploads is not needed for memory.

Upgrading ppu-paddle-ocr is not a memory fix (checked 2026-11-10: the two cleaned test pages, macOS, one `recognize` per fresh process; today's setup ends at 1.5 GB and 261 / 150 boxes):

| Setup | RSS after, dense page | Speed | Text |
|---|---|---|---|
| 6.6.1, every option pinned to today's behaviour | 1.6 GB | same | real words the same apart from collapsed double spaces (one phrase worse); 8 to 17% more boxes, on symbols |
| 6.6.1, its own recognition defaults, our models | 2.4 GB | same to 26% faster | worse: "TROMBONE" lost, "BARITONE Bass Clef" read as "BARITNE Bas Cef", credit lines lost |
| 6.6.1, `V6_SMALL_MODEL`, all defaults | 3.5 GB | 10 to 20% slower | about equal, plus CJK characters on music symbols |

"Pinned" means `model: V5_LATIN_MOBILE_MODEL` (without `model.detection` 6.x swaps the detector to PP-OCRv6 tiny), `processing.engine: "canvas-native"`, and `recognition: { strategy: "per-box", minimumConfidence: 0, maxCropSourceSideLength: <above the page size>, recBatchSize: 1 }`. The default `maxCropSourceSideLength: 2000` shrinks a full-page scan before text is read, and `minimumConfidence: 0.5` drops lines. 6.x also needs `onnxruntime-node` as a direct dependency, and `cropRegion` moved to `core/recognition/strategies.js`, so `installBoxPixelCrop` returns false there. So 6.x is a model and pipeline change that needs an OCR eval set first (only `scripts/eval-rehearsal-marks.mts` has ground truth today).

The small clean step was ppu-ocv alone, done 2026-11-10 (`pnpm -r update ppu-ocv --depth 99`): ppu-paddle-ocr 5.1.1 asks for `^3.1.0`, the lockfile held 3.1.0 (canvas `^0.1.69`), and 3.2.0 and later ask for canvas `^1.0.0`. With ppu-ocv 3.3.0 the OCR output of both pages was identical (texts, boxes and confidences), at the same speed and memory: on Linux the pages of the table above peaked at 1.13 and 1.18 GB, and both in one process peaked at 1.16 GB and ended at 0.80 GB.

The Docker build downloads the Paddle models from GitHub LFS (`media.githubusercontent.com`, the URLs in `paddle.ts` and the library's own base URL). Upstream moved its defaults to `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main` in 6.4.2 because that LFS budget can run out; the same paths answer there. Look there first if the build's warm step fails on a download.

To render a page exactly as the worker gets it (orient's input, not the cleaned `raw/` blob): `cd apps/web && npx tsx --env-file=.env.local ../../.claude/skills/diagnose/fetch-source-page.mts <files.source_id> <files.source_page_number> <outDir>` writes `source.pdf` and `page-N.png`; `pdfimages -list source.pdf` shows each page's pixel size and DPI. To check the canvas alone: make a canvas the size of the page and `drawImage(canvas, sx, sy, 300, 50, 0, 0, 300, 50)` 260 times into small canvases (0.1.97: +6.6 GB and 2 s, 1.0.8 and later: +30 MB and 14 ms).

Measure with `page-memory.mts`: it runs the worker steps on page images and prints, per step, the peak RSS, the RSS left after it, and child-process (tesseract) RSS. Several pages run one after another in one process, like a drain; `--parallel N` runs N pages at a time; `--cleaned` / `--save-cleaned` measure one step in a fresh process. Build the packages first (`pnpm -r --filter "./packages/**" build`: the script loads `@notegruva/ocr` from `dist`). About 18 MB of "children" is tsx's esbuild helper, not tesseract. macOS gives only a sampled peak and its allocator differs, so take numbers to compare on Linux, in the box `memory-linux.Dockerfile` builds (its header has the `docker build` / `docker run` lines; pass the worker's `fly.toml` `[env]` values with `-e`). Use different pages in one run: ppu-paddle-ocr caches results by image bytes, so a repeated page skips OCR. To get a 1-bit test page, Pillow and `img2pdf` (both in Ubuntu) make a real CCITT G4 PDF from any scan; sharp cannot write one.

## A cost alert fired (workers running too long or too often)

Three checks, see docs/spec.md *Operational alerting* → *Cost alerts*: Sentry `worker machine has been running for hours` / `worker reached its maximum uptime` (one machine, area `ingest`), Sentry `worker machines were idle most of the time they ran in the last 24 hours` or `worker machines ran far more than usual in the last 24 hours` (area `cost`; idle = `machine.life` minus `worker.page` above 4 h and above half, total = `machine.life` above 48 h; the event carries `hours`, `busyHours`, `idleHours`, `lives`, `pages`), and a failed `Fly Cost Watch` GitHub run (a worker or sync machine started > 5 h, or > 20 machines). First stop what is running: `fly machine list -a notegruva` and `fly machine stop <id> -a notegruva` (a stopped worker restarts on the next upload). Then find why: worker lifetimes per day with `select date_trunc('day', recorded_at)::date, count(*), round(sum(duration_ms)/3600000.0, 1) from stage_timings where stage = 'machine.life' and detail->'machine'->>'group' = 'worker' group by 1 order by 1 desc limit 7`, and `detail->>'stopReason'` on those rows (`idle` is normal; many short `idle` lives with no pages = something keeps starting workers, look at what sends claims: uploads, the recovery sweep in `lib/ingest-recovery.ts`). A machine with no `machine.life` rows that is still up never got to its own checks: read its `fly logs --machine <id>`.

**The daily worker-hours alert: real load or waste?** The alert's own numbers answer it (`lib/cost-alerts.ts`), and this read gives the same without Sentry. Compare the hours workers were alive with the hours they spent on pages, over the alert's own 24 hour window:

```sql
select
  (select round(sum(duration_ms)/3600000.0, 1) from stage_timings where stage = 'machine.life' and detail->'machine'->>'group' = 'worker' and recorded_at > now() - interval '24 hours') as alive_h,
  (select count(*) from stage_timings where stage = 'machine.life' and detail->'machine'->>'group' = 'worker' and recorded_at > now() - interval '24 hours') as lives,
  (select round(sum(duration_ms)/3600000.0, 1) from stage_timings where stage = 'worker.page' and recorded_at > now() - interval '24 hours') as page_h,
  (select count(*) from stage_timings where stage = 'worker.page' and recorded_at > now() - interval '24 hours') as pages
```

- `page_h` close to `alive_h` (about 75 % is normal: each lifetime ends with the 2 minute idle wait) and every `stopReason` is `idle` = a busy day, not a fault. Nothing to stop. Seen 2026-11-20: 13.2 h alive, 10.0 h on pages, 1,830 printer pages, 63 lifetimes, longest 30 min.
- `alive_h` far above `page_h`, or many lifetimes with few pages = waste. Follow the steps above.
- Rule of thumb: 12 h alive is about 1,700 pages in 24 hours (about 19 s a page), and the total limit of 48 h about 7,000. The window is rolling, so two printer sessions on two days in a row add up. `ingest_batches` of the last 40 hours shows which uploads did it.
- The check counts the OMR machine too (group `omr`, pages in `omr.page`); the query above and `worker-hours-replay.sql` look at `worker` only, so add `omr` to the group filters when OMR ran. Per machine in one read: `select detail->'machine'->>'group', detail->'machine'->>'id', stage, count(*), round(sum(duration_ms)/3600000.0,2) from stage_timings where stage in ('machine.life','worker.page','omr.page') and recorded_at > now() - interval '24 hours' and detail->'machine'->>'group' in ('worker','omr') group by 1,2,3`.
- **Window-edge false alarm (seen 2026-12-12).** A lifetime counts in full at its stop time, but pages count at their own time. A long OMR job runs in 4 hour lives (`stopReason` `max-life`, about 1,100 pages each), so a life that stopped just inside the window adds up to 4 h of alive time whose pages fell before it: 8.96 h alive, 4.47 h busy, alert; with each life clipped to the window, 5.51 h alive, 1.0 h idle. Check it by listing the lives with their start (`recorded_at - make_interval(secs => duration_ms/1000.0)`): a `max-life` life that started before the window start is this. Since 2026-12-12 `checkWorkerHours` clips each life to the window, so this no longer fires; the queries above and the replay still count whole lives.
- `machine.life` is written when a machine stops, so workers running right now are not in the sum yet. The alert repeats at most once an hour per web machine until the sum drops under the limit.
- Until 2026-11-20 the check looked at the total only (limit 12 h) and fired on a healthy printer day. To see when a changed rule would have fired, replay it per hour over 30 days of real rows: `.claude/skills/diagnose/prod-sql.sh "$(cat .claude/skills/diagnose/worker-hours-replay.sql)"` (one row per day: most alive and idle hours in any 24 hours, and how many hours each rule would have been in alert; change the numbers in its `filter` lines to try other limits). That replay picked 4 h and one half (quiet on every day since workers stop themselves, 2026-11-09). Use the same shape for any alert built on `stage_timings`: prove the limit on past days before shipping it.
- `prod-sql.sh` also takes `explain (analyze, costs off, timing off) select ...`, which is how to check what a new query in the sweep (it runs every minute) costs on real data. The check's query took 6 ms on 2026-11-20.

**Reading Sentry itself.** The Sentry MCP connector reaches only org `projectx-as`, which has no `notegruva-web` project (checked again 2026-12-12: an event ID from an alert gives "No issue found", and the project gives 404). So start from the alert text the user pasted and the database. If the connector ever reaches the right org: `get_sentry_resource` for an event or issue ID, `search_issues` for the open list. If it answers "connection was invalidated", the user must reconnect it in the connector settings; say so and go on with the database, which holds what the cost alerts measure. `sentry-cli` is installed but not signed in (checked 2026-11-20), so it is no fallback. An alert email gives the message, the `area` tag and the route, which is enough to find the code: grep the message under `apps/web/src` (skip `.next`).

## Pages stuck in `processing` that no worker takes

Symptom: the set sits in `file_processing`, every page is `processing`, and the
workers' `worker.drain` rows (one every ~3 s per started worker) all say
`claimed: 0`. Check `claimed_at`:

```sql
select status, claimed_at is null as no_claim, count(*), max(updated_at)
from files where note_set_id = '<id>' group by 1, 2;
select stage, count(*), max(recorded_at) from stage_timings
where note_set_id = '<id>' and stage in ('orient','extract','worker.page','dedupe','analyze')
group by 1;
```

`processing` with a **null** `claimed_at` was left by `POST /api/ingest/reextract`
("Kjør OCR + analyse på nytt") before 2026-11-03: it processed pages inline in the
web request, hid them from the queue with a null claim, and had no shutdown handling,
so a deploy mid-run stranded them for good. Compare the files' `updated_at` with the
deploy times:
`fly releases -a notegruva --json | python3 -c "import json,sys; [print(r['Version'], r['CreatedAt']) for r in json.load(sys.stdin)[:5]]"`.
Since then the run claimed and heartbeated its pages (and since 2026-11-13 the
pages are plain queue items, read by the workers), and the claim rule and the recovery sweep take a
null-claim `processing` row once its `updated_at` is 5 min old, so such a set should
recover by itself within minutes. If it does not, "Avbryt behandling" in the set's
menu stops everything and leaves it `failed`, and then "Kjør analyse på nytt" or
"Kjør OCR + analyse på nytt" works again. Seen 2026-11-03 (set
`4AiMZ2mamfd97EJ2UltwG`, deploy v127 started 12 s before the click).

What such a run leaves behind: the per-page `clean` and `orient` rows in `stage_runs`
can stay `processing` (with a result) long after the pages are `done`. That set still
had 38 of them on 2026-11-09, all from 2026-11-03 08:35 UTC. They do no harm. To tell
if a page is stuck, read `files.status`, not `stage_runs.status`.

## Is a bulk ingestion keeping up? (system load)

For "a lot of scanning is happening, how is the system doing": the workers are the only
real load (one page at a time each, `OCR_CONCURRENCY=1`, about 20 to 30 s a page,
`MAX_FLEET=8`). Four reads:

1. `fly machine list -a notegruva`: how many `worker` machines are `started`.
2. Open batches: `select id, channel, status, created_at, quiet_at, closed_at, grouped_at, notified_at from ingest_batches where created_at > now() - interval '1 day' order by created_at`.
3. Pages of the running batch by state: `select f.status, count(*), max(f.created_at) from files f join ingest_batches b on f.note_set_id = b.staging_note_set_id where b.id = '<batch>' group by 1` (a growing `max` means the printer is still sending).
4. Throughput per minute: `select date_trunc('minute', recorded_at) m, count(*) pages, count(distinct detail->'machine'->>'id') workers, round(avg(duration_ms)/1000.0,1) avg_s from stage_timings where stage='worker.page' and recorded_at > now() - interval '3 hours' group by 1 order by 1`. (`minute` is reserved, do not alias to it.)

Which machine held open connections, minute by minute (Fly's proxy view, the input to its autostart):
`.claude/skills/diagnose/fly-metrics.sh 'max by (instance) (max_over_time(fly_app_concurrency{app="notegruva"}[1m]))' 2026-11-16T17:25:00Z 2026-11-16T19:05:00Z`.
Fly keeps these for weeks, unlike `fly logs`.

Time left = pending / pages-per-minute. Known failure (seen 2026-11-11 and 2026-11-16,
still open after the claim-hold fix; the worker flycast service is raw TCP, so Fly counts
connections, not requests, and autostarts only when every machine is *above* soft_limit): a printer (SFTP) session that starts after the
fleet went idle runs on 1 worker at about 2.7 pages/min instead of about 23. Workers poll
for pages every 10 s, so `fly machine start <ids> -a notegruva` drains it (a prod change:
ask first). Since `lib/fleet-scale.ts` the kick starts workers through the Machines API when the `MACHINES_API_TOKEN` secret is set; `fly logs` shows `started worker machines` (info) or `could not list worker machines` (warn, then the claim burst runs).

## A batch that never becomes note sets

Batch ingestion (the home-page drop, SFTP, email: `lib/ingest-batch.ts`,
`lib/ingest-grouping.ts`) has no scheduler and no retry. Every transition is
fired once, by something that can go missing, so a batch can stall in one of
three states. `GET /api/dev/pipeline` will **not** list a stalled batch's sets:
they sit in `file_processing`, which that endpoint excludes. Read
`ingest_batches` instead (verified by code reading 2026-10-16; the queries
below ran against prod).

| Innstillinger shows | `ingest_batches.status` | what fires the next step | what loses it | recovery |
|---|---|---|---|---|
| "tar imot" past `quiet_at` | `open` | the SFTP gateway's in-memory timer, or the browser's `uploading: false` call | gateway restart, closed tab | load `/notesett` or `/innstillinger`: both run `closeQuietBatches(orgId)` |
| "sorteres" forever | `closed` | one poke at a worker (`kickReadyCheck` → `wakeForReadyCheck`, tried twice; idle workers do not look for staging sets) | lost poke, worker deploy | "Kjør på nytt → Analyse" on the **staging set** (`staging_note_set_id`): `rerunNoteSetPipeline` → `checkNoteSetReady` → `startPipelineIfReady` sees the closed batch and groups it instead of analyzing |
| "sortert", never "varslet", sets without title | `grouped` | 3 s in-process timers on the worker that grouped, one per outcome set | worker gone in that window | "Kjør på nytt → Analyse" on each outcome set; the email goes out when the last one finishes (`maybeNotifyBatch`) |

"sortert" with no note sets at all means every file failed intake: `finishClose`
deletes the empty staging set and stores `outcome: []`.

```sql
select id, channel, status, quiet_at, closed_at, grouped_at, notified_at, staging_note_set_id, created_at
from ingest_batches order by created_at desc limit 10;
```

Outcome sets of a grouped batch that was never notified, with their state
(`outcome` is `[{noteSetId, kind}]` jsonb). `upload` batches never notify by
design, so look at `sftp` and `email` only when hunting for a missing email:

```sql
select b.id as batch, b.channel, o->>'noteSetId' as note_set, o->>'kind' as kind, n.pipeline_status
from ingest_batches b
cross join jsonb_array_elements(coalesce(b.outcome, '[]'::jsonb)) o
left join note_sets n on n.id = o->>'noteSetId'
where b.status = 'grouped' and b.notified_at is null
order by b.created_at desc limit 20;
```

## Pipeline flow & common failure points

The pipeline chain threads an AbortSignal through every stage:

```
[file-level, per page, concurrent]
  orient → clean → extract
    ↓ (all files done)
[note-set-level, sequential, abortable]
  checkNoteSetReady / startNoteSetPipeline → openRun() → registerPipelineRun()
    → loadSetDraft() → dedupe(draft) → analyze(draft) → commitDraft() → unregisterPipelineRun()
```

Phase 2 changes no row of `files` or `note_sets` before `commitDraft` (`lib/commit-draft.ts`):
the rows hold the last result while a run goes on, and after one that failed. So "the
database shows the old voices" during a run is right, not a bug. `note_sets.analyzed_at` is
the time of the last finished result, null for a set that never got one. A run that ended
without a new `analyzed_at` was stopped or replaced (its stage rows are gone), or pages came
or went under it (`pages-changed` in the log), and then the set waits for a new run.

`checkNoteSetReady` uses a 3s settle timer and is fire-and-forget — suitable for
the upload path where more files may still be arriving. `startNoteSetPipeline`
skips the timer and is awaitable (the DB tests use it). Both run Phase 2 in the
calling process, so code on the web machine uses `kickReadyCheck` instead,
which in prod makes sure a worker runs and pokes it (`ready-check-wake.ts`).

### Re-run entry points

| Entry point | Re-runs | Preserves manual overrides | How |
|-------------|---------|----------------------------|-----|
| `POST /api/ingest/reextract` | orient → clean → extract (queued for workers, `rerun_mode = 'raw'`) → dedupe → analyze → store | yes | UI: "Kjør på nytt → OCR + Analyse" |
| `rerunAnalysis` server action | dedupe → analyze → store | yes | UI: "Kjør på nytt → Analyse" |
| `POST /api/dev/pipeline?id=…` | dedupe → analyze → store | no (drops duplicate flags) | dev API |

### Likely culprits by stage

| Stage | What it does | CPU-heavy operation | Common hang cause |
|-------|-------------|--------------------|--------------------|
| orient | Sobel / text gravity for rotation + skew | sharp image analysis | large image (>10MP) |
| clean | crop to content, bleed removal | sharp image transforms | large image (>10MP) |
| extract | OCR via PaddleOCR (primary + 1800/2400 secondary passes) | PaddleOCR subprocess ×3 | paddle process hanging, slow on big sets |
| dedupe | dHash + text similarity | pairwise compare | rarely hangs |
| analyze | classify pages, extract credits/instruments, voice-dedupe | parser + occasional re-extract for missing rawLines | slow when many files need re-extract |
| store | finalize metadata | inline no-op | n/a |

### Key files for each stage runner

- `apps/web/src/lib/pipeline-log.ts` — logging, abort registry, `checkAborted` yield helper
- `apps/web/src/lib/note-set-ready.ts` — transition from file-level to note-set-level, registers signal. Exports `checkNoteSetReady` (settle-timer, fire-and-forget) and `startNoteSetPipeline` (awaitable)
- `apps/web/src/lib/set-draft.ts`, `set-draft-merge.ts`, `commit-draft.ts`: the copy a run works on, what a person's change during the run does to it, and the one write at the end
- `apps/web/src/lib/run-dedupe.ts` — dHash + text similarity, chains into `runAnalyze`
- `apps/web/src/lib/run-analyze.ts`: parser pipeline, puts page categories and instrument assignments in the draft, voice-dedupe, stores the draft
- `apps/web/src/lib/reprocess.ts`: `rerunNoteSetPipeline` drops the last run's stage_runs and calls `kickReadyCheck`; the set keeps its result

### Core stage implementations

- `packages/core/src/pipeline/stages/dedupe-stage.ts` — pairwise dHash + Dice coefficient
- `packages/core/src/pipeline/stages/extract-stage.ts` — PaddleOCR (multi-resolution merge), clef template detection, dHash
- `packages/core/src/pipeline/stages/analyze-stage.ts` — classify pages, extract credits/instruments/title
- `packages/core/src/pipeline/stages/voice-dedupe-stage.ts` — within-voice scan-twin dedupe
- `packages/core/src/image/dhash.ts` — sharp pre-downscale to 256px then 9x8, bigint hash
- `packages/core/src/text/similarity.ts` — bigram Dice coefficient

## Diagnosing a failure

1. Hit the API — `failedStages[].error` has the error message.
2. Check if `pipelineStatus` on the note set is `"failed"` — each stage runner sets this on catch.
3. The stage_run's `error` column stores the message. The API endpoint returns it.
4. If error is `"Aborted"`, the pipeline was cancelled via the abort system.

## Querying stage timings (performance)

When the user asks **why ingest is slow** or **where the time goes**, query the
`stage_timings` table. It's an append-only historical record of how long each
stage took, written fire-and-forget by the telemetry `MetricsSink` (default the
DB sink in the web app). Separate from the valuable data, no foreign keys — join
loosely on `note_set_id` / `file_id`.

Connect the same way as any other table:
```bash
cd apps/web && source .env.local && psql "$DATABASE_URL" -c "<query>"
```

### Columns
- `stage` — dotted stage name (see reference below).
- `duration_ms` — wall-clock for that operation.
- `success` — `false` rows are operations that threw (the error is in `detail->>'error'`).
- `note_set_id`, `file_id`, `page_number` — loose attribution; any may be null on deep sub-passes.
- `detail` — JSONB with extra dimensions (`method`, `dpi`, `masked`, `label`, `error`).
- `recorded_at` — when the event landed.

### Stage names
| `stage` | Where | Notes |
|---------|-------|-------|
| `pdf-split` | per PDF page | `detail.method` = `embedded` (fast) or `render` (400-DPI fallback) |
| `pdf-render` | per page (source-page path) | fetch-cached source PDF proxy + rasterize one page; the per-page fan-out's render cost (the old `pdf-split` row isn't emitted on this path) |
| `orient` / `clean` / `split-detect` | per page/file | page-level geometry; `orient` is the total — see its sub-stages below |
| `orient.staff-count` / `orient.paddle` / `orient.tesseract` / `orient.sideways-ocr` | inside orient | breakdown of where orient time goes: staff-system counting, the paddle 0/180 pair, the tesseract 0/180 pair (bounded by `ORIENT_TESSERACT_TIMEOUT_MS`), and the illegible-page sideways probe. `paddle`/`tesseract` emit one row per orientation (two each); they run concurrently so wall-clock overlaps but each row is its own duration |
| `extract` | per file | whole OCR stage (sum of the `ocr.*` sub-passes + filtering) |
| `ocr.paddle-base` | inside extract | primary PaddleOCR pass; `detail.masked` = photo-masked |
| `ocr.secondary` | inside extract | 1800/2400px upscaled passes (combined) |
| `ocr.vision` | inside extract | vision model fallback on covers. No model is installed since 2026-12-15 (a page never goes to a vendor), so new rows are a few ms and found nothing; rows before 2026-11-13 are real vendor calls |
| `rehearsal.local` | inside clean | local rehearsal-mark detection (pixel candidates + Paddle on crops); `success=false` rows mean the page's letters came back unknown unless the VLM fallback rescued it |
| `rehearsal.vlm` | inside clean | VLM fallback for rehearsal marks, fired only when local found nothing/errored (`detail.trigger`). No model is installed since 2026-12-15, so new rows are a few ms and found nothing |
| `symbol.template` / `music-regions` / `dhash` / `photo-detect` | inside extract | analysis sub-passes |
| `preview` | per file | 600px preview render |
| `upload.cleaned` / `upload.preview` | per file | blob writes to S3/local |
| `dedupe` | per note set | `detail.label` = `executeDedupeStage` |
| `analyze` | per note set | `detail.label` ∈ `executeAnalyzeStage`, `applyKeyConsensus`, `runVoiceDedupe`, `augmentExpectedWithScans` |
| `external.sync` | per upload to the external archive | web Machine wall time; `detail.outcome`, `stepsMs`, `uploadedFiles`, `files`, `bytes` |
| `external.voices` | per portal read before a sync | `detail.noteSetIds` (all sets in the check); `note_set_id` only when one set |

Discover everything actually present (names evolve): `SELECT DISTINCT stage, detail->>'method', detail->>'label' FROM stage_timings;`

### Starter queries

Cost ranking across all runs (the first thing to run):
```sql
SELECT stage, count(*), round(avg(duration_ms)) avg_ms,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms)::int p50,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)::int p95,
       max(duration_ms) max_ms, round(sum(duration_ms)/1000.0) total_s
FROM stage_timings GROUP BY stage ORDER BY total_s DESC;
```

Where total wall-clock goes for one note set (use the latest if no id given):
```sql
SELECT stage, count(*), round(sum(duration_ms)/1000.0,1) total_s
FROM stage_timings
WHERE note_set_id = (SELECT id FROM note_sets ORDER BY created_at DESC LIMIT 1)
GROUP BY stage ORDER BY total_s DESC;
```

OCR sub-pass breakdown — which pass dominates extract:
```sql
SELECT stage, count(*), round(avg(duration_ms)) avg_ms, round(sum(duration_ms)/1000.0) total_s
FROM stage_timings WHERE stage LIKE 'ocr.%' GROUP BY stage ORDER BY total_s DESC;
```

PDF split: embedded-extract vs full render (and how often each path is hit):
```sql
SELECT detail->>'method' method, count(*), round(avg(duration_ms)) avg_ms
FROM stage_timings WHERE stage = 'pdf-split' GROUP BY 1;
```

Slowest individual operations, and any failures:
```sql
SELECT stage, duration_ms, file_id, detail FROM stage_timings ORDER BY duration_ms DESC LIMIT 20;
SELECT stage, detail->>'error' err, count(*) FROM stage_timings WHERE NOT success GROUP BY 1,2 ORDER BY 3 DESC;
```

### Caveats when interpreting
- **File stages run concurrently** (`INGEST_CONCURRENCY`, `OCR_CONCURRENCY`), so `sum(duration_ms)` over a note set is **total CPU time, not wall-clock** — it overstates elapsed time. For wall-clock, look at `max(recorded_at) - min(recorded_at)` or the SSE timeline, and treat per-stage sums as relative cost.
- `extract` ≈ its `ocr.*` children **plus line-filtering**, and the children run partly in parallel (one `Promise.all`), so child sums can exceed the parent.
- Writes are fire-and-forget: a row can be missing if the process died mid-flight, and `recorded_at` lags the actual event slightly. Don't treat counts as exact.
- A `pdf-split` row with `method=embedded` is still recorded even when extraction returned nothing and the page fell through to `render` — you'll see two rows for that page.

## Worker headroom (how much room pages leave, from prod)

Since 2026-11-09 every `worker.page` row has `detail.headroom` and every `machine.life` row a boot-wide `headroom` (`lib/metrics/headroom.ts`, fields in docs/spec.md, *Cost telemetry*). Read them with `prod-sql.sh`. The number that matters is `minAvailableMb`: the machine's lowest free memory while the page ran, child processes (tesseract) included. Near 0 means the next bigger page is an out-of-memory kill. `peakRssMb` is the node process alone.

Per day and concurrency, the spread of page peaks, the tightest moment and how busy the CPUs were:

```sql
select date_trunc('day', recorded_at)::date as day, detail->>'concurrency' as conc, count(*) as pages,
  percentile_disc(0.5) within group (order by (detail->'headroom'->>'peakRssMb')::int) as p50_peak_mb,
  percentile_disc(0.95) within group (order by (detail->'headroom'->>'peakRssMb')::int) as p95_peak_mb,
  max((detail->'headroom'->>'peakRssMb')::int) as max_peak_mb,
  min((detail->'headroom'->>'minAvailableMb')::int) as min_avail_mb,
  max((detail->'headroom'->>'memTotalMb')::int) as total_mb,
  percentile_disc(0.5) within group (order by (detail->'headroom'->>'cpuBusyPct')::int) as p50_cpu_pct
from stage_timings
where stage = 'worker.page' and detail ? 'headroom' and recorded_at > now() - interval '14 days'
group by 1, 2 order by 1 desc, 2
```

The tightest pages (feed one to `page-memory.mts` through its public `raw/` blob, see *Per-page memory peak*):

```sql
select recorded_at, file_id, note_set_id, duration_ms / 1000 as s, detail->'machine'->>'id' as machine, detail->'headroom' as headroom
from stage_timings where stage = 'worker.page' and detail ? 'headroom'
order by (detail->'headroom'->>'minAvailableMb')::int nulls last limit 10
```

Does the floor creep within a boot (memory a page leaves for the next)? First and last `rssEndMb` per machine boot, with the boot's worst moments from `machine.life`:

```sql
select detail->'machine'->>'id' as machine, count(*) as pages,
  (array_agg((detail->'headroom'->>'rssEndMb')::int order by recorded_at))[1] as first_floor_mb,
  (array_agg((detail->'headroom'->>'rssEndMb')::int order by recorded_at desc))[1] as last_floor_mb
from stage_timings where stage = 'worker.page' and detail ? 'headroom' and recorded_at > now() - interval '1 day'
group by 1 order by 2 desc limit 20
```

(A machine id is reused across boots, so a long window mixes boots; keep it short or split at the `machine.life` rows: `select recorded_at, detail->'machine'->>'id', detail->>'pagesProcessed', detail->'headroom' from stage_timings where stage = 'machine.life' and detail ? 'headroom' order by recorded_at desc limit 20`.)

Reading it: two pages per worker fit when, at `conc = 1`, `total_mb - min_avail_mb` (the most one page took, floor included) stays well under half of `total_mb`; confirm on one worker with `OCR_CONCURRENCY=2` and watch `min_avail_mb` on its `conc = 2` rows. CPU room: `cpuBusyPct` near 100 at `conc = 1` leaves nothing for a second page; well below means pages wait on single-threaded steps and a second page can use the rest. Limits: a page that kills its worker writes no row (count those with `files.stale_claims` or the Sentry take-over warning); `minAvailableMb` is sampled every 500 ms, so a short spike can hide; with two pages at once both rows share the same window, from the last idle moment.

## Adding more instrumentation

Time any async operation with `timed({ stage, noteSetId?, fileId?, pageNumber?, detail? }, fn)` from `@notegruva/telemetry` — it records duration + success/failure to the active `MetricsSink` (fire-and-forget) and re-throws on error. This is the mechanism behind every row in `stage_timings`. Core stages reach the sink through the ambient `getMetricsSink()` registry; the web app installs `DbMetricsSink` in `instrumentation.ts`. New stage names show up in the table automatically — no schema change.

For note-set stages, `pipelineTimed(stage, noteSetId, label, fn)` from `pipeline-log.ts` both logs `[pipeline]` start/done/FAILED **and** records to the sink (with `detail.label`). For sync or one-shot logs, use `pipelineLog(stage, noteSetId, message, extra?)`.

Add `await checkAborted(signal)` between heavy operations to keep the server responsive and respect abort requests.

## "I approved the page but the voice row does not count it"

Page approval (`files.page_approved_at`) counts only on the version a page uses (`duplicate_of_id is null`). List approvals that sit on older versions:

```bash
.claude/skills/diagnose/prod-sql.sh --csv "select id, duplicate_of_id, to_char(page_approved_at,'DDHH24MI') approved, to_char(updated_at,'DDHH24MI') updated from files where note_set_id='<id>' and page_approved_at is not null and duplicate_of_id is not null"
```

Rows whose `updated` is later than `approved`, the same minute across the whole set, mean a re-run worked the versions out again and picked another scan (set `4AiMZ2mamfd97EJ2UltwG`, Trombone page 1 and four other pages, 2026-11-10). Since PR 165 an approved version wins in both dedupe steps, so this should only show on sets re-run before that deploy: re-run the set, or press Enter on the version again.
