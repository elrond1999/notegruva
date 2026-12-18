# Third-party note set ingest — Styreportalen

Portal-specific addendum to `docs/specs/third-party-ingest.md`. Read that first; it covers the architecture (`NoteSetSink`, `BrowserDriver`, session state, error model). This file documents what is *specific* to Styreportalen — URLs, selectors, data model, quirks. Capture any new finding here as part of the change that exposed it.

Captured 2026-05-07 by exploring the live portal as Store Bergan Skolekorps.

## What Styreportalen is

A Norwegian SaaS for band/club administration. The "Notearkiv" module is one of many side modules under "Moduler" in the left navigation. Every feature is behind login — no public/anonymous surface.

The application is a server-rendered classic-React SPA. Comboboxes are **react-select**. The body uses a Bootstrap-style admin theme (`layout-fixed`). Auth is **Firebase Auth in IndexedDB** (`firebaseLocalStorageDb`), not cookies: a fresh password login leaves no cookies at all (checked 2026-10-27: 6.6 KB session, 0 cookies, IndexedDB `firebaseLocalStorageDb` + `styreportalen`). Playwright's `storageState` only captures it with `{ indexedDB: true }`; sessions saved before 2026-10-27 lacked it.

Each org has its own URL slug. Ours: `room/owFvtNPNcJ53bndQfXRN` (Store Bergan Skolekorps). The room slug is fixed for the org and is what the login URL points at.

## URL map

All paths are under `https://drift.styreportalen.no`.

| Purpose | URL | Notes |
|---|---|---|
| Login | `/room/owFvtNPNcJ53bndQfXRN` | Unauthenticated → form. Authenticated → org dashboard. |
| Org dashboard | `/room/owFvtNPNcJ53bndQfXRN` | URL **does not change after login** — see "Session sentinel". |
| Notearkiv list | `/notearchive` | MUI DataGrid of all note set entries. See "Adding to an existing entry". |
| Create form | `/notearchive/create` | Reached from the green `+` on the list. |
| Upload step | `/notearchive/upload_notefiles/<id>` | Set right after `Lagre og last opp fil`. The `<id>` is our `externalId`. |
| Entry detail | `/notearchive/noteset/<id>` | Read-back URL. Same `<id>` as upload step. |
| Voice list | `/notearchive/voices` | The band's Stemmer (Administrer → Stemmer). See "Creating missing voices". |
| File CDN | `https://files.styreportalen.no/notesets/<file-id>.pdf` | Per-file PDF URL. Different `<file-id>` per uploaded file, not the noteset id. |

`<id>` is a 20-character base62-ish slug, e.g. `ijC2PaE40T9lE3WCOLOQ`. Capture it from the URL after `Lagre og last opp fil` redirects — it is the canonical `externalId` for the note set.

There is a separate human-facing identifier: **Arkivnummer**, a per-org incrementing integer (1, 2, 3, …). It is shown in the list and as the heading prefix on detail pages (`2 - Fresh`). We don't control it and don't try to capture it in the first iteration; can be scraped later if needed.

## Authentication

The login page offers three buttons:

1. **Logg inn** (email + password): the one Notegruva supports. The director types email + password into Notegruva's form and `signInWithPassword` fills this form in a headless browser (`POST /api/external/login/password`). No reCAPTCHA on the page (checked 2026-10-27), and email + password asks for no second step. That is what lets the server sign in again with a saved login (WorkOS Vault, see `docs/spec.md` → *Saved login*) when the session expires; if the portal ever adds a second step, that stops working and the director gets the form again.
2. **Logg inn med mobil**: likely BankID/SMS one-time code. Not supported: it needs a person at the server's browser. (Until 2026-10-28 it went through a noVNC bridge.)
3. **Logg inn med tutti**: Tutti SSO. Not supported, same reason.

The form has plain `<input type="text">` for email and `<input type="password">` for password. The submit button has accessible name `Logg inn`. Selectors:

- email: `getByPlaceholder('E-mail')` (the label is "E-mail" in this otherwise Norwegian UI)
- password: `getByPlaceholder('Passord')`
- submit: `getByRole('button', { name: 'Logg inn', exact: true })` (without `exact`, "Logg inn med mobil" and "Logg inn med tutti" match too)

A rejected login keeps the form up. `signInWithPassword` reads the portal's error text from the usual alert selectors (`[role=alert]`, `.alert-danger`, `.invalid-feedback`, `.text-danger`, toasts) and calls the login rejected when the logged-in markers have not shown within 20 s. The exact error markup is not confirmed yet.

The portal is a Firebase app: Firebase Auth keeps the login in IndexedDB (`firebaseLocalStorageDb`), so the session is captured with `storageState({ indexedDB: true })`.

After login the URL stays at `/room/<roomId>`. Determining "are we logged in?" must therefore be **DOM-based**, not URL-based.

### Session sentinel

The `BrowserSink` rehydrates `storageState`, navigates to `/room/owFvtNPNcJ53bndQfXRN`, and probes:

- **Logged-in marker**: the left-nav contains a `Moduler` button.
  Selector: `getByRole('button', { name: 'Moduler' })`. Visible within ~3 s on a warm session.
- **Logged-out marker**: the email/password inputs are present.
  Selector: `getByPlaceholder('E-mail')`.

If the logged-out marker resolves first, throw `SessionExpiredError`. The operator runs `external login` to re-capture `storageState`.

If neither marker shows within 60 s, the probe says `unknown` and the sync (or the check before it) fails with `UnexpectedRemoteShapeError` and a debug bundle. It is not treated as a logout: when the portal renames `Moduler` or the `E-mail` field, a logout would send the director to the login form on every sync with no hint of the real cause.

### Session lifetime

Unverified — to confirm during real use. Plan: have the `external login` capture run, then probe at intervals (24 h, 7 d, 30 d) and update this section when we observe the first expiry.

## Data model — Notegruva ↔ Styreportalen

The portal's note set model is shaped slightly differently from ours. Mapping:

| Notegruva | Styreportalen | Mapping behaviour |
|---|---|---|
| `title` | `Tittel` * | direct copy |
| (none) | `Undertittel` | blank in v1 |
| (none) | `Sjanger` | blank in v1 |
| `composer[]` | `Komponist` (react-select, single value) | Pick `composer[0]`. Remaining names go into `Kommentar` (see lyricist row). |
| (none) | `Plassering` | blank in v1 — physical archive location, useless for digital |
| (none) | `Varighet` | blank in v1 (we don't track duration) |
| `arranger[]` | `Arrangør` (react-select, single value) | Pick `arranger[0]`. Remaining names go into `Kommentar`. |
| (none) | `Tagger` | blank in v1 |
| `lyricist[]`, `recordingArtist[]`, leftover `composer[1..]`, leftover `arranger[1..]` | `Kommentar` | Concatenated as labelled lines (`Lyricist: …`, `Co-composer: …`, etc.) and dropped into the freeform comment. Lossy for the portal's structured indexes, but the data is at least visible. |
| (none) | `Forlag` (publisher) | blank in v1 |
| (none) | `Komplett kommentar` | blank in v1 |
| (none) | `Vanskelighetsgrad` (difficulty) | blank in v1 |
| (implicit — files exist) | `Digitalt` | always `true` |
| `voice_summary` (the set's own voice check) | `Komplett` | set at the end of every sync, see "`Komplett`" under Quirks |
| `expectedInstruments` (per file) | per-notefil `Instrumentgrupper` + `Stemmer` | See "File model" below |

Required field: only `Tittel`. Everything else is optional. So the minimum payload is one title.

## File model

Styreportalen stores files (PDFs only — see "PDF-only constraint") under each note set as **notefiler**. Each notefil has:

- A filename string (free text, defaults to the uploaded filename minus extension).
- One or more (Instrumentgruppe, Stemme) rows — a single PDF can be tagged with multiple voices, e.g. for a "Trumpet 1 & 2" combined part.

### Instrumentgrupper (closed list, 17 options)

Captured 2026-05-07:

```
Ikke instrument
Piano
Annet
Slagverk
Tuba/Bass
Trombone
Baritone/Euphonium
Horn
Flygelhorn
Kornett/Trompet
Saksofon
Fagott
Bass klarinett
Klarinett
Obo
Fløyte
Dirigent
```

These are **fixed** — the dropdown does not offer a "Create" option (unlike Komponist/Arrangør). The list is curated by the portal.

Mapping from Notegruva's parsed `assignedInstrument.group` to these names lives in `apps/web/src/lib/external/styreportalen/instrument-map.ts` (to be created). It is a hand-written lookup table with fallbacks. When parsing finds an instrument we cannot map, the notefil is filed under **`Annet`** (Other) — never **`Ikke instrument`**, which is reserved for non-musical attachments.

### Stemmer (dependent on Instrumentgruppe)

The Stemmer dropdown filters based on the chosen Instrumentgruppe. Confirmed:

- `Dirigent` → only `Partitur` is offered.

The lists are not fixed: they come from the band's own voice list at `/notearchive/voices`, where each voice belongs to one Instrumentgruppe. Notegruva reads that list live and adds voices the band lacks (see "Creating missing voices").

### PDF-only constraint

The hidden file input on `/notearchive/upload_notefiles/<id>`:

```
<input type="file" multiple accept="application/pdf" class="d-none">
```

The input is **always hidden** (`d-none`). The visible "Velg filer" button is a sibling that triggers `input.click()` to open the native file picker. Playwright drives the input directly via `setInputFiles`, bypassing the native picker.

PNGs and other image types are rejected client-side. **This shapes our pipeline.** Notegruva produces cleaned PNGs; the ingest client must convert each cleaned page to PDF before upload.

**Decision (2026-05-07): one multi-page PDF per voice.**

Group cleaned PNGs by their `assignedInstrument` (gruppe + voice). Combine each group's pages into a single multi-page PDF in `sortOrder` order. Upload N PDFs, then assign each to its (gruppe, stemme). Closest to how a band director and musician think — one part per file.

The score is one PDF of every score page, tagged `Dirigent / Partitur` (see "Cover and overview handling" below). The cover and the overview pages (the instrument list) are not uploaded.

PDF assembly happens via `pdf-lib` (pure-JS, MIT licensed, runs in any Node environment). The utility lives in `apps/web/src/lib/external/pdf-assemble.ts` and accepts an ordered list of PNG buffers, returning a single PDF buffer.

### PDF page size

**A4, fit-to-page with white background.** Each PNG is rendered centred onto an A4 page (210 × 297 mm), scaled to fit while preserving aspect ratio. Empty space is white. Norwegian default; works for printing on standard band-rehearsal paper.

The `pdf-lib` API: `doc.addPage([595.28, 841.89])` (A4 in points) per file, draw a JPEG-encoded version of each PNG scaled-to-fit on the page.

**Image filter: JPEG, not PNG.** Each cleaned PNG is converted to JPEG via `sharp` (quality 88, `chromaSubsampling: "4:4:4"` to keep notation crisp, flatten any alpha to white) and embedded via `doc.embedJpg()`. pdf-lib's `embedPng()` path produced files the portal's in-browser preview / `Last ned` / `Skriv ut` pipeline could not open — even with a classic uncompressed xref. JPEG's `/Filter /DCTDecode` is the most universally supported PDF image filter and the portal handles it cleanly. Save with `useObjectStreams: false` for the classic xref table on top of that.

### Filename convention on the portal

Each uploaded notefil's `Filnavn` (visible in the portal's notefiler table) is set to:

```
<note set title> - <voice label>
```

Example: `Stars and Stripes Forever - Trompet B♭ 1`. Covers uploaded before 2026-11-20 were named `<title> - Forside`.

**Voice label format**: `<name> <key> <voice>` — name from `assignedInstrument.name`, key from `assignedInstrument.key` (when set), voice from `assignedInstrument.voice` (when > 0). Examples:

- name='Trompet', key='B♭', voice=1 → `Trompet B♭ 1`
- name='Klarinett', key=null, voice=null → `Klarinett`
- name='Saksofon Alt', key='E♭', voice=2 → `Saksofon Alt E♭ 2`
- name='Tuba', key=null, voice=null → `Tuba`

**Shared parts** (one sheet whose printed label names several instruments, see `docs/spec.md`, *Shared parts*): the voice label is the printed label itself, as stored on `assignedInstrument.label`: `Trombones / Baritone BC / Bassoon`, `1st Bb Cornet/Trumpet`. It already holds the key and the voice number. The "/" stays in the label (and so in the part key and the voice name); only the file name drops it (`Trombones Baritone BC Bassoon`). OCR can read the label a little differently on each page, so `voiceLabeler` gives every page of the voice the label of its first page and the voice stays one notefil. Without a stored label the label is built from the instrument names (`trombone / baritone / bassoon`). A shared part goes up as **one file**. Which voices the file is tagged with (`matchVoices` in `voice-match.ts`):

1. A voice named by the label itself, when the band has one (made by a sync between 2026-11-11 and 2026-12-04, when every shared part got its own voice). The part's earlier files are under it, so it stays there until someone deletes that voice in the portal.
2. Else the voice of **every instrument the label names**, with the part's key and number: "1st Bb Cornet/Trumpet" is tagged with both "Cornet 1" and "Trumpet 1" (`sharedMemberLabels` builds "cornet Bb 1" / "trumpet Bb 1", each matched like a plain voice). The portal lets one file carry several voices, so cornet and trumpet players both find it under their own voice and the band's list gets no new voice.
3. When the band lacks one of them, the sync offers to create that plain voice ("Trumpet 1"), and the file then goes under all of them as in 2 (see *Creating missing voices*). No voice is named by the label any more (owner, 2026-12-04: printed labels, OCR noise and all, littered the band's list). It is never filed under just some of its instruments, so a part whose missing voice the director declines is not uploaded.

The part key and the file name are the label in all three cases, so this changes nothing for a part an earlier sync recorded. After the upload the new file is found on the entry page by the first of its voices; how the Info column prints several voices was not checked live, so for such a file a row counts when the voice name stands anywhere in a cell (`notefilIds` with `shared`). Check it with `portal.mts upload @last 'Cornet 1+Trumpet 1' <label>` (styreportalen-docs skill) before trusting a re-sync of a shared part.

Sets synced before 2026-11-11 filed "1st Bb Cornet/Trumpet" under the trumpet voice; after a re-analysis the part has a new key, so the next sync uploads it as a new notefil. The sync only looks at the parts the set has now (`diffNotefils`), so the old notefil under the trumpet voice stays in the portal until someone deletes it there.

**Voices that differ only by clef** (a solo euphonium in B.C. and one in T.C.) would get the same label and so end up in one notefil. `voiceLabeler` (`voice-label.ts`) looks at all of the set's voices and adds the clef to exactly those: `euphonium solo BC` and `euphonium solo TC`. Every other voice keeps the plain label, so the part keys recorded by earlier syncs do not change. Only clefs that were read count: a page where OCR found no clef is not a clef of its own, so one tenor sax page read as treble clef and one with no clef stay one voice, `tenor sax 1` (until 2026-12-04 they became two, and the second one a new voice "Tenor sax TC" in the portal; *Home for Christmas*, set `QTGBsK_dD7g8AgfrkZF5z`). Where two clefs were read, a page with none keeps the plain label.

**Renamed voices**: a voice the director renamed on the set's page (`note_sets.voice_names`, see `docs/spec.md`, *Renamed voices*) is uploaded with that name as its file name instead of the voice label. The part key and the `Stemme` it is matched to stay the voice label. Two parts never get the same file name (the upload finds its file row by name), so a clash gets the label added: `clarinet Bb 1 (clarinet Bb 2)`. Each recorded part stores the file name it went up under (`ExternalPart.filename`); a part recorded before this has none and counts as named after its key (the cover: `Forside`).

For shared parts (one PDF tagged with multiple voices, e.g., voice='1 & 2'), the joined voice label appears in the filename — `Stars and Stripes Forever - Trompet B♭ 1 & 2`.

Sanitisation: strip path separators, collapse runs of whitespace to a single space, normalise unicode (NFC) so the `♭` and `å`/`æ`/`ø` characters render consistently. The portal's filename field accepts the rest of UTF-8 fine.

### File-level edit modal — `Rediger notefil`

Reached by clicking the pencil icon in the rightmost column of the notefiler table on the entry detail page. The table is an MUI DataGrid whose rows carry the notefil's portal id as `data-id` (checked live 2026-10-20). The modal is a Bootstrap `div.modal.show[role=dialog]` with:

- `Filnavn` text input
- `Instrumentgrupper` react-select (combobox)
- `Stemmer` react-select (combobox, dependent on selected gruppe)
- Green `+` button — adds another (gruppe, stemme) row
- A trash button per row to remove
- `Slett notefil` (red, deletes the file)
- `Avbryt` / `Lagre`

Selectors:

- Modal scope: `.modal.show` with text "Rediger notefil" (one at a time)
- Delete: `getByRole('button', { name: 'Slett notefil' })` (`btn-danger`). Used by a re-sync to remove a replaced part's old file.
- Filnavn: `dialog.getByLabel('Filnavn')`
- Add row: the green `+` button — `dialog.getByRole('button').filter({ has: page.locator('.fa-plus') })`. To be confirmed during implementation.
- Submit: `dialog.getByRole('button', { name: 'Lagre' })`
- Cancel: `dialog.getByRole('button', { name: 'Avbryt' })`

## End-to-end ingest flow

The implemented `BrowserSink.ingest(payload)` performs these steps for one note set:

1. **Rehydrate session** — load `storageState`, build context, navigate to org dashboard, probe sentinel. On failure → `SessionExpiredError`.
   - **Create confirmed voices**: when the director confirmed voices to create (`createVoices`), add them on `/notearchive/voices` first. See "Creating missing voices".
   - **Re-sync**: when `externalId` is set and the entry still exists, skip steps 2–6 and send only the new and changed parts into it. See "Re-ingest policy".
   - **First upload into an existing entry**: the same, with the entry the check matched (or the director chose) and an empty record. New parts whose voice the entry already has are kept, not uploaded. See "Adding to an existing entry".
2. **Open create form** — navigate directly to `/notearchive/create`.
3. **Fill metadata**
   - Tittel: `getByLabel('Tittel').fill(payload.title)`
   - Komponist (if `composer.length > 0`): click the combobox, type `composer[0]`, **wait for the listbox to populate**, then either click an exact-match option or click `Create "<composer[0]>"` if no match. See "Combobox interaction" below.
   - Arrangør (if `arranger.length > 0`): same pattern with `arranger[0]`.
   - Kommentar: build a multi-line string from leftover names — `composer[1..]`, `arranger[1..]`, `lyricist[]`, `recordingArtist[]`. Each line is labelled, e.g. `Co-composer: Smith, John`. Skip the field if all sources are empty.
   - Uncheck `Komplett` (defaults to true on the form). Stop with an error if the checkbox is not there. The real value is set in step 10.
4. **Submit** — click `Lagre og last opp fil` (green right-hand button). The action is a server-side POST that redirects to `/notearchive/upload_notefiles/<id>`.
5. **Capture externalId** — read `<id>` from the new URL via `page.url()`. Store it on `note_sets.externalId` immediately so a later failure doesn't orphan the entry.
6. **Defuse beforeunload** — execute `() => { window.onbeforeunload = null; }` once on this page (see "Quirks").
7. **Assemble PDFs** — on the client side, group `payload.files` by (gruppe, voice) for `instrument` pages, plus one PDF for the `score` pages. Skip `cover` and `overview` pages entirely. Each group becomes one in-memory multi-page PDF buffer via `pdf-lib`.
8. **Per-voice upload-assign-commit loop** — for each voice (score + each instrument bucket):
   - Navigate to `/notearchive/upload_notefiles/<id>` (first iteration: already there from step 4; later: click the noteset page's green `Last opp notefiler` link).
   - `setInputFiles([thisVoicePdf])` — one file per cycle. See `### Per-voice upload cycle` and `### Upload mechanism` below for transport details (Firebase Storage chunked uploads).
   - Wait for the file row to appear in the Filer table.
   - Click the row's leftmost checkbox (this populates the right-hand Stemmer panel).
   - Click the matching voice checkbox in the panel (case-insensitive label match — see "Voice label resolution" below).
   - Click `Knytt stemmer til fil` — row status flips from red ✕ to green ✓.
   - Click top-right green `Last opp notefiler` to commit; portal redirects to `/notearchive/noteset/<id>`.
9. **Read back `externalUrl`** — `https://drift.styreportalen.no/notearchive/noteset/<id>`. Persist on `note_sets.externalUrl` along with `externalIngestedAt = now`. Set `externalIngestStatus = 'done'`.
10. **Set `Komplett`** from the set's own voice check (`EntryPage.setComplete`, rule in "`Komplett`" under Quirks). Runs on every sync, also a re-sync with nothing to upload, so a set whose voices changed gets the flag right.

### Local fake portal

With `STYREPORTALEN_FAKE=1` (development only; ignored when `NODE_ENV=production`) the queue,
the check before a sync and the login use `FakePortalSink` (`lib/external/fake-portal.ts`)
instead of a browser: any login works, the check reads no voice list and an empty
Notearkiv, and the upload walks steps 1 to 10 as progress events with a short pause each.
It plans with the same `planUpload` as the real flow, so its warnings (`not-approved`,
`pages-left-out`) match a real run, and records each part on the set as the real flow does.
It never fails on its own. The how-to is in the styreportalen-docs and dev-env skills.

### Voice label resolution

The right-panel stemme labels are band-specific (the example band has English "Oboe 1", "Flute 1", "Clarinet 1" alongside Norwegian "Bass klarinett"). Our code sends `formatVoiceLabel(assignedInstrument)` (e.g. `"oboe 1"`) and the upload page matches it against the panel labels with `matchVoice` (`voice-match.ts`: case-insensitive, then progressively looser rules such as dropping the transposition key or a trailing " 1"). A clef marker ("BC", "T.C.", "(B.C.)", "bass clef") is read out of both sides first, wherever it sits, and must be the same: `euphonium solo BC` finds "Solo euphonium (B.C.)" but never a plain "Solo euphonium", so the B.C. and T.C. parts are never filed under one voice. The looser rules exist so a part finds the voice the band already has instead of a near-copy being created: the instrument's usual key is dropped on both sides (`USUAL_KEY`; also C on low brass, so "tuba C 1" finds "Tuba 1"), a bare "trombone" with any of Bb / Eb / C or solo finds "Tenor trombone", an Eb horn with no "Horn in Eb" voice of its number finds "Tenor horn in eb" (the same instrument under its American and its British name), a keyless horn / tenor horn takes its default key (`DEFAULT_KEY`: "horn 1" finds "Horn in F 1"), and a key on an instrument no band names by key is dropped ("bells C 1" finds "Klokkespill", "string bass C 1" finds "String bass"; never on an instrument in `USUAL_KEY` or `DEFAULT_KEY`). A flex part ("Part 3 in Eb", `flexPartName`) skips every looser rule: it only finds the same part in the same key, written "Part 3 in Eb" or, as earlier syncs made it, "3 in Eb". Dropping a key never lands in a voice that names another key (a Bb horn is not "Horn in Eb 1"). Check the whole matrix offline against the default voice list with `names.mts standard sweep` (styreportalen-docs skill). On a miss the runtime **does not fail the whole ingest**: it abandons the staged file via a hard reload of the upload page, proceeds to the next voice, and reports the part as a `missing-voice` warning (see below). Voices the band lacks are normally created first, with the director's consent (see "Creating missing voices"), so a miss now means the director declined to create the voice or the portal refused.

### Creating missing voices

The panel's labels are the band's **voice list**, kept at Notearkiv → Administrer → Stemmer (`/notearchive/voices`). A voice there is a name plus one of the 17 Instrumentgrupper (Meta 1 / Meta 2 are unused). It is shared by the whole band, so Notegruva only adds to it with the director's consent:

1. **Check**: the director clicks sync. After any login, the client starts the check (`POST /api/ingest/external/check` for one set, whose result is stored on the set so the page can be left, see `docs/spec.md` *The stored check*; `POST /api/ingest/external/bulk` for the bulk upload, whose result is stored for the org, see *The stored bulk run*). The server reads the band's list with the stored session (`BrowserSink.listVoices()`, headless, "Vis skjulte" ticked so hidden voices count as existing) and runs `proposeMissingVoices` (`voice-plan.ts`) over the set's instrument pages. The result is every voice the upload would not find, with the name it would get.
2. **Confirm**: the set's page lists those voices, each ticked (for one set the header's activity pill shows the same form on every page). The director unticks any that should not be created (a misread instrument, say) and clicks **Opprett og last opp**.
3. **Create**: `POST /api/ingest/external` gets the ticked keys as `createVoices`. Before anything else on the portal changes, the sink re-reads the list (a voice added in the meantime is not created twice), recomputes the proposals from the set's own pages (the client sends keys, never names), and creates each confirmed one through the "Legg til ny stemme" modal (`pages/voices.ts`). Then the usual flow runs, and the upload finds the new voices.

**Names follow the band's style.** `proposeMissingVoices` first borrows the name of another voice of the same instrument and key ("Clarinet 2" exists → voice 5 is "Clarinet 5"; "Horn in F 1" → "Horn in F 3"; "Tenor sax" → "Tenor sax 2"), taking that voice's Instrumentgruppe too. With no such voice it builds one in the portal's standard style (the voice list bands start with): capitalised English name, with the portal's own word where it differs ("Alt clarinet", "Bass klarinett", "Tenor trombone", "Drums", "Klokkespill"), the key as " in Eb" only when it is not the instrument's usual key (`USUAL_KEY` in `voice-match.ts`: "Oboe", "English horn", "Clarinet in Eb", "Horn in F 1", "Tenor horn in Eb 1"), the voice number (left out for a lone voice 1, like "Timpani"), "Solo clarinet" for the solo voice, and the clef after the name when the label has one ("Solo euphonium BC", "Baritone TC 2"). A name the upload's `matchVoice` would not map back to the voice is replaced by the plain label, so a created voice is always found.

**A name is never taken from text printed on a page** (owner, 2026-12-04). Voices named by a printed label ("FLUTE 3/PICCOLO", "Oboe-Bells", "DUET for B& INSTRUMENTS") littered the band's list, each used by one set. A created voice is an instrument, its key and its number in the band's style, with three exceptions below: a flex part, the one shared voice "Annet", and a name a person typed. The voices already in a band's list are left alone and still used when a label matches one.

**A shared part gets the plain voices it lacks.** When the band has a voice for every instrument the label names, the file goes under all of them and nothing is offered (see *Shared parts* under the voice label). Otherwise `proposeMissingVoices` offers each missing instrument's voice like that of a plain part: "1st Bb Cornet/Trumpet" in a band with no "Cornet 1" offers "Cornet 1" (proposal key `cornet Bb 1`, the instrument's plain label, shared with a plain cornet part of the same set so it is offered once). Every instrument takes the part's key and number, so "PICCOLO/FLUTE 3" asks for a "Piccolo 3": the number of each instrument is not read from the label. A key says nothing on percussion, piano, strings and vocals, so their names carry none ("Klokkespill" for the bells of "C Clarinet/Mallets"). The confirm step names the part by all its voices, the new ones included ("Cornet 1 + Trumpet 1"). If the director unticks a voice, the shared part that needs it is reported as a missing voice and not uploaded.

**A flex part is "Part N in key".** Every voice of a flex set that has a `part` (`docs/spec/processing-pipeline.md`, *Flex sets*) is offered as its part and key: "Part 6 in Eb", "Super Part in F", "Soloist 1 in C" (`flexPartName`), also when a person typed it as "6 in Eb" with "Ny stemme". A part with no known key is "Part 6". It is never also tagged with the instrument's voice. The file name is the voice with the instrument after it, "Part 4 in F (Horn)", and for a part that names no instrument just the voice. Two sheets of one part and key ("Part 7 in Bb" for tuba and for bass clarinet) are two files under one voice, and the new file's id is found as for the files under "Annet". The part key is the file name, so a part that names no instrument keeps the key earlier syncs recorded. A sync that finds a file under the part's voice keeps the band's own, as always, but not when another part of the same set put it there (`isSiblingFile`): that one is ours, and this part still goes up. That is a small closed set, shared by every flex set, in the Instrumentgruppe *Annet*, so they stand together (one a person typed keeps the section they picked).

**A name the parser took from the page gets no voice of its own.** A part the parser names by its printed label ("Bass Line Reinforcement", "Convertible Bass Line": `NAMED_PARTS`, `docs/spec.md` → *Parts named by their label*) has no instrument to build a name from, and nobody chose the name (`hasNoStandardName` in `voice-label.ts`: a stored label that `namedPartOf` knows). All of them go under one shared voice, "Annet" in the Instrumentgruppe *Annet* (`OTHER_VOICE`): the plan marks the part (`NotefilPlan.other`), `matchVoices` then answers with the band's "Annet", and `proposeMissingVoices` offers that voice once (key `Annet`) when the band lacks it. The part's key and file name stay the label, so the file is found by name in the entry, and the confirm step reads "Bass Line Reinforcement (Annet)". A voice of that name that an earlier sync made still wins. Several files then share one voice in an entry: the new file's id is the row under "Annet" that no earlier sync recorded, as for a replaced part. Unticking "Annet" leaves these parts out of the upload. Not checked live (2026-12-04): whether the upload page accepts a file with no voice at all, which would make the shared voice unneeded.

**A voice made by hand gets one voice named as typed.** A name a person typed with "Ny stemme" (`docs/spec.md` → *Voices made by hand*) is a deliberate choice and is respected (owner, 2026-12-04), even though the dialog offers the text read from the page and so let "DUET for B& INSTRUMENTS" into a band's list. Its label is the typed name with no key and no number, `proposeMissingVoices` offers it under that name in the Instrumentgruppe of the section the person chose (*Annet* when none is stored, never *Ikke instrument*), and the upload finds it by the exact name. A typed name that is a named part ("Bass Line Reinforcement") is the parser's voice and goes under "Annet"; a typed flex part gets the flex name. A voice **renamed** on the set's page changes the file name only (see *Renamed voices*).

**Never a duplicate, even if the list pages.** 77 voices render on one page with no pager, but a bigger list was never seen. Two guards keep a partial view from creating duplicates: `VoicesPage.list()` refuses (`VoiceListIncompleteError`) when the table's card shows a pager, a "Neste" / "Vis flere" button or an "1–100 av 230" count, and then the check offers nothing and the sync creates nothing. And `create()` first types the exact name into the page's "Søk" box (which filters across the whole list, ignoring case) and leaves an existing voice alone.

**Failure is a warning, not an error.** If creating fails (typically the logged-in user lacks admin rights in the portal), the step stops, the remaining voices are reported as `create-failed` warnings, and the sync carries on without them. The sync result carries `warnings` (`IngestWarning[]`: `missing-voice` or `create-failed`, voice, message), stored on `note_sets.external_ingest_warnings` and shown under "Sist publisert" on the set's page.

### Lazy PDF assembly

PDFs are built **on demand inside the per-voice loop**, not upfront. The earlier "build all 25 PDFs before the first upload" pattern caused a 30–60 s pre-upload pause where the UI showed only the Filer spinner with no progress. Now each voice's PDF is assembled in the same iteration that uploads it, so the user sees per-voice progress from the start.

### Combobox interaction (react-select)

This portal uses **react-select**, which means:

- Click the combobox (or focus it via `Tab`) → opens the listbox (`aria-expanded="true"`, `aria-controls="react-select-NN-listbox"`).
- Typing filters the existing options.
- For Komponist/Arrangør, an unmatched query produces a synthetic `Create "<query>"` option as the only match.
- Selecting an option closes the listbox and writes the value.

Recommended interaction:

```ts
async function pickOrCreateInCombobox(combobox: Locator, value: string) {
  await combobox.click()
  await combobox.fill(value)                  // filters the list
  const list = page.getByRole('listbox')
  await list.waitFor({ state: 'visible' })
  // Prefer an exact-match option; fall back to the synthetic Create option.
  const exact = list.getByRole('option', { name: value, exact: true })
  const create = list.getByRole('option', { name: `Create "${value}"` })
  if (await exact.count()) await exact.first().click()
  else await create.click()
}
```

This handles both pre-existing names (Sousa already in the list) and brand-new ones (`Create "Sousa"`). The same pattern fits Sjanger if/when we use it.

**Inconsistent name format**: existing composers in the dropdown mix "Lastname, Firstname" with "Firstname Lastname". Our parser produces "Firstname Lastname". We do **not** try to coerce one form to the other — we use the parsed name verbatim, and accept that existing entries with "Lastname, F" formatting will fail to match and result in a new `Create` entry. Director can de-dupe in-portal later. Fixing this is a nice-to-have, not a v1 concern.

## Upload mechanism (verified live 2026-05-08)

Walked through with browser automation against a real entry. The portal does **not** post the file batch to its own backend. Instead:

1. The hidden `<input type="file" multiple accept="application/pdf" class="d-none">` is wrapped by a React component with an `onChange` handler attached via React props (no DOM-level `onchange`).
2. When `change` fires (after `setInputFiles`), the React handler:
   - Removes the file input and the "Velg filer" button from the DOM,
   - Renders a `.ball-pulse` 3-dot loading spinner inside the `Filer` card-body,
   - For each file: opens a **Firebase Storage** resumable upload session at
     `https://firebasestorage.googleapis.com/v0/b/styreportalen-drift.appspot.com/o?…`,
   - Streams the bytes in ~2 MB chunks using `X-Goog-Upload-Protocol: resumable` + `X-Goog-Upload-Command: upload, finalize` headers.
3. As each file's upload finalises, a row is appended to a `<table class="table">` inside the Filer card with columns `Filnavn | Status | Stemmer`. The filename renders as a `<button class="btn btn-link">FILENAME.pdf</button>` (text node inside the button — `getByText` works; older diagnostics that searched for filenames in `<input value>` were wrong).
4. When all files in the batch have rendered rows, a **`Knytt stemmer til fil`** primary button appears (initially `disabled`) at top-right of the Filer card. This is the cleanest "upload phase complete" signal.
5. The portal does **not** auto-redirect to `/notearchive/noteset/<id>` after upload. The user must either:
   - Assign voices on this page using the right-hand `Stemmer` checklist + `Knytt stemmer til fil` button (enables once both at least one file is selected and at least one stemme is chosen),
   - **OR** navigate to `/notearchive/noteset/<id>` manually (we do this), where the same notefiler list is available with per-row `Rediger notefil` modals.

### Multi-file batch

The input has `multiple=true`. A single `setInputFiles([f1, f2, …, fN])` opens **N parallel Firebase Storage upload sessions** — each file's chunks interleave with the others'. Verified live with 2 simultaneous 16 MB PDFs: 18 firebasestorage POSTs, all 200 OK, both rows rendered. So multi-file works in principle. Watch for failures with much higher N (Firebase Storage default rate limit, browser concurrent-request cap).

### Per-voice upload cycle (v1 implementation)

The upload page only supports staging **one batch** of files at a time. Once `Knytt stemmer til fil` is clicked for a row, the file input is removed from the DOM and reloading the same URL does NOT bring it back — the only path to a fresh picker is to commit (top-right green `Last opp notefiler` → `/noteset/<id>`) and click the noteset page's own `Last opp notefiler` link, which navigates back to a fresh `/upload_notefiles/<id>` (file input visible, staged area empty, but committed files still listed on the noteset).

So our v1 driver runs **one upload-assign-commit cycle per voice** (verified live 2026-05-08):

```
for each voice in the note set:
  /upload_notefiles/<id> →                  (fresh — Velg filer visible)
    setInputFiles([thisVoicePdf])
    wait for the row to appear (red ✕ status)
    click row's leftmost checkbox            (reveals the band's stemme list)
    click the matching <li>'s checkbox       (e.g. "Oboe 1")
    click "Knytt stemmer til fil"            (status flips to green ✓)
    click top-right green "Last opp notefiler"
  /notearchive/noteset/<id> →                (file is now committed)
    click top-right green "Last opp notefiler"
  /upload_notefiles/<id> (next iteration)
```

Time cost: ~30 s per voice × 25 voices ≈ 10–15 min total ingest. We accept this — multi-file batch uploads worked transport-wise (Firebase Storage handles parallel chunks fine, see "Multi-file batch" above) but per-voice gives us a clean failure boundary, makes progress visible to the user, and matches the manual workflow.

### Pitfalls observed during this exploration

- **Invalid PDFs leave the spinner stuck forever.** A 61-byte fake PDF dispatched via the change event triggered the React state transition (input removed, spinner shown) but never opened a Firebase upload session — the React handler validates the PDF before kicking off the upload, and on failure stays in the loading state without surfacing an error in the DOM or console. **Implication**: if Notegruva's pdf-lib output is ever malformed (zero pages, corrupt header, etc.), the upload step will hang the same way until the operator times out. Defensive checks during PDF assembly are cheap insurance.
- **Filenames render in a button's text node, not inside an input value.** Earlier diagnostics that searched `input[value*=…]` were chasing checkbox state inputs (`name="filename" value="on"` are the column-toggle checkboxes for the Stemmer panel, not row data).
- **`trCount: 0` in earlier diagnostics meant the upload never happened.** The post-upload list IS a `<table class="table">` with `<tbody><tr>` rows. If you see 0 rows, the upload phase failed silently — don't rebuild the row-matching logic, fix the upload.

## Quirks

### Strong `beforeunload` guard on the upload page

`/notearchive/upload_notefiles/<id>` registers a beforeunload handler that blocks navigation while there is unsaved state. Even SPA in-app sidebar links are blocked. Removing `window.onbeforeunload` in JS is **not enough** — the page may also `addEventListener('beforeunload', …)` elsewhere.

**Workaround**:

```ts
await page.evaluate(() => {
  window.onbeforeunload = null
  // Replace any addEventListener-attached handlers by overwriting with a no-op
  // before navigation. Belt-and-braces: also auto-dismiss the dialog if it fires.
})
page.on('dialog', async d => {
  if (d.type() === 'beforeunload') await d.accept()
})
```

Apply both before any navigation away from the upload page during a single ingest.

### URL doesn't change on login

Plan accordingly — sentinel is DOM-based (see "Session sentinel"). Don't write `expect(page).toHaveURL(...)` assertions for login.

### Heading is `<Arkivnummer> - <Title>`

If we ever want the portal-assigned Arkivnummer (the human-facing integer), parse the `<h1>`. Format example: `2 - Fresh`. Not used in v1.

### Komponist/Arrangør are dropdowns, not free text

Already covered in "Data model" and "Combobox interaction". The "Create" affordance saves us — but we have to **wait for the listbox to appear** before pressing it; in tests the click sometimes lands on the now-stale typeahead.

### `Komplett`

The create form checks `Komplett` by default, even when the note set has zero files. Leaving it would lie to the band's section leaders: "A Christmas Suite" was listed as `Komplett: Ja` with 2 of 23 voices missing (reported 2026-10-28; the create form's uncheck worked for later entries, so this one was likely made or edited another way).

What a sync does (`lib/external/styreportalen/complete-flag.ts`):

- The create form unchecks it, so an entry never claims complete while its files are still uploading.
- At the end of every sync: **"Ja"** when the set's voice check passed (an overview to count against, no voice missing or short, from `note_sets.voice_summary`; never for a set that holds only a score) and no part was left out (`missing-voice` / `create-failed` warnings). That holds for any entry, ours or the band's.
- **"Nei"** otherwise, but only on an entry Notegruva made (`note_sets.external_entry_created = true`). An entry the band made may hold the voices our set lacks as its own files, so its flag stays the band's call. Entries linked before 2026-10-28 have `null` there and are treated the same way.

On the entry page (checked live 2026-10-28) the details card shows the flag as a disabled `input[name="complete"]`, which renders checked before the entry's data has loaded: read it only once the real heading is up. The card's blue pencil (`button.btn-primary:has(em.fa-pen)`) turns the card into a form with the create form's fields (`title`, `description`, `placement`, `duration`, `difficulty`, `publisher`, `tag`, `digital`, `complete`, `comment`, `completeComment` = "Komplett kommentar"). The green check (`button[type=submit]:has(em.fa-check)`, disabled until something changed) saves; the red ✕ (`fa-times`) cancels. After a save the fields are disabled again. `EntryPage.setComplete` loads the page again and checks the flag stuck, and fails the sync otherwise; a re-sync then only sets the flag.

### File CDN domain

Files live at `https://files.styreportalen.no/...`. If we ever fetch them back through Playwright (we don't in v1), the network rules need to allow that origin too.

## Selectors at a glance

A consolidated list, intended to live next to the page-object code. Mark each as either **stable** (works across portal versions we've seen) or **fragile** (depends on a specific class/structure that could move).

| Page | Element | Selector | Stability |
|---|---|---|---|
| Login | Email field | `getByPlaceholder('E-mail')` | stable |
| Login | Password field | `getByPlaceholder('Passord')` | stable |
| Login | Submit | `getByRole('button', { name: 'Logg inn' })` | stable |
| Org dashboard | Logged-in marker | `getByRole('button', { name: 'Moduler' })` | stable |
| Sidebar | Notearkiv link | `getByRole('link', { name: 'Notearkiv' })` | stable |
| Notearkiv list | New entry button (green +) | `page.locator('.btn-success').filter({ hasText: '+' })` first match | fragile — re-confirm |
| Create form | Tittel field | `getByLabel('Tittel')` | stable |
| Create form | Komponist combobox | `page.locator('label:has-text("Komponist") + .react-select')` | fragile |
| Create form | Save+upload | `getByRole('button', { name: 'Lagre og last opp fil' })` | stable |
| Upload page | File input | `page.locator('input[type=file][accept="application/pdf"]')` | stable |
| Upload page | Stemmer panel item | `.card-default` with a "Stemmer" `.card-header`, then `li` + `span` label + checkbox | fragile |
| Voices page | Voice table | the only `table`, columns by `thead th` text (`Stemme`, `Instrumentgruppe`, `Skjult`) | stable |
| Voices page | Show hidden | `label.form-check-label` "Vis skjulte" → checkbox | stable |
| Voices page | Add voice | `getByRole('button', { name: 'Legg til ny stemme' })` → `.modal.show` | stable |
| Voice modal | Name / group | `input[placeholder="Navn"]`; `.form-group` "Instrumentgruppe" → `[role=combobox]`, `role=option` exact name | fragile |
| Voice modal | Save | `getByRole('button', { name: 'Opprett' })` | stable |
| Detail page | Notefiler tab | `getByRole('tab', { name: /Notefiler/ })` | stable |
| Detail page | Heading | first `h1`–`h4`: `<Arkivnummer> - <Tittel>`; `undefined - undefined` when the id does not exist | stable |
| Detail page | File list | MUI DataGrid, `.MuiDataGrid-row[data-id=<notefilId>]`, cells `[role=gridcell]`: Filnavn, Info (`<Instrumentgruppe> - <Stemme>`), Lenke, Skriv ut, pencil. Virtualized: narrow with the "Søk" input first | fragile |
| Detail page | Per-file edit | the row's `button.btn-link` (pencil) | fragile |
| Rediger modal | Modal scope | `.modal.show` with title "Rediger notefil" (a `div[role=dialog]`) | stable |
| Rediger modal | Delete file | `getByRole('button', { name: 'Slett notefil' })`, then a confirm (shape not seen yet) | fragile |
| Rediger modal | Save | `dialog.getByRole('button', { name: 'Lagre' })` | stable |
| Detail page | Komplett flag | `input[name="complete"]` (disabled in view mode) | stable |
| Detail page | Edit details | `button.btn-primary:has(em.fa-pen)`; save `button[type=submit]:has(em.fa-check)`, cancel `button:has(em.fa-times)` | fragile |

The fragile ones get verified and tightened during step 4 of the parent spec's implementation order. Each fragile entry is a TODO comment in the page object.

## Cover and overview handling

Notegruva files have a `pageCategory` of `cover`, `overview` (the instrument list), `score` (a page of the full score, since 2026-11-17) or `instrument`. Decision (2026-05-07, the score added 2026-11-17, the cover dropped 2026-11-20):

- **Cover** pages are **not** uploaded (owner, 2026-11-20). Until then the cover went up as its own file, `Forside`, tagged `Dirigent / Partitur`, but that voice is for real score pages only, and the portal has no place for a cover image. Upload it again once the portal supports one. Covers an earlier sync uploaded stay in the portal; their record (part key `cover`, `COVER_KEY`) is kept and no sync touches them.
- **Overview** pages (the instrument list) are **not** uploaded to Styreportalen. They are a Notegruva-internal artifact used to derive `expectedInstruments`; pushing them to the portal adds noise without value.
- **Score** pages are uploaded, every one in one PDF in scan order, named `Partitur` and tagged `Dirigent / Partitur` (part key `score`, `SCORE_KEY` in `notefil-plan.ts`). The conductor plays from it, and a set may hold nothing else when no parts were scanned (decided with the owner 2026-11-17: always, also when the set has its parts). Until then score pages were `overview` pages and stayed in Notegruva. Like any new part, on a first upload into an entry that already exists, the score is not sent when that entry already has a `Partitur` file (`voicesAlreadyThere`), which can be a cover an earlier sync uploaded.
- **Instrument** pages are grouped by `assignedInstrument` and uploaded as one PDF per voice, its pages in the order the set's page shows them (`sortPagesInPart`; `docs/spec.md`, *Page order within a voice*), not in scan order (see "PDF-only constraint").

## Debugging a failed sync

The sync drives the portal's UI, so a change there breaks it. What we keep is meant to be enough to find and fix the broken page object without re-running the sync (decision 2026-10-28).

**What a failure leaves**

- **A debug bundle** (`lib/external/debug-bundle.ts`): one zip in blob storage, category `external-debug`, keyed by a random id. `SyncRecorder` records a Playwright trace (DOM snapshots, network, console; no screencast, to keep it small) for the whole sync and for the check before it (`readPortal`). On failure it stores:
  - `trace.zip`: the trace. `npx playwright show-trace trace.zip` shows the page at every step, the action that failed and the locator it waited for.
  - `screenshot.png`, `page.aria.yml` (the role tree: what our `getByRole` locators match against), `page.html`
  - `info.json`: error code, message and stack, the step, the voice (`fileIndex`/`total`), the URL, the console tail
- **The note set row**: `external_ingest_error = { code, message, step, fileIndex, total, url, bundleId }`. The next sync replaces it.
- **Sentry**: `log.error` (area `external-sync`, or `external-voices` for the check) with the Playwright error, its stack (which names the page object) and the same fields. An expired login is only an info line.
- **A step trail**: every step and voice is an info line (`fly logs`, and Sentry breadcrumbs on the next alert). The soft fallbacks that often mean the UI drifted are warnings, so they become Sentry events even when the sync ends fine: the entry looks gone, the new file's id can't be read, the voice list can't be read, an old file could not be deleted, a voice could not be created.

**Secrets.** A raw trace holds the session (cookies, `Authorization` headers, Firebase's token refresh). `trace-redact.ts` cleans it before it is stored: auth headers, cookies and token-ish query params (Firestore's `$httpHeaders`) are blanked, bodies of sign-in and token requests are dropped, password inputs lose their value, and every value from the session's own `storageState` (cookies, localStorage, IndexedDB) and every password field's value is scrubbed from every file. The trace is not recorded while the director logs in, and a `SessionExpiredError` stores no bundle. The bucket serves by URL, so the random id is what keeps a bundle private; the cleaning is what makes a leaked one harmless.

**Retention.** Each new bundle sweeps bundles older than 30 days (`BlobStorage.deleteOlderThan`).

**Reading one.** `npx tsx --env-file=apps/web/.env.local apps/web/scripts/sync-debug.mts <noteSetId>` (or `--bundle <id>` for a voice-check failure, id from Sentry) unpacks it to `data/sync-debug/<id>/` and prints the step, URL and error; `--open` opens the trace. Then fix the page object and prove it live with the `styreportalen-docs` skill's `portal.mts`.

## Re-ingest policy

Decision (2026-10-20, replaces "delete the entry and create a fresh one"): a re-sync **keeps the entry and sends only the difference.** The common cases are a voice that was missing at the first sync and turned up later, and a better scan of a page that the director preferred over the old one (`swapDuplicatePrimary`).

**The record.** `note_sets.external_parts` holds one `ExternalPart` per notefil an earlier sync uploaded: the part key (`"score"`, the voice key from `voiceLabeler`, or `"cover"` in records from before 2026-11-20), the portal voice it is tagged with (the matched panel label), the notefil's portal id (`notefilId`, the file-list row's `data-id`), a fingerprint and the time. Since December 2026 also `sent`: each sent page's id and sha256, in order, which lets the check say what changed in a part (`whyChanged`). The fingerprint is sha256 over the sha256 of each cleaned page of the part, in the order the pages are sent (a voice in the order of the set's page, the score in scan order; until December 2026 both were in scan order), so a different page, an in-place rotate or crop, a page added or removed and a new order all change it.

**The plan** (`notefil-plan.ts`, shared by the check and the sync): each part of the set is `new` (no record), `changed` (fingerprint differs, or the file name differs because the director renamed the voice) or `unchanged`. Only `new` and `changed` parts are sent. A part that has a record but is gone from the set (its pages moved to another voice or ignored) is **left in the portal**; the sync never deletes a file it is not replacing. Title, credits and Kommentar are only written when the entry is created.

**The flow** for an existing `externalId`:

1. `EntryPage.exists()`. A deleted id renders the same page with the heading `undefined - undefined` (checked live 2026-10-20), and a live entry shows that placeholder while loading, so we wait up to 60 s for the real `<Arkivnummer> - <Tittel>` heading (usually about 2 s; one load on 2026-10-28 took over 30 s, while the portal's own person list took 36 s). `EntryPage.complete()` waits the same 60 s. Gone: clear `externalId` and the record, create a new entry, send everything.
2. For each part to send, the usual upload-assign-commit cycle (see *Per-voice upload cycle*), starting from the noteset page's "Last opp notefiler" link.
3. Read the new file's id: `EntryPage.notefilIds(label)` types the label into "Søk" and returns the `data-id` of rows whose Info cell ends in ` - <label>`; the new one is the id no record has.
4. Replacing: delete the old file by its recorded `notefilId` (`EntryPage.deleteNotefil`: the row's pencil → "Rediger notefil" → "Slett notefil" → confirm). New first, then old, so a failure leaves two files rather than none. A failed delete is an `old-file-kept` warning; the director deletes it by hand. The old file is only deleted once the new file's id has been seen (`waitForNewNotefils`): the label check after the commit is also satisfied by the old file. Verified live 2026-10-20 on a throwaway entry: upload "Partitur", replace it, one file left with a new id.
5. Save the record after every part, so a sync that stops halfway resumes where it was.

**The check before the sync** (`checkBeforeSync`, `lib/external/sync-check.ts`) returns the same plan as `changes` (`added`, `changed`, `unchanged`). When it read the band's voice list, `nameChanges` (`voice-plan.ts`) adds `names`: each part by the band's own voice it goes into ("clarinet Bb 3" → "Clarinet 3"), or the name a missing voice will get, ordered like the band's list. The summary names only the parts left out (held back, or sent without the pages nobody approved), by those names, so the director does not read our labels as new voices; `heldInArchive` marks a held part whose earlier file of ours stays in the entry. The parts that go up are only counted. On a re-sync the set's page always shows it for confirmation; with nothing to send it says "Ingen endringer siden forrige opplasting" and does not open the portal. Missing voices are only proposed for parts that will be sent.

**Only approved pages.** The director may send only the pages a member approved in page review (`SyncRequest.pages = "approved"`, added 2026-12-01, per page since 2026-12-02). It is what the "Last opp" button sends; "Last opp alle stemmer" in the menu beside it sends `all`, after a warning and a confirm. `choosePages` (`notefil-plan.ts`) splits the plan into `send` and `held` **after** `planNotefils` ran on the whole set, so the voice labels, and with them the part keys earlier syncs recorded, never depend on which pages are approved (two euphoniums that differ by clef keep the clef in their key). A part with every page approved is sent as it is. A part with some approved pages is sent with only those (`trimmed`, its fingerprint taken over the pages it sends), unless the entry already has a file of ours for it with more pages: that part is `held`, so a re-sync never replaces a whole part with a shorter one. `ExternalPart.pages` records how many pages each upload had; a part recorded before that field has an unknown count, so a trimmed version of it is held too. A part with no approved page is `held`. A held part is not sent and not deleted; its old file, if any, stays. The check returns them as `changes.held` and the trimmed ones as `changes.trimmed` (key → pages sent and pages in the voice). The sink reports each held part as a `not-approved` warning, which counts as left out for `Komplett`, and each trimmed part as a `pages-left-out` warning, which does not (*Komplett* is about voices, decided 2026-12-02). The set's page does not list `pages-left-out` warnings: any of them turns into one success line, "✓ De godkjente sidene ble lastet opp." (`ApprovedPagesUploaded` in `external-ingest-panel.tsx`), above the amber callout for the other warnings (decided 2026-12-03). The warning stays in the result for `Komplett` and the bulk run; its message is only the count ("2 av 3 sider"). A first upload with every part held fails before an entry is made. The home page's bulk upload (and its selection bar) uses the same split button; with `approved`, `POST /api/ingest/external` turns down a set that would send nothing (`NOTHING_APPROVED`, `hasPartToSend` in `ingest-files.ts`) and the home page names those sets. A stored request without `pages` reads as `all`.

**Known limits.** A file deleted by hand in the portal while its record says unchanged is not noticed (the sync does not read the whole file list: the grid only renders the rows in view). Changing a page and then changing it back to the exact same bytes is `unchanged`, which is correct. If a sync crashes between uploading a new version and saving the record, the next sync uploads the part again and deletes only the recorded old file, so the half-finished upload stays as an extra file.

## Adding to an existing entry

Decision (2026-10-24): a first upload **adds to an entry that already holds the song** instead of creating a second one. Decision (2026-11-10): it **always asks the director first**, however sure the match. The common cases: a partial set (some voices scanned now, the rest weeks later as a new Notegruva set), and an entry the band typed into the portal by hand.

**Where we look.** The check before a sync (`checkBeforeSync`) collects entries from two places: the org's other note sets that have an `externalId` (no browser), and the portal's Notearkiv list (`ArchivePage.list()`, `pages/archive.ts`, read in the same headless browser as the voice list). One read of the list covers every set of a bulk run.

**What is offered** (`entry-match.ts`). Titles are compared normalized: lower case, accents and punctuation dropped, ø → o and æ → ae. Every entry with the same or a near title (shared words, a title inside a longer one, or an OCR slip of a few letters) is a candidate. The director chooses: the candidates best first, or **Opprett ny oppføring**. Best first means the closest title, and among equal titles the entry whose Arrangør is ours first (both known and sharing a name word of 3+ letters; "Nordmann, Ola" agrees with "Ola Nordmann"), then one with no Arrangør on a side, then one whose Arrangør is clearly someone else. The best one is preselected (`suggested`), except when its Arrangør is clearly someone else: then **Opprett ny oppføring** is preselected, so another arrangement is never one click away. Nothing goes into an existing entry without that choice (decided 2026-11-10; before, one entry with the same title and arranger was added to without asking): an entry is one arrangement, and what we read from a scan can be wrong. A synced set whose entry is missing from a list we read in full is not offered.

**Two halves in one run.** In a bulk run, a set with the same title and the same arranger (known on both) as an earlier set in the run follows it (`sameAs`): it goes into the entry the earlier set ended up in, matched or new.

**The upload.** `POST /api/ingest/external` takes the choice as `targetExternalId` (ignored once the set has an entry of its own). The sink treats it like a re-sync with an empty record: `EntryPage.exists()` first (gone: create a new entry), then the entry is linked to the set at once, so a sync that stops halfway resumes into it. Before uploading the `new` parts, `EntryPage.voiceLabels()` reads the voice of every file in the entry. A part is **kept** when the entry already has a file for the voice the upload would tag it with: that voice is resolved against the band's voice list with `matchVoice` (the list is only read when a part looks like it could be in the entry), falling back to the entry's own voices. A kept part is not uploaded; it is recorded with `kept: true` and no `notefilId`, and reported as a `kept-existing` warning ("Oppføringen har allerede «Horn in F 1». Den filen er beholdt"). `diffNotefils` treats a kept part as `unchanged` forever, so no later sync replaces or deletes a file that is not ours. This applies to every sync into an entry that existed before it, so a voice added by hand to a Notegruva-made entry is kept too.

**The Notearkiv list** (checked live 2026-10-24, trial with 2 entries). An MUI DataGrid like the entry's file list. Columns by `data-field`: `title` (a link to `/notearchive/noteset/<id>`, which is how we read the id), `description`, `genre`, `composer`, `organizer` (Arrangør), `archive_number`, `placement`, `digital`, `complete`, `notefiles_count`. A row's `data-id` is `<id>-<row index>`. The "Søk" box filters on a substring, ignoring case; the footer then reads "Antall rader: 1 av 2". The grid shows "Ingen data funnet" for a few seconds before its rows load, so an empty grid only counts as empty after a 20 s wait. The grid is virtualized: `readGridRows` (`pages/grid.ts`) scrolls it and collects rows by `data-id`. The scrolling has not been seen live yet (the trial list and its entries are too short to scroll).

**Known limits.** A kept part whose archive file is later deleted by hand stays kept; the director uploads it by hand or clears the record. Matching sees only titles and the arranger. Two sets in one bulk run with the same title and no arranger on either are not paired and not asked about: they become two entries. Both match sources are read at check time; an entry created after the check (outside a bulk run) is not seen until the next check.

## Open questions for implementation

1. **Stemme list per Instrumentgruppe**: no longer needed as a fixed map. The list is per band and read live from `/notearchive/voices` (see "Creating missing voices").
2. **Sjanger / Forlag / Vanskelighetsgrad / Plassering**: blank in v1. Surface them in the Notegruva UI later if directors ask for them.
3. **Session lifetime measurement**: see "Session lifetime" — populate this section once we observe the first expiry.
4. **Confirm after `Slett notefil`**: `deleteNotefil` accepts a native confirm or a SweetAlert2 popup, and a live replace (2026-10-20, `portal.mts replace`) deleted the old file with it. Which of the two fired is not captured. Deleting a whole entry asks with a SweetAlert2 popup ("Er du sikker på at du vil slette det valgte notesettet?", confirm "Slett").

## Exploration notes

Initial portal walkthrough done 2026-05-07 against Store Bergan Skolekorps. Test entry `ijC2PaE40T9lE3WCOLOQ` ("TEST - Notegruva integrasjon (slett meg)", Arkivnummer 3) was deleted by the operator after the walkthrough.
