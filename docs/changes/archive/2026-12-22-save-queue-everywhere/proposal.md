# One save queue for the whole app, that tries again

Status: done
Date: 2026-12-22

## Why

Saves run behind the screen on a set's page only, and only while that page is
open. A save that fails after the member went to another set fails without a
word. A save that meets a deploy or a slow server is undone, and the member has
to do it again, or the "gjør seg klar" splash covers the page they are
reviewing. In *Usorterte sider* every action locks the whole page until the
server answers.

## What changes

- **The queue belongs to the app, not to the set's page.** Saves, their
  indicator and their errors follow the member from page to page. An error
  names the set it is about and links to it.
- **A save that does not get through is tried again**, for up to two minutes:
  no answer, or an error from a server that is restarting. The page keeps
  showing the change, and the indicator says "Prøver igjen …". A save the
  server says no to is undone at once, as today.
- **Usorterte sider uses it.** Pages leave the list the moment they are placed,
  ignored or marked, and the next pages can be picked right away.
- **A save never brings up the splash.** Only opening a page does.
- **Steps that build on the changes wait for them.** A new analysis, a merge or
  an upload to the archive starts when the changes before it are saved.

## Out of scope

- Keeping unsaved changes after the tab is closed. Closing it still asks first.
- Working offline.
- **Kjør OCR på nytt**, **Sorter på nytt** and **Roter** in *Usorterte sider*:
  their answer is what the member waits for. They lock only their own pages.
- Image edits in the lightbox. Turning a page twice is not the same as turning
  it once, so an edit cannot be sent again. They work as before.

## Decisions

- The indicator stays next to the set's title on the set's page, where the
  owner put it on 2026-12-16. On other pages it shows in the top bar
  (2026-12-22).
- Each action that is tried again must be safe to run twice, instead of a
  table of finished requests (2026-12-22). Most already are: they set a value.
  A move treats a page that is already in its new place as moved, and for
  **Nytt notesett** the browser makes the new set's id, so a second try finds
  the set.
- A move is safe to run twice through one transaction and ids the browser picks
  (the new set, the new batch, the sets of a split), and not through locks: a
  second try waits on the first one's rows, is refused, and then finds its pages
  where it wanted them (2026-12-22).
- What is decided in the lightbox is saved at once, but the page behind takes it
  when the lightbox closes. It is covered until then, and drawing a set's page
  for each verdict is what used up the web machine on 2026-12-14 (2026-12-22).

## Open questions

None.
