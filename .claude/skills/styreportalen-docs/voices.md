# Voices (Stemmer)

Checked live 2026-10-20 on Store Bergan Skolekorps.

## Where
Notearkiv → **Administrer → Stemmer** = `/notearchive/voices`. A per-band list. This is the
same list the upload page's right-hand "Stemmer" panel shows, so a voice must exist here before
`UploadPage.assignVoiceToRow` can tick it. Today a missing voice makes `portal-sink.ts` skip that
part (it only logs the miss).

## The list
Table columns: Stemme | Instrumentgruppe | Meta 1 | Meta 2 | Skjult. Buttons: "Legg til ny stemme",
"Rediger stemme", "Slett stemme", plus a "Vis skjulte" checkbox (shows hidden voices) and a "Søk" box.
Hidden voices are left out of the table until "Vis skjulte" is ticked, so read with it ticked to
avoid creating duplicates. New voices are added at the end of the list (not sorted).

Names are mostly English, title case: "Flute 1", "Clarinet in Eb", "Horn in F 2",
"Tenor horn in eb 1", "Tenor trombone 3", "Alto sax 1", "Percussion 4". A few are Norwegian
("Bass klarinett", "Klokkespill", "Trommesett", "Melodisk"). "Partitur" is in group Dirigent.
The full default list (the 77 voices a band starts with) is `default-voices.tsv` in this skill;
`PANEL` in `voice-match.test.ts` is an older copy of most of it. New voices
follow it: `PORTAL_NAME` in `voice-plan.ts` holds the names that are not just our instrument name
capitalised ("Alt clarinet", "Bass klarinett", "Tenor trombone", "Drums", "Klokkespill"), and
`USUAL_KEY` in `voice-match.ts` the keys the name leaves out (C for oboe, F for English horn,
G for alto flute, Bb for clarinet). `matchVoice` must map each proposed name back to its label, or
the proposal falls back to the raw label: add a synonym or a usual key there when you add a name.
Check every instrument at once, offline, with `names.mts` (see SKILL.md).

## Create form ("Opprett ny stemme" modal)
- **Navn**: free text input (placeholder "Navn")
- **Instrumentgruppe**: react-select over the fixed 17 groups (same as `instrument-map.ts`)
- **Meta 1**, **Meta 2**: react-selects, "No options" for this band, can be left empty
- **Skjult**: checkbox
- Buttons: **Avbryt** (red), **Opprett** (green)

The modal fades in; a click right after "Legg til ny stemme" can land before it is ready.
Selectors are in the spec's "Selectors at a glance" and in `pages/voices.ts`. The full list
had 77 rows (no paging): count rows with JS, not by eye from page text.

Verified live 2026-10-20: `VoicesPage.create` added "Notegruva test (slett meg)" (Annet), the
row appeared at the end, and `list()` read it back (77 → 78). The proposals for the real list
came out as "Clarinet 5", "Horn in F 5", "Tenor trombone 4", "Solo clarinet", "Tenor sax 2".

## Deleting a voice
Click the name cell to select the row (its class goes `bg-white` → `bg-primary`; check that
only that row changed), then "Slett stemme". The confirm is a **SweetAlert2** popup, not a
Bootstrap modal: `.swal2-popup`, text "Er du sikker på at du vil slette stemmen?", buttons
`.swal2-cancel` "Avbryt" and `.swal2-confirm` "OK". Not a native dialog, so `page.on("dialog")`
does not see it, and it is safe to click through the Chrome extension.

Paging: 77 rows rendered with no pager, but nobody has seen a bigger list. Guards (built
2026-10-20): `list()` throws `VoiceListIncompleteError` when the table's card shows a pager,
a "Neste"/"Vis flere" button or an "x–y av N" count (then nothing is created), and `create()`
searches the "Søk" box (one `input[placeholder="Søk"]`, filters client-side, ignores case)
for the exact name first. Verified live 2026-10-20 with `portal.mts list exists ...`: the paging
guard stays quiet on the single page, and `exists` is right for a match in another case, a
miss, and a deleted voice. If a real pager ever shows up, capture its DOM here.

Not yet seen live: what a user without admin rights sees (no button? disabled? an error
on save?). `VoicesPage.create` treats a missing or disabled button as "no rights"; any other
failure also ends voice creation and becomes a `create-failed` warning.

## In the code
- `voice-plan.ts`: `proposeMissingVoices` picks the missing voices and their band-style names
  (pure, tested in `voice-plan.test.ts`).
- `pages/voices.ts`: reads the list and creates voices.
- The check before sync is `checkBeforeSync` (`lib/external/sync-check.ts`). For one set it
  is stored on the set (`POST /api/ingest/external/check`, `note_sets.external_sync_check`)
  and runs in the background, so the director can leave the page and answer in the header's
  activity pill. The bulk upload stores it for the org (`POST /api/ingest/external/bulk`,
  one row in `external_bulk_syncs`, `lib/external/bulk-sync.ts`): one portal read, each
  missing voice once, and the same leave-the-page rule. The director confirms, then
  `POST /api/ingest/external` (one set) or `POST /api/ingest/external/bulk/confirm`
  (a bulk run) gets `createVoices` (keys only).
- `createVoices` is safe to over-send: `createConfirmedVoices` (portal-sink.ts) re-reads the
  list and creates only keys that this set's own pages need and the portal still lacks. The
  bulk upload relies on this, passing the whole confirmed list to every set.
- Testing a real create touches the band's shared list: ask the user first, and delete the
  test voice afterwards ("Slett stemme").

## Voices that differ only by clef (2026-10-27)

- A B.C. and a T.C. part of the same voice (two solo euphoniums) get the clef in their label
  ("euphonium solo BC" / "TC"), but only when they clash: `voiceLabeler` in `voice-label.ts`
  decides per set. Never add the clef (or anything else) to every label: the label is the part
  key in `note_sets.external_parts`, so a changed key makes the next sync upload the voice
  again and leave the old file in the portal (the sync never deletes a part it is not
  replacing).
- `matchVoice` reads "BC", "T.C.", "(B.C.)", "bass clef" out of both sides and needs the same
  clef, so a clef part never lands in a plain voice. Not yet checked against a real band list:
  which spelling bands use for clef voices is unknown. Check it read-only (user signs in) with
  `portal.mts list propose '[{"name":"euphonium","key":"","voice":0,"group":"baryton-euphonium","clef":"bass"},{"name":"euphonium","key":"","voice":0,"group":"baryton-euphonium","clef":"treble"}]'`
  and add the band's spelling to `CLEF_MARK` if it is missing.

## Matcher issues found by the sweep (2026-10-27)

Found with `names.mts standard sweep` against the default list; fixed the same day, tests in
`voice-match.test.ts` / `voice-plan.test.ts`:
- Keyed or solo bare trombone ("trombone Bb 1") made a raw "Trombone Bb 1": now finds "Tenor trombone".
- Keyless horn / tenor horn made "Horn" / "Tenor horn": now default key via `DEFAULT_KEY`.
- Low brass in C made "Tuba in C", "Euphonium in C": C is plain for `PLAIN_IN_C`.
- A Bb horn landed in "Horn in Eb 1": key-stripping no longer enters a voice that names another key.
  A Bb horn / Bb tenor horn now gets its own voice ("Horn in Bb"); the director can untick it.

Left on purpose (making it strict creates voices instead of avoiding them): a key that is not the
usual one still lands in the band's keyless voice, e.g. an Eb clarinet 2 goes into "Clarinet 2"
(the Bb voice), an Eb trumpet into "Trumpet 1". Revisit only if a band complains.
Never reached in the default list: Flygelhorn, Trommesett, Non instrument (we use Flugelhorn,
Drums). Partitur is only the cover notefil.

## Shared parts go under several voices (2026-12-04)

- A shared part ("1st Bb Cornet/Trumpet", one sheet for two instruments) is tagged with the
  voice of each instrument it names ("Cornet 1" + "Trumpet 1") when the band has them all:
  `matchVoices` in `voice-match.ts`. With one missing, that plain voice is offered (see *No
  voice is named by printed text*). A voice named by the label wins if the band has one
  (syncs from 2026-11-11 to 2026-12-04 created those); delete it in the portal to move the
  part to the plain voices on the next changed sync.
- **Not checked live**: how the upload page and the entry's Info column show a file with two
  voices. `notefilIds(stemme, { shared: true })` accepts the voice name anywhere in a cell.
  Check on a throwaway entry (WRITE, ask the user first):
  `portal.mts create-entry 'Notegruva test (slett meg)' upload @last 'Cornet 1+Trumpet 1' 'Delt test' delete-entry @last 'Notegruva test (slett meg)'`.
  It prints the new row's cells; write the Info format in `entry.md` and tighten `notefilIds`.

## An Eb horn is the tenor horn (2026-12-04)

- American editions print "2nd Eb Horn"; the default list has "Tenor horn in eb 1/2/3" for
  that instrument (althorn). `matchVoice` sends "horn Eb N" there when the band has no
  "Horn in Eb N". Not yet confirmed by the band's director.
- "Horn in Eb 1" (line 75 of `default-voices.tsv`, also in SBSK's list) is not a standard
  voice: an earlier sync created it. While it exists an Eb horn 1 goes there, apart from
  voices 2 and 3. Move its files to "Tenor horn in eb 1" and delete it in the portal.
- The owner can paste the band's list straight from `/notearchive/voices` (tab-separated, same
  shape as `default-voices.tsv`): save it to a file and run `names.mts <file> sweep` to see
  where every label lands, with no sign-in.

## No voice is named by printed text (owner, 2026-12-04)

- The junk in SBSK's list ("1 in Bb", "DUET for B& INSTRUMENTS", "FLUTE 3/PICCOLO",
  "Oboe-Bells") came from three places that turned printed or typed text into a voice name.
  The existing list is not to be cleaned up; a label that matches one of those voices still
  goes there.
- Built: a shared part with an instrument missing in the band is offered that plain voice
  ("Trumpet 1", proposal key `trumpet Bb 1`), and a flex part is "Part N in key"
  (`flexPartName`, also finds an old "3 in Eb").
- Flex voices (owner, 2026-12-11, `2026-12-11-flex-parts`): one voice per part and key
  ("Part 7 in Bb" holds tuba and bass clarinet as two files, "Part 7 in Bb (Tuba)"), plus
  "Super Part in <key>". All go in the section **Annet** on purpose (`flexGruppe` in
  `voice-plan.ts`: "part N" maps to no instrument group), so they stand together. The first
  flex upload's confirm step therefore lists many "Part N in key (Annet)" rows (16 seen
  2026-12-13); later flex sets reuse them. A row with no key ("Part 3") means the sheet
  printed no key: worth checking before confirming.
- Built: a label the parser names by itself (`NAMED_PARTS`: "Convertible Bass Line", "Bass
  Line Reinforcement") gets no voice of its own. These share one voice, "Annet"
  (`OTHER_VOICE`, offered once), and keep the label as the file name.
- Kept on purpose (owner, 2026-12-04): a name typed with "Ny stemme" still becomes a voice
  of that name, because it is a deliberate action. Junk can still enter that way (the
  dialog offers the page's OCR text as the name). A rename on the set's page only changes
  the file name, as before.
- **Not checked live**: whether the upload page accepts a file with no voice ticked. If it
  does, "Annet" is not needed. Check on a throwaway entry (WRITE, ask the user first);
  `portal.mts upload` has no voice-less form yet. Also not seen live: several files under
  "Annet" in one entry (the new file's id is the row no earlier sync recorded).
- Known weak spot: every instrument of a shared part takes the part's one number, so
  "PICCOLO/FLUTE 3" asks for "Piccolo 3" and "Clarinet 2/Flugelhorn" for "Flugelhorn 2".
- Check real labels offline: `names.mts <band file> '<json>'` with rows from `prod-sql.sh`
  over `files` where `assigned_instrument->>'name' like '%+%'` (about 80 labels on
  2026-12-04). A band file is the default list plus the band's own rows.
