# Upload a set where no page is approved

Status: done
Date: 2026-12-14

## Why

On a set where nobody has approved a page, **Last opp til Styreportalen** is greyed out. The reason is only in a tooltip, and the way forward is behind the arrow beside the button. An administrator who trusts the sorting and wants the voices up as they are sees a dead button (owner, 2026-12-14).

## What changes

- **The main button works with no approved page.** There is nothing approved to send, so a click offers the whole set: it says that no page is approved yet and asks whether to upload every voice with all its pages. A yes starts the same upload as **Last opp alle stemmer**. A no does nothing.
- **"All its pages" is each page once.** Both questions (this one and the one before **Last opp alle stemmer**) say that each page goes up in the version the set uses, and that older versions of a page stay in Notegruva. This is what the upload already does; the question now says so, so nobody expects every scan of a page in the archive.
- **Nothing else moves.** With at least one approved page the button sends the approved pages only, as today. The arrow and **Last opp alle stemmer** stay. The other conditions for an upload stay (processing done, a title, no open review question, no edited page waiting for **Analyser på nytt**).

## Out of scope

- The selection bar on the home page. With approved pages only, a ticked set with no approved page is still left out and named. Ticked sets can be a mix of reviewed and unreviewed ones, and one click should not send approved pages for some and every page for others.
- The server rule. An upload of approved pages only is still refused when there are none (`NOTHING_APPROVED`); the set's page just no longer asks for that.
- What **Last opp alle stemmer** sends. Its question only gains the note about versions.

## Decisions

- The click asks before it uploads, and the question says that no page is approved. Without it the same button would send checked pages on one set and unchecked pages on the next, with nothing to tell them apart (2026-12-14).
- The button keeps its label. A label that changes with the review state ("Last opp alle stemmer" here, "Last opp til Styreportalen" there) moves the main action around; the question carries the difference (2026-12-14).
- The questions say that "all the pages" does not mean every version of a page (owner, 2026-12-14, approving the proposal).

## Open questions

- None.
