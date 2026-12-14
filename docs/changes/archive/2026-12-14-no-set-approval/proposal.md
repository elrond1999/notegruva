# No set approval: pages are approved, sets are not

Status: done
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
- **`note_sets.approved_at` / `approved_by` are no longer read or written.** They are dropped from the database in a later release, once no machine runs code that still selects them.

## Out of scope

- Page review itself: the keys, the verdicts, one approved version per page, the review strip.
- What an upload sends (approved pages only, unless **Last opp alle stemmer**).
- The `web` CPU fix for page verdicts (PR 54, a bug fix of its own).
- Who may upload: still any member.

## Decisions

- Two stages from the page verdicts, *Til gjennomgang* and *Klar til opplasting* (owner, 2026-12-14, over one plain *Klar* stage and over keeping the old names with a derived *Godkjent*).
- Drop **Last opp alle godkjente** instead of making it "every set with new approved pages" (owner, 2026-12-14).
- A rescan mark counts as a verdict for *Klar til opplasting*: the reviewer has looked at the page and decided. The page still does not go up.
- The list pages need the review counts without loading every page, so the home page's per-set page query adds two aggregates: the number of pages that have no verdict, and the newest `page_approved_at`. No new column; the verdict action then writes one row and nothing else (keeps PR 54's fast path).
- Text gather (*Tap text to gather pages*) skipped sets that were approved; it now skips sets that are *Klar til opplasting*, the nearest thing to "a person said this set is right".
- Uploading ticked sets from the selection bar stays; only the home page's **Last opp alle godkjente** goes (owner, 2026-12-14, approving the proposal).
- A page marked **Trenger ny skann** counts as having a verdict for *Klar til opplasting* (owner, 2026-12-14, approving the proposal).
- Built (2026-12-14): every page counts toward review except the cover, the overview, older versions and ignored pages. A page with no voice counts too, since the list pages cannot cheaply tell which pages sit in a voice row; such a page waits for someone to place, approve or ignore it. This is a little wider than the delta's first wording ("a page in a voice or the score row"), which was changed to match.
- Built (2026-12-14): the music pass and the operator sort plan used to leave approved sets alone. The music pass now leaves *Klar til opplasting* sets alone, like text gather. The sort plan only refuses sets held by a sync: an operator plan is a person's choice, and there is no set sign-off left to undo.

## Open questions

None.
