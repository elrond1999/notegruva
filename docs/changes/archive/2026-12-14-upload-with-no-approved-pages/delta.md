# Delta: Upload a set where no page is approved

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched. Name the section by its heading. Write the text as it
will stand in the document.

## docs/use-cases.md

### Changed: Workflow → 5 (when synchronization is available)

Was:

> Synchronization is only available once processing is `done`, the set has a title, no review question is open (*Trenger tilsyn*), no edited page waits for **Analyser på nytt**, and at least one page is approved (**Last opp alle stemmer** needs no approved page).

Becomes:

> Synchronization is only available once processing is `done`, the set has a title, no review question is open (*Trenger tilsyn*), and no edited page waits for **Analyser på nytt**. No page has to be approved first.

### Changed: Workflow → 5 (*Only approved pages, unless the director asks for all*)

Was:

> The arrow beside the button holds **Last opp alle stemmer**: every voice with all its pages, approved or not (pages with no voice stay in Notegruva either way).

Becomes:

> The arrow beside the button holds **Last opp alle stemmer**: every voice with all its pages, approved or not. "All its pages" is each page once, in the version the set uses: older versions of a page stay in Notegruva, and so do pages with no voice. The question before the upload says so (decided 2026-12-14), so nobody expects every scan of a page in the archive.

Was:

> When no voice on the set has an approved page, the main button is disabled and says why; only the menu can upload.

Becomes:

> When no voice on the set has an approved page, there is nothing approved to send, so the main button offers the whole set: a click says that no page is approved yet and asks whether to upload every voice with all its pages (each in the version the set uses, as above). A yes starts the same upload as **Last opp alle stemmer** (decided 2026-12-14, after an administrator who trusted the sorting met a greyed-out button, with the reason in a tooltip and the way forward behind the arrow).

Was:

> **Last opp til Styreportalen** for ticked sets on the home page works the same way, with the same arrow; with approved pages only, a set where no voice has an approved page is not uploaded, and the home page names it.

Becomes:

> **Last opp til Styreportalen** for ticked sets on the home page works the same way, with the same arrow, except that it never sends unapproved pages by itself: with approved pages only, a set where no voice has an approved page is not uploaded, and the home page names it.
