# Clean up note sets that are in the archive

Status: proposed
Date: 2026-12-09

## Why

Storage is the cost that keeps growing: about 6.8 MB per page, and it never
shrinks. A busy band adds about 45 GB a month, and after two years storage is
half of what the band costs. Once a set is in Styreportalen, the band finds its
parts there, so the page images in Notegruva are mostly kept for nothing. The
band still wants to see how much Notegruva has done for it.

## What changes

- The `cleanup` flag (WorkOS metadata `cleanup: enabled`, set by the owner)
  only gives an organization access to the feature. A director then decides
  under *Innstillinger* → *Opprydding* whether it runs, and how long after a
  set's last upload: 30, 90, 180 or 365 days. It starts disabled, so nothing is
  deleted until a director has chosen it.
- Before choosing, the tab shows what it means: first that nothing stops
  working (the parts stay in Styreportalen, later pages can still go to the
  same entry), then what happens to a cleaned-up set (images deleted for good,
  cannot be opened in Notegruva, archive untouched, still counted), and for each choice of days how many sets and
  pages the next run would take, which ones, which published sets it leaves
  alone and why, and about how much storage cost that saves per month.
  Enabling it asks once more with the same numbers.
- When enabled, Notegruva cleans up a note set by itself once that time has
  passed since its last upload to the archive.
- Only a set that is fully in the archive is cleaned up: status *Publisert*,
  and no page arrived, moved or changed since the last upload. A set where some
  pages stayed in Notegruva (not approved, held back, no voice) is left alone,
  since those pages exist nowhere else.
- Cleaning up deletes every image of the set (the cleaned pages, previews,
  originals, and a source PDF that no other page uses) and its page rows. The
  set itself is kept as a small record, marked as cleaned up: title, credits,
  the link to the archive entry, how many pages and voices it had, and when it
  was cleaned up.
- A cleaned-up set is gone from the app's lists: the home page, search, the
  files view, the set picker. Opening its old address says it was cleaned up
  and links to the archive entry.
- It still counts: the home page shows a total at the top, such as
  "Digitalisert med Notegruva: 214 notesett · 9 800 sider", with cleaned-up sets
  included, and the *Kostnad* tab still lists it by name in the months it was
  worked on.
- While cleanup is enabled, a published set that will be cleaned up says so on
  its page: "Bildene slettes 12. mars 2027. Notesettet ligger i Styreportalen."
- Nothing stops working, and the tab says so first. Pages that arrive later
  for the same piece never join a cleaned-up set. They become a new set, and
  its upload finds the existing archive entry the usual way (same or near
  title). A new voice is added to the entry. A page for a voice the cleaned-up
  set already uploaded is uploaded as an extra file under that voice
  ("Horn 1 (tillegg)"), since the old pages it would be merged with are gone.

## Out of scope

- A cleanup button for one set, or keeping one set from being cleaned up.
- Deleting anything in Styreportalen.
- Getting the images back. Cleanup cannot be undone.

## Decisions

- Automatic only, no button (owner, 2026-12-09).
- The WorkOS flag grants access; each org configures whether and when it runs
  (owner, 2026-12-09). Choices 30, 90, 180 or 365 days, default 90 when a
  director enables it, starts disabled.
- The setting lives in our database (`org_cleanup_settings`), not in WorkOS
  metadata, since WorkOS metadata is what the owner controls and a director
  changes this one. Only directors can change it; it records when, not who
  (no member identity in logs, privacy-docs).
- Saving the setting deletes nothing by itself. The next daily run uses it,
  and the set pages show the new date right away, so a director who picks a
  shorter time sees which sets it reaches before they go.
- Keep a record and mark it cleaned up, rather than deleting the set, so the
  totals and the cost tab still count it (owner, 2026-12-09).
- Later pages make a normal new set (owner, 2026-12-09).
- A later page for a voice the cleaned-up set uploaded goes up as an extra file
  under the same voice, not dropped (owner, 2026-12-09). Without this, today's
  rule (never replace a voice with fewer pages) would leave the page out.
  Not yet checked live that Styreportalen accepts two files under one voice
  (`styreportalen-docs` lists several files per voice as unseen). The first
  build task checks it on a throwaway entry, with the owner's OK since it
  writes to the portal. If it does not work, this decision comes back to the
  owner before any code.
- The saving is shown as storage cost at list price without markup, the same
  basis as the *Kostnad* tab, for every org with the flag (also one without the
  `costs` flag). It is an estimate: per-page blob sizes are not stored, so it
  uses the org's average bytes per page.
- Page rows are deleted too, not only images: they hold OCR text, which can
  hold names (privacy-docs), and the record only needs counts.
- The cleanup runs in the existing sweep (the SFTP gateway's tick), at most
  once a day per machine, like the deletion of old originals.

## Open questions

None.
