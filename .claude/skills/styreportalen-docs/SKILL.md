---
name: styreportalen-docs
description: Knowledge about Styreportalen (the Tutti member portal, sometimes heard as "Steed Portal"), the external archive Notegruva syncs note sets to. Load before changing apps/web/src/lib/external/styreportalen/ or researching how the portal works.
---
# Styreportalen

The design spec is `docs/specs/third-party-ingest-styreportalen.md` (create, upload, voice
matching, re-ingest). This skill holds what the spec does not: portal facts found live.

| doc | covers |
|-----|--------|
| access.md | how to look at the live portal (Chrome with the user's session), backend shape (Firestore, no REST API), where the Firebase login lives (IndexedDB, missed by plain `storageState()`), what is safe to click |
| voices.md | the band's voice list (`/notearchive/voices`): where it lives, the create form, hidden voices, how it feeds the upload page's Stemmer panel |
| login.md | the one login (headless email + password form), why mobile/Tutti are not supported (the noVNC bridge was removed 2026-10-28), testing a login without the app |
| sync-queue.md | the server-side sync queue in prod: SQL to see what is queued/running/stale, the `sync` machine (how it wakes and stops, what its log lines mean), why a sync on `web` made users see the "Vi oppdaterer" splash |
| debugging.md | a sync or voice check failed: find the step and locator (Sentry, `sync-debug.mts` bundle, trace), fix, prove; trace viewer gotchas; what the question before a re-sync says about a set and why (`resync-preview.mts`) |
| entry.md | the entry page (`/notearchive/noteset/<id>`): file list grid, file ids, "Rediger notefil", how a deleted id looks |

The Notearkiv list (`/notearchive`, every entry, read before a first upload to find the song
in the archive) is described in the spec, section "Adding to an existing entry".

## The stored session and the saved login

`external_sessions` is keyed by the WorkOS org id (`BrowserSink({ orgId })` takes it; the
hardcoded `"sbsk"` was removed 2026-10-28, so an old `sbsk` row is dead and the director logs
in once more). With "Husk passordet" the email + password are in WorkOS Vault
(`lib/external/saved-login.ts`) and `BrowserSink.signInAgain` uses them when the probe says
logged out. A rejected saved login is deleted at once. See `docs/spec.md` → *Saved login*.

## Gotcha: a failed sync is usually a partial one

Each voice is its own upload, assign and commit cycle, and `external_parts` is saved after
each, so a sync that fails on voice 22 has already put 21 files in the entry (seen live
2026-10-28, "A Christmas Suite": 21 files in the portal, set page said "Opplasting feilet").
Uploading again sends only the rest. Since then the stored error carries `stoppedAt`
(voice, index, total, sent) and the page says how far it got; errors stored before that
have no `stoppedAt`.

The upload page sometimes ignores the file pick: no spinner and no row within 15 s
(`UploadFailedError` from `pages/upload.ts`), probably the upload handler not bound yet.
`portal-sink.ts` reloads the page and retries that voice once. If it still fails often,
look at the wait for the "Velg filer" button in `uploadOne` first, and read the stored
bundle for one failure (debugging.md, `sync-debug.mts`) to see the page at that moment.

## The score: a second file under `Dirigent / Partitur`

Since 2026-11-17 a set's score pages go up as one PDF `Partitur`, tagged `Dirigent / Partitur`
(`SCORE_KEY` in `notefil-plan.ts`), beside the cover, which is tagged the same way. **Not yet
proven on the live portal**: two files with the voice `Partitur` in one entry. The portal renames
a file after the voice it was given, so both may end up named "… Partitur.pdf";
`verifyVoiceUploaded` is then satisfied by the cover's row, and the score's id comes from
`waitForNewNotefils` (the `Partitur` row whose id no earlier part recorded). Prove it once with
the throwaway entry (a write, ask the user first): `portal.mts create-entry 'Notegruva test (slett
meg)' upload @last Partitur 'Forside' upload @last Partitur 'Partitur' files @last Partitur
delete-entry @last 'Notegruva test (slett meg)'`, and check that `files` lists two ids.

## The entry's `Komplett` flag

The portal checks `Komplett` by default. Since 2026-10-28 every sync ends with
`EntryPage.setComplete` (rule in `complete-flag.ts`, spec section "`Komplett`"): "Ja" when the
set's voice check passed and every part arrived (never for a set with only a score), "Nei" only on entries Notegruva made
(`note_sets.external_entry_created`). Before that, "Komplett: Ja" in the Notearkiv list could
just be the portal default ("A Christmas Suite", 2 voices missing). The entry page's details
card has an edit mode (blue pencil, green check to save) with the same fields as the create
form, `completeComment` ("Komplett kommentar") included. Check or set one entry with
`portal.mts complete <id>` / `set-complete <id> ja|nei` (save proven live 2026-10-28: "A
Christmas Suite" Ja → Nei, read back after a reload).

## Proposed voice names offline: `names.mts`

No portal, no sign-in. Runs the real `proposeMissingVoices` / `matchVoice` against an empty
band, the default voice list (`standard` = `default-voices.tsv`, the 77 voices a band starts
with, copied 2026-10-27) or a saved list (`name<TAB>gruppe` per line). Use it after touching
`voice-plan.ts` / `voice-match.ts`, or to answer "what would the banner offer?" or "is anything
going to the wrong voice?". From `apps/web`:

```sh
T=../../.claude/skills/styreportalen-docs/names.mts
npx tsx $T                      # every instrument's new-voice name, empty band
npx tsx $T standard sweep       # every instrument x key x voice: which voice it lands in, misses, unused voices
npx tsx $T standard '[{"name":"flute","key":"C","voice":0,"group":"floyte"}]'   # what the banner offers for these parts
npx tsx $T band.txt sweep       # same, for a real band (`portal.mts list` output)
```

A director's voice list pasted from the portal (columns `Stemme  Instrumentgruppe  Meta 1  Meta 2
Skjult`) works as `band.txt` as is; only its header row reads as one extra voice. Use it first
when a director says "these should reuse our voices": in Nov 2026 every part matched, and the
real problem was the confirm step's "Nye" list (new *files* in the entry, not new voices)
showing our labels. That list now shows the band's names (`nameChanges` in `voice-plan.ts`).

## Gotcha: one dot in an upload's filename

The upload page (`NotefileUploadPage` chunk) disables a staged file's row checkbox and shows
a rename warning when `name.split(".").length !== 2`. A name like `Baritone B.C..pdf` can
never be tagged, so Playwright times out on a disabled checkbox. `buildNotefilFilename`
drops dots for this (found 2026-12-14 by reading the portal's JS bundle).

## Read the portal's code: `bundle.sh`

The front-end JS is public, so its rules (when a button is disabled, what a name must look
like) can be read with no login and no Chrome. Use it when a page object times out on a
disabled or missing element:

```sh
.claude/skills/styreportalen-docs/bundle.sh chunks upload          # chunk names (one per page)
.claude/skills/styreportalen-docs/bundle.sh grep NotefileUpload 'disabled' 200
```

## Drive the live portal: `portal.mts`

Runs the app's real page objects in a headed Chromium. The user signs in by hand (the
stored session in the DB is usually expired); the session stays in memory. From `apps/web`,
after `pnpm env:pull --dev`:

```sh
npx tsx --env-file=.env.local ../../.claude/skills/styreportalen-docs/portal.mts list
npx tsx --env-file=.env.local ../../.claude/skills/styreportalen-docs/portal.mts \
  propose '[{"name":"clarinet","key":"Bb","voice":5,"group":"klarinett"}]'
... portal.mts list exists 'clarinet 2'   # read-only: also proves the paging guard stays quiet
# WRITE commands touch the band's shared data: ask the user first, clean up after.
... portal.mts create 'Notegruva test (slett meg)' Annet list delete 'Notegruva test (slett meg)' list
# entry page (read-only): does an entry exist, which file ids carry a voice, every voice it has, Komplett
... portal.mts entry <externalId> files <externalId> 'Alto sax 1' entry-voices <externalId> complete <externalId>
# WRITE: set Komplett and read it back (ask first)
... portal.mts set-complete <externalId> nei
# Notearkiv list (read-only): every entry, and what a first upload of a title would be offered
... portal.mts archive match 'Bruremarsj fra Lødingen' ''
# WRITE: a throwaway entry to prove upload + replace (a re-sync's changed voice) + delete
... portal.mts create-entry 'Notegruva test (slett meg)' upload @last Partitur 'Versjon 1' \
  replace @last Partitur 'Versjon 2' delete-entry @last 'Notegruva test (slett meg)'
```

`@last` is the entry the last `create-entry` made. No `.env.local` in a fresh worktree? Drop
`--env-file=.env.local`: no command reads the DB, and tsx fails on a missing env file. Every command is listed at the top of
`portal.mts`. The `.env.local` is only needed for commands that touch the DB (none today).

`capture-check.mts` (same folder, run the same way, no sign-in) proves the debug bundle a
failed sync stores: complete, URL intact, no session secret in it. See debugging.md.

Commands chain in one session (one sign-in). Add a command here when a new page object
needs a live check, instead of writing a one-off script.

**Driving the app's upload flow locally: `STYREPORTALEN_FAKE=1`.** `portal.mts` drives the
portal's page objects; to check what the app does around an upload ("Last opp" on a set page
→ `/notesett` with the header queue (`ActivityPill`) open and the set's row marked, the
progress, "Publisert", the result line), run `pnpm dev` with `STYREPORTALEN_FAKE=1`
(`apps/web/src/lib/external/fake-portal.ts`, ignored when `NODE_ENV=production`). Then:

- The login form takes any email and password and stores an empty session (nothing goes
  to WorkOS Vault). With no session stored, "Last opp" shows the form first, as for real.
- The check before a sync (`checkBeforeSync`) reads no voice list (so it offers no
  voice to create) and an empty Notearkiv (a first upload makes a new entry).
- The queue runs `FakePortalSink.ingest`: the same steps as `runIngestFlow` with a pause
  each (`STYREPORTALEN_FAKE_DELAY_MS`, default 700), the same plan (`planUpload`, so
  `not-approved` and `pages-left-out` come out as in a real run), each part recorded on
  the set (a re-sync sends only the difference), and an entry URL on
  `fake-styreportalen.invalid`.

Run it on `pnpm dev:db` (the dev-env skill), not production: a fake sync writes
`external_id` and the parts onto the set. `apps/web/scripts/seed-fake-upload-set.mts`
seeds an approved set with blank pages and three voices (one trimmed, one held back);
the dev-env skill has the commands. Checked 2026-12-03: queue, progress, "Publisert" and
"✓ De godkjente sidene ble lastet opp." all worked. Not covered: portal failures (the
fake never fails) and voice creation.
