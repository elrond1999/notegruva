# No set approval: pages are approved, sets are not

Status: proposed
Date: 2026-12-14

## Why

The owner (2026-12-14): "We can just say you approve individual voices and versions, and then you just upload that. There's no need for a specific approved thing on the entire note set."

Page review already decides what goes up: **Last opp til Styreportalen** sends only approved pages, and a voice with no approved page stays behind. The set's **Godkjenn** on top of that is a second sign-off for the same thing, an extra click before every upload, and a status (*Godkjent*) that says less than the page verdicts do.

## What changes

- **No Godkjenn or Fjern godkjenning on a set.** The button, the approver line and the `approveNoteSet` / `unapproveNoteSet` actions go away. Page verdicts (Enter, N, I) stay as they are.
- **Two stages from the page verdicts replace *Klar til godkjenning* and *Godkjent*:**
  - **Til gjennomgang**: processing is done, nothing is known to be missing, and some page in a voice (or in the score row) has no verdict yet.
  - **Klar til opplasting**: every such page has a verdict (approved, or marked for a new scan). Ignored pages do not count.
  - *Mangler stemmer* still comes before both, as now.
- **Upload needs no sign-off.** **Last opp til Styreportalen** is allowed once processing is done, the set has a title, no review question is open (*Trenger tilsyn*), no edited page waits for a re-read, and at least one page is approved. **Last opp alle stemmer** keeps its warning and confirm.
- **Approving a page after an upload sends the set back.** "The content" that makes a sync stale now also counts the newest page approval. So a set uploaded with half its pages approved, then reviewed further, shows *Til gjennomgang* or *Klar til opplasting* again, not *Publisert*, until it is uploaded again.
- **"Last opp alle godkjente" on the home page goes.** The owner chose to drop the feature rather than redefine it. **Godkjenn** in the selection bar goes too. Ticking sets and **Last opp til Styreportalen** in the selection bar stays: it is the same bulk run, started from a choice the member made, and it takes the ticked sets that are ready (processing done, a title, no open review question, at least one approved page).
- **The home page's sort and chips** follow the new stages: *Klar til opplasting* sorts where *Godkjent* did, *Til gjennomgang* where *Klar til godkjenning* did.
- **The batch email** uses the new stage names, and its line "which only need a sign-off" becomes "which only need a look".
- **`note_sets.approved_at` / `approved_by` are dropped.** Nothing reads them after this change.

## Out of scope

- Page review itself: the keys, the verdicts, one approved version per page, the review strip.
- What an upload sends (approved pages only, unless **Last opp alle stemmer**).
- The `web` CPU fix for page verdicts (PR 54, a bug fix of its own).
- Who may upload: still any member.

## Decisions

- Two stages from the page verdicts, *Til gjennomgang* and *Klar til opplasting* (owner, 2026-12-14, over one plain *Klar* stage and over keeping the old names with a derived *Godkjent*).
- Drop **Last opp alle godkjente** instead of making it "every set with new approved pages" (owner, 2026-12-14).
- A rescan mark counts as a verdict for *Klar til opplasting*: the reviewer has looked at the page and decided. The page still does not go up.
- The list pages need the review counts without loading every page, so the home page's per-set page query adds two aggregates: the number of pages in a voice or the score row that have no verdict, and the newest `page_approved_at`. No new column; the verdict action then writes one row and nothing else (keeps PR 54's fast path).
- Text gather (*Tap text to gather pages*) skipped sets that were approved; it now skips sets that are *Klar til opplasting*, the nearest thing to "a person said this set is right".

## Open questions

1. Keep the ticked-sets upload in the selection bar (my reading of "skip that feature"), or drop it with the home page button?
2. Should *Klar til opplasting* need every page approved instead (a rescan mark keeps the set in *Til gjennomgang*)? The proposal counts a rescan mark as a verdict, since the scanner list is where that page waits.
