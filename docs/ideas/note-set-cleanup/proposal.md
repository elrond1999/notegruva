# Clean up storage: one copy per page, old scans, and sets that are in the archive

Status: parked (owner, 2026-12-10). Worked out, not approved, no code.
Date: 2026-12-09

**To pick it up:** measure again and read `delta.md` against the documents (it
quotes them as they were on 2026-12-10). Then move this folder to
`docs/changes/`, set `Status: proposed` and follow `docs/changes/README.md`. The
three parts below can be built one at a time. Part 1 saves the most and needs
nothing from the others.

## Why

An organization should be able to clean up its storage, so it does not have to
pay so much for it. Storage only grows: about 6.4 MB per page today, and nothing
is deleted by itself. The cost is small now, so this can wait.

What fills it (production, 2026-12-10: 45 GB, 7,024 pages):

| what | share | part |
|---|---|---|
| A second, identical copy of most pages | about 17 GB | 1 |
| Older versions and ignored pages, 62 % of all pages | about 10 GB more | 2 |
| Sets that are in Styreportalen, where the band finds its parts | 2,627 pages, many of them old scans | 3 |

## What changes

### 1. A page is stored once (every organization, no setting)

- Today the worker stores the cleaned page under two names. The second copy
  stays only where it differs: a page cut in two, and a page whose image was
  replaced ("Rediger bilde", or "OCR + Analyse"), so the image from before the
  change can still be read. Nothing looks or works differently.
- The copies that exist today are deleted once with an operator command (dry
  run first), and only where storage says the two files are identical.

### 2. Old scans are deleted (organizations with cleanup enabled)

- An older version of a page, or an ignored page, is deleted when nobody has
  touched it for the number of days the director chose. This goes for every set,
  published or not.
- Until then a member can switch back to it as today. Afterwards only the page
  in use is left. Older versions of a page marked *Trenger ny skann* stay, since
  none of its scans is good yet.

### 3. Sets in the archive are cleaned up (organizations with cleanup enabled)

- **Who decides.** The `cleanup` flag (WorkOS metadata `cleanup: enabled`, set by
  the owner) only gives an organization access. A director decides under
  *Innstillinger* → *Opprydding* whether cleanup runs, and after how long: 30, 90,
  180 or 365 days. It starts disabled.
- **What the tab shows first.** What happens to a set and to old scans, and for
  each choice of days: how many sets, pages and old scans the next run would
  take, which sets, which published sets it leaves alone and why, and about how
  much storage cost that saves per month. Enabling it asks once more with the
  same numbers.
- **Which sets.** Only a set whose parts are all in the archive: *Publisert*, and
  no page arrived, moved or changed since. A set where a part page stayed in
  Notegruva (not approved, held back, no voice) is left alone, since that page
  exists nowhere else. Covers, overview pages, older versions and ignored pages
  do not stop it. A set that lacks a voice is cleaned up too: the record
  remembers which voice is missing.
- **What goes and what stays.** The part pages go, with every image of them. The
  cover and overview pages stay, since they are never uploaded and exist nowhere
  else. The set itself stays as a small record: title, credits, the archive link,
  its voices, which voices were missing, counts, and a fingerprint of each
  uploaded page.
- **Where it shows.** Gone from the home page, search, the files view and the set
  picker. Its old address shows the cover, says it was cleaned up and links to
  the archive. It still counts in the total on the home page ("Digitalisert med
  Notegruva: 214 notesett · 9 800 sider", pages in use only) and in the *Kostnad*
  tab. Before that, its page says: "Bildene slettes 12. mars 2027. Notesettet
  ligger i Styreportalen."

**Pages that arrive later for the same piece** still reach the same entry:

- They become a new set that remembers the archive entry it continues (the same
  matching rules as for other sets). It does not go to *Trenger tilsyn* for that.
  The check before the upload offers that entry first, and the director confirms.
- The new set's voice check counts the voices that are in the archive already. So
  a set with only Horn 2 is not *Mangler stemmer* because of the others, and when
  Horn 2 was the last one missing, the entry is marked *Komplett*.
- A new voice is added to the entry. A new scan of a page that is in the archive
  is recognized by its fingerprint and not uploaded again. A page that is new for
  an uploaded voice goes up as an extra file under that voice.
- When Notegruva is not sure whether a page is new, the check shows it and the
  director decides.

## Out of scope

- A cleanup button for one set, or keeping one set from being cleaned up.
- Deleting anything in Styreportalen.
- Getting the images back. Cleanup cannot be undone.
- A smaller image format, and deleting the uploaded PDFs while a page still uses
  them.

## Decisions

By the owner:

- Automatic only, no button (2026-12-09).
- The flag grants access; each organization configures whether and when it runs
  (2026-12-09). Default 90 days when a director enables it.
- Keep a record and mark it cleaned up, so the totals and the cost tab still
  count it (2026-12-09).
- Nothing may break: later pages make a new set that reaches the same entry, and
  a later page for an uploaded voice is not dropped (2026-12-09).
- Storing each page once and deleting old scans are part of this. Keeping page
  fingerprints is fine (2026-12-10).
- Not now: kept for later (2026-12-10).

Suggested here, to confirm when this is picked up:

- **Old scans use the same setting and number of days as sets**, so a director
  makes one choice. The days count from the last change to the page, and a new
  analysis counts as a change, so the wait can only get longer.
- **The whole page is deleted for an old scan, not only its image.** An older
  version with no image could otherwise become the one in use in a later
  analysis. Page rows also hold OCR text, which can hold names (privacy-docs).
- **The double copy needs no setting**, since no image is lost. On a sample of 300
  pages, 292 had two identical files.
- **Covers and overview pages stay.** 14 of the 17 published sets have one, so
  "every page went up" would leave almost every set alone. They are 33 of those
  sets' 2,627 pages.
- **A fingerprint is more than an image hash.** On production hashes, two
  different pages of one voice were within the re-scan limit (15 bits) in 41 of
  1,184 pairs, and two different score pages in 261 of 1,595. So it also holds
  the voice and the page number, about 100 bytes a page, and a score page is
  never skipped without asking. A wrong match would lose a page; a missed one
  only gives an extra file.
- **An extra file, not a merged one.** Merging would mean downloading the voice's
  file from Styreportalen, adding the page and replacing it. That gives a nicer
  result but is a new portal step that can break. Keeping a small PDF per voice
  here would be a copy of what the archive has. Both can come later.
- The setting lives in our database (`org_cleanup_settings`), since WorkOS
  metadata is what the owner controls. It records when it changed, not who
  (privacy-docs). Saving it deletes nothing by itself: the next daily run uses it.
- The saving is an estimate at list price without markup, the same basis as the
  *Kostnad* tab, from the organization's average bytes per page.
- Cleanup runs in the existing sweep (the SFTP gateway's tick), at most once a
  day per machine, like the deletion of old originals.

## Check before building

- **Two files under one voice in Styreportalen** are not proven live, and the
  portal names a file after its voice, so the name "Horn 1 (tillegg)" may not
  survive. Try it on a throwaway entry (a write to the portal, so ask the owner
  first). If it does not work, merging the files is the way.
- **A worker that dies between storing and reading a page.** Today the queue reads
  a row with a cleaned image as "only OCR is left". With one copy the cleaned
  image is stored before OCR, so such a page must still be read fully. Write that
  test before removing the double copy.

## Open questions

- Does a director want one choice for sets and old scans, or two?
