# Notegruva — Use Cases

This document is the source of truth for **what the application does and why**. Code is a best-effort implementation of the goals described here. Read this before making changes; update it when a change alters intended behavior.

## Purpose

Any ensemble that performs from sheet music keeps its repertoire in an archive — increasingly a digital one (e.g. Styreportalen's *Notearkiv* module). But the music itself still arrives as paper: binders and folders of scanned parts accumulated over years. Getting that paper *into* the archive is the tedious part — every page has to be straightened, cropped, read, classified by instrument and voice, de-duplicated, named, and uploaded, one set at a time. A marching band is one such ensemble; the same problem applies to orchestras, concert/wind bands, choirs, music schools, and church music programs.

This application is the **digitalization and synchronization tool** that bridges that gap. Someone scans pages and uploads them; the system automatically processes, classifies, and organizes each page into clean, correctly-named parts, then **synchronizes the finished set to an external archive tool** — where the players actually find their music. Notegruva owns the *paper → digital → organized → synced* workflow (capture, clean, OCR, classify, dedupe, sync). It is **not** the long-term library or the player-facing reading experience; those live in the destination archive.

The current synchronization target is **Styreportalen** (the Tutti member portal), wired through a swappable destination connector. The destination is replaceable — the same workflow can feed a different archive by swapping the connector. See `docs/spec.md`, *Synchronization to an external archive*.

The public landing page is a separate static **marketing site** on the apex `notegruva.no` (so reading it never wakes the heavyweight app), while the app itself — sign-in and everything behind it — lives on `app.notegruva.no`. See `docs/spec.md` for the technical split.

## Actors

- **Music librarian** — scans sheet music, uploads it, reviews and corrects the system's automatic classifications, and synchronizes the finished set to the archive. The primary (and only direct) user. Whoever owns the archive in a given ensemble fills this role — a band director, an orchestra librarian, a choir conductor, a music-school teacher. Referred to as "the librarian" or "the director" throughout this document.
- **Players (section leaders, musicians, singers)** — find their parts in the **destination archive** after a set is synced, not in Notegruva itself. They are who the workflow ultimately serves, but they are not users of this tool.

## Guiding principle: never stop the work

The director works through a stack: page after page, set after set. Anything they do in that flow (a verdict on a page, turning or cropping an image, moving a page, fixing a voice) must feel instant, and must leave them where they were, ready for the next one. Notegruva never makes them wait for its own work and never takes the screen away from them in the middle of it.

When an action means more work for the system (reading a page again, analysing the set again), the action itself is saved at once and the extra work waits. The director gets a hint that something is left to do ("3 sider er endret", **Analyser på nytt**) and starts it when they are done, or it runs in the background. A hint may block a later step that needs the work (approving, synchronizing), but never the step the director is on.

A small change on a set (a verdict, a page's voice, a page moved or ignored, a rescan mark, the cover, a page's category, a voice removed or its pages moved to another voice) shows on the page the moment the director makes it, and is saved behind it. A new voice, or pages taken from an unsorted suggestion, show as soon as they are saved, without holding up anything else. Renaming a voice still waits for its check, since the check can come back with a question. The same holds in *Usorterte sider*: pages leave the list the moment they are placed, ignored or marked, and the next ones can be picked right away. **Sorter på nytt**, **Kjør OCR på nytt** and **Roter** there lock only their own pages, since their answer is what the director waits for. While anything is still being saved, a quiet **Lagrer …** with a spinner shows in the set's header, and in the top bar on other pages; nothing waits for it. A save that does not get through, because the network or the server is away for a moment, is tried again for up to two minutes, and the indicator says **Prøver igjen …**. If it still fails, or the server says no, the page goes back to how it was before that change and says what did not get saved. When the director has gone on to another page by then, the message names the set it is about and links to it. A step that builds on the changes, like a new analysis or an upload to the archive, starts when they are saved. The director can open another page or another set while saves are on their way; only closing the tab asks first.

A set that has been analyzed once can be reviewed at any time, also while it is analyzed again. The voices, the pages and the verdicts from the last analysis stay on screen and can be worked with, and the new result takes their place in one step when it is ready. An open page stays open. What a person did while the analysis ran is kept. A page that came to the set meanwhile shows under *Hele settet* and gets its place in the voice table with the new result. If the new analysis fails, the set keeps its last result and shows **Feilet**.

New features and changes are held to this. If a design makes the director wait or throws them out of what they were doing, it is the design that is wrong.

## Core concept: Note sets

A **note set** is a named collection of scanned sheet music pages that belong together — typically all the parts for one song or arrangement. It is the digital equivalent of a physical folder in the binder.

Each note set has:

- **Title** — the song name (e.g., "Stars and Stripes Forever"). Auto-extracted from OCR when possible, manually editable.
- **Credits** — who made this piece. Auto-extracted from cover/overview OCR, manually editable. Each is a list of names:
  - **Composer** — who wrote the music.
  - **Lyricist** — who wrote the words.
  - **Arranger** — who arranged this version.
  - **Recording artist** — original performer (e.g., "as recorded by Queen").
- **Files** — the individual scanned pages, each going through automatic processing.
- **Expected instruments**: the full list of instruments this arrangement calls for. Seeded from the overview page (the instrument list; the score when there is no list, see *Page types* → *Scores*) and then expanded with any additional voices the parser actually finds in scans: alternate transpositions (e.g. `Bb` tuba alongside a declared "Tuba") and any voices the overview omitted. The director sees one unified list; the "X missing" warning is still anchored to overview-declared voices so a publisher's stated instrumentation is validated even when extras are present.
  - **A sheet shared by several instruments is one voice.** Publishers print one part for several instruments and label it with all of them ("Trombones / Baritone BC / Bassoon", "Oboe-Bells", "1st Bb Cornet/Trumpet"). Notegruva files it as one voice named by that label, in the family of the first instrument named, and it is never the same voice as a plain "Trombone 1" in the same set. When the set has an instrument list, the list's lines for the instruments on the label count as found, so the trombone and the bassoon are not reported as missing. A list line that names two instruments ("C Flute-Piccolo") is one such voice too, and plain "Flute" pages land on it. A flex part that names its instruments ("3 in Eb: (2nd) Alto Saxophone / (1st) Eb Horn") is such a voice, named by the instruments.
- **Status** — where the set stands in the workflow, as one word. See *Status* below.

### Status

Every note set is at exactly one stage of the workflow, and the stage is what the director reads first: on the card, on the set's own page, in the files view, and as counts at the top of the home page ("2 behandles · 3 mangler stemmer · 4 til gjennomgang · 1 klar til opplasting · 12 publisert"). The stages, in order:

| # | Stage | Shown as | Meaning | What moves it on |
|---|-------|----------|---------|------------------|
| 1 | Collecting | **Samler sider** | The set has no pages yet, or pages are still arriving (a batch that is still open, an upload still in flight). | The last file lands. |
| 2 | Processing | **Behandles** | Pages are being straightened, read and sorted into voices. | The pipeline finishes. |
| 3 | Missing voices | **Mangler stemmer** | Processing is done, but the overview lists voices with no pages, or some voice looks like it is missing pages ("kan mangle sider"). | The director adds the pages or corrects the assignments. If the ensemble really has no third horn, the set can be uploaded as it is. |
| 4 | In review | **Til gjennomgang** | Processing is done and nothing is known to be missing, and some page has no verdict yet (see *Page review*; the cover, the overview, older versions and ignored pages do not count, a page with no voice does). A set without an overview page lands here too (there is nothing to check against), and says so: in the status line on cards and lists, and above the voice table on the set's own page. So does a set that holds only a score and no parts: its status line says "kun partitur". | A member gives every page a verdict. |
| 5 | Reviewed | **Klar til opplasting** | Every page has a verdict: approved, or marked for a new scan. The cover, the overview, older versions and ignored pages do not count. | The director uploads. |
| 6 | Uploading | **Laster opp** | The set is being pushed to the archive right now, or waits its turn to be. | The sync finishes. |
| 7 | Complete | **Publisert** | The set is in the archive, and the archive has every page. | Nothing, unless new pages arrive. |

Alongside these, **Feilet** marks a set whose processing failed; it is not a stage but a stop, and the set's page offers the re-run. While a set is processing, its menu also offers **Avbryt behandling**: a run that hangs or is not wanted stops, pages that already had a result keep it, the rest are marked failed, and the set shows **Feilet** so the director can run it again.

While a set is *Behandles* it is at one of four steps: **Leser sidene**, **Ser etter like sider**, **Finner stemmene**, **Lagrer**. Every place that says how far a set has come uses these words: the set's own page, the list behind the pill in the top bar, the set's row on the home page, and the tooltip on the status badge. A step never has two names, and a page never says the same status twice.

Three rules keep the status honest:

- **An uploading set is left alone.** From the moment a set is queued for the archive until the sync ends (done, failed, or **Avbryt**), nothing changes it: no edits, approvals, page moves, merges, deletes or re-runs, and the ingestion pipeline adds no pages to it and does not analyze it. Otherwise the archive could get a set that no longer matches what was approved. Pages that arrive for it in a batch become a set of their own in *Trenger tilsyn*, next to it, to be moved in once the upload is done. To change the set now, the director stops the upload with **Avbryt**.

- **New pages and new approvals send a set back.** A sync stands for the pages the set had, and the pages that were approved, at the time. When pages arrive later (sorted in from a batch, moved in by a review decision, or dropped straight onto the set), the set is processed again and comes back as *Mangler stemmer* or *Til gjennomgang*. When a member approves more pages after an upload, the set shows *Til gjennomgang* or *Klar til opplasting* again until it is uploaded again. Nobody has to remember to reset anything.
- **Pages are approved, sets are not.** A member approves pages one at a time (*Page review*), and the upload sends the approved ones. There is no sign-off on the whole set. Any member can review, and any member can upload a set to the archive (with the ensemble's stored archive login, or their own when none is stored), from *Mangler stemmer* too.

- **Pages with no voice are a warning, not a stage.** A page the analysis could not place (a page lying sideways, a label it could not read, a flex part) waits under *Ukategorisert* on the set's page. A part name the scanner cut at the left edge is still placed when exactly one voice of the set fits what is left ("LARINET 3" is Clarinet 3); when too little is left to tell, the page waits. The back of a sheet often prints neither the title nor the part. It gets the part on the front of its sheet when the whole file was scanned that way, with the title on one side of every sheet. If one sheet in the file breaks that pattern, the backs wait. Two scans of the same unplaced page show as one page with two versions, not as two pages. The set still reaches *Til gjennomgang* when no voice is missing, and it can still be uploaded. But wherever the status is shown (the card, the set's page, the files view, the batch email) a warning says how many such pages there are: "5 ukategorisert". It goes away when the pages get a voice, are marked as cover or overview, or are ignored.

Sets in *Trenger tilsyn* (UC-7) keep their status underneath, but cannot be uploaded until the director has said where the pages belong.

## Page types

The system classifies each scanned page into one of four categories:

- **Cover**: a title page or front cover. The first cover page becomes the note set's thumbnail.
- **Overview** (*Oversikt*): the instrument list: the page that lists the parts the arrangement comes with, often with how many copies of each ("4 - Bb Trumpet 1"). It tells Notegruva which voices the set should have. The info sheet of a flex series ("Flex-7") is an overview too, but no such list: its chart says which instruments may play each numbered part, not which sheets the set holds. No voice is missing because of it, and the name of the series is never the name of a song.
- **Score** (*Partitur*): a page of the full score, the conductor's music: every instrument on its own staff, its name at the start of the staff. Notegruva tells it from an instrument list by how the names sit on the page (a score's names stand a staff apart down the left margin, also when they are printed on their side; a list's are packed line under line, under a heading like "Instrumentation"). Notegruva reads text in every direction on a page, so a name printed sideways or upside down is read too. The score of a flex arrangement prints part numbers at its staves ("1 in C", "2.", "PART 3") instead of instruments, and counts as a score too. A score page is never cut in two as if it held two parts. See *Scores* below.
- **Instrument**: an individual part page. Each is assigned an instrument name, key, and voice number. A solo part ("Solo Clarinet Bb") is its own voice, *solo*, kept apart from the 1st part of the same instrument: solo arrangements print both. A junior part ("Junior Flute"), an easier version some publishers print beside the ordinary parts, is its own voice too, *junior*.

Classification is automatic (from OCR analysis) but the director can override any assignment manually (**Merk som oversikt**, **Merk som partitur**, **Merk som forside** in the page's menu). Manual overrides are preserved when the pipeline re-runs.

### Scores

Sometimes a band has only the score of a piece, no parts, and scans its pages one by one. Sometimes the score comes with the parts. Either way Notegruva knows a score page as one (decided with the owner 2026-11-17):

- **On the set's page** the score is one row at the top of the voice table, **Partitur**, under *Dirigent*, with its pages in scan order. It is reviewed like a voice (its pages count in "N av M sider godkjent") and can be marked for a new scan, but it is never "missing".
- **The voice list** comes from the instrument list when the set has one. A score names its staves more loosely ("Fls.", one staff for "Clarinet 2, 3"), so it gives the voice list only when there is no instrument list.
- **A set with only a score** is complete as it is: no voice is reported missing, the empty voice rows are not shown, and the status is *Til gjennomgang* (or *Klar til opplasting* once its pages are reviewed) with "kun partitur". In Styreportalen its entry is not marked *Komplett*, since the parts are not there.
- **In the archive** the score is one file, *Partitur*, under *Dirigent / Partitur*, with its pages in scan order as on the set's page. It is uploaded whether or not the set has its parts.
- **A score scanned twice** shows each page once: the second scan of a page is kept as an older version of it, as for a part, so the *Partitur* row and the archive file hold every page one time. A scan cropped very differently from the first is not seen as the same page and shows twice; the director marks one **Ignorer**.

### Flex sets

Flexible music is printed for bands of any size. It has numbered parts, and each part comes as a sheet for many instruments ("Part 3 in F: Horn"). The band needs every number played, not every sheet.

- **A voice is an instrument and its part.** "F Horn, Part 3" and "F Horn, Part 4" are two voices. The beginners' sheet ("Super Part") and "Soloist 1" and "Soloist 2" are parts of their own too. A sheet that prints "Aspirant Solo 2 in Eb" is Soloist 2 in Eb.
- **On the set's page** the voice table is grouped by part ("Part 1", "Part 2", ...) instead of by instrument family, with Super Part and the soloists last and voices with no part after them.
- **What is missing** is a part, not an instrument: a part number with no sheet at all shows as "Part 5: Mangler", and the set is *Mangler stemmer*. One sheet is enough. How many parts there are comes from the score, the info sheet of the series, or the highest number found. Super Part and soloists are never missing. When the set has an instrument list, the list decides instead, as for any set.
- **In the archive** a sheet goes under its part and key, "Part 4 in F", with the instrument in the file name: "Part 4 in F (Horn)". These voices are shared by all flex sets. A sheet with no part (percussion) goes under its instrument.

### Song books

A song book is a set where each part page holds several short songs, each under a numbered heading ("5. Stille Nacht", "17. We Wish You A Merry Christmas"). "18 Christmas Songs" is one: 18 songs on 11 pages for every part. A suite that numbers its movements the same way ("2. Andante") is read the same way.

- **The pages of a voice follow the song numbers.** A song book prints no page numbers, every page starts a new song with its own title and arranger, and the only numbers in the music are tempo marks. So the usual signs of page order say nothing. The song number is what a musician turns to, and the page with the lowest song number comes first. A printed page number still wins where there is one.
- **A voice that lacks songs says so.** Every voice of a song book holds the same songs. When a voice does not have a song the other voices have, its row says which: "kan mangle sang 1 til 16". Notegruva says it when two or more songs in a row are gone, or when the one song gone starts a page in the other voices. A single number gone from the middle of a page is taken as a heading that was not read. The score is not checked this way. A part that leaves out a song it rests in gets the warning too, and can be uploaded as it is.

## Workflow

### 1. Upload files on the home page

The director does not have to create a note set first. The home page's primary action is **Last opp filer**, which goes to the *Filer* page: that is where the file picker is, and where every upload shows up file by file. Dropping scanned images or PDFs anywhere on the home page uploads them right there. Either way Notegruva works out where the pages belong: it reads the title on them, groups files of the same song together, and adds pages to the matching note set if that song already exists. Files whose title matches more than one existing set, or nearly matches one, become note sets marked **Trenger tilsyn** (needs attention), shown at the top of the home page, where the director decides: keep it as a new note set, or say which note set it belongs to. Pages with no readable title at all do not become a note set: they wait in the staging area, **Usorterte sider**, where the director can place them, until a later scan makes them sortable. See *UC-7*.

So the home page shows finished note sets, plus a short list of anything that needs a decision. The same sorting happens for scans that arrive from a printer over SFTP and for email. While files arrive or are sorted, the pill in the top bar says so (see *5* → *What runs is visible on every page*); what a batch became is under **Filer**. An empty set to fill by hand is **Nytt tomt notesett**, behind the **⋯** next to **Last opp filer**, since it is rarely needed.

Every card shows the set's **status** (see *Core concept: Note sets* → *Status*): **Samler sider**, **Behandles**, **Mangler stemmer**, **Til gjennomgang**, **Klar til opplasting**, **Laster opp**, **Publisert**, or **Feilet** when processing failed. On top of that a **Ny** or **Nye sider** marker sits on a set that arrived through a batch (or got pages from one) that nobody in the organization has opened since. Opening the set clears the marker; inside the set, the pages that arrived since someone last looked carry the same **Ny** chip. While a batch is still arriving, its card shows how many pages are processed and a **Sorter nå** button for a director who knows the scanning is finished and does not want to wait for the quiet time.

**Filer** in the top bar is where the director looks at what came in, file for file (its second tab, *Innleveringer*; the first, opened by default, is *Usorterte sider*, see *UC-7*): each batch with when and where it came from, each uploaded file with its pages (processed, failed, with a retry) and the note set every page ended up in, and the sets the batch produced with their state and the review decisions right there. It is the answer to "I scanned a stack, where is it?".

The top bar is short (owner, 2026-11-28): the brand and its rotating facts, the activity pill while something runs, **Filer**, the cog for *Innstillinger*, and the user icon. *Innstillinger* is about the organization; the user icon is about the person. Its menu shows who is signed in and in which organization, **Min profil**, **Invitasjoner** (with how many are waiting, when any are), **Bytt organisasjon** for someone in more than one, and **Logg ut**. See *UC-7b*. Before an organization is chosen (the picker, the demo offer) there is no *Innstillinger*, and the user icon's menu holds only the email and **Logg ut**: the picker on the page does the switching, and pending invitations are listed on the page itself.

A note set can still be created empty with a secondary button, and a drop on an open note set's own page goes straight into that set, with no sorting: there, the director has already said where the pages belong.

### 2. Upload files

Whether dropped on the home page or on a note set's page:

- **Images** (PNG, JPG, WebP, TIFF, BMP) become one file each — except when an image contains multiple voices stacked vertically on a single sheet (a publisher layout where, e.g., the Flute part fills the top half and the Oboe part fills the bottom half). The system detects this layout, slices the scan at the white valley between sections, and stores each slice as its own file so each voice flows through the rest of the pipeline independently.
- **PDFs** are split into individual pages automatically. Each page becomes a separate file.

While bytes are still being sent, a progress bar shows the upload advancing from 0% to 100% across the whole batch (so a slow connection or a large multi-hundred-page PDF gives clear feedback). It disappears once every file has reached the server, handing off to the per-file processing animation.

Upload triggers the processing pipeline immediately. The director can keep adding files while processing runs in the background.

There is a second way in: **email**. Every organization has one unique inbound address (`noter+<token>@post.notegruva.no`, shown under *Innstillinger*). The attachments of a message are sorted exactly like a drop on the home page; the subject helps name pages where no title can be read. This is the path for a scanner that can email its output, and for a director who photographs pages on their phone and forwards them from the couch. See *UC-2c*.

There is a third way in: **SFTP, straight from the printer**. Most office printers can "scan to SFTP": they log in to a file server and upload each scan job as a file. Each organization gets its own SFTP login (shown under *Innstillinger*), the director types it into the printer once, and from then on scanning a stack of music at the printer is the whole job. No USB stick, no laptop. Like a drop on the home page, one SFTP batch can hold many songs: the system reads the pages, works out which files belong to the same song, and builds or extends one note set per song. When everything is processed, every member of the organization gets an email listing the sets with their status. See *UC-2d*.

Every page is cleaned on its way in, however it arrived, so for **7 days after processing** the page keeps its original: **Vis original** in the page's menu in the lightbox shows it exactly as it arrived, to check what cleanup did. After that it is deleted and the menu choice disappears. The cleaned page is what stays.

While a set is processed for the first time, the detail page hides the metadata section (cover, title, composer, arranger …), since it is empty or half-filled until the pipeline writes it. The metadata section and the voice table show once processing finishes, and stay from then on, also while the set is analyzed again. While files are still being sent from the browser, the upload's own progress takes that space. From then on the status line alone says how far the set has come: the badge *Behandles*, the step it is on, "Steg 3 av 4", and a thin bar below. While the pages are read it also counts them ("Leser sidene, 34 av 36"). The pages follow right under it, so the director can look at them while the rest runs. **Last opp til Styreportalen** is not shown until processing has finished the first time. While the set is analyzed again it stays in its place, disabled.

### 3. Automatic processing

Each uploaded file goes through the **file pipeline** (per-file, concurrent):

1. **Orient** — detect and correct rotation (0/90/180/270) and skew
2. **Clean** — crop to content and remove bleed artifacts. On faint scans with clear staff patterns, darken the music, straighten bowed lines and correct perspective where the staff margins support it. Preserve marks near the edges.
3. **Extract** — OCR the cleaned image, detect musical symbols

Once all files in a note set are processed, the **note-set pipeline** runs (sequential):

4. **Deduplicate** — find and flag duplicate pages using perceptual hashing and text similarity
5. **Analyze** — classify each page (cover/overview/instrument), extract title, arranger, and instrument assignments
6. **Store** — finalize the note set's metadata and mark it as done

### 4. Review and organize

The note set detail page shows a gallery of all pages. The director can:

- See the cleaned version of each page (with the raw scan accessible too)
- See which pages are still processing, which are done, which failed
- See the auto-detected page category and instrument assignment for each page
- Override any automatic classification manually
- Edit the note set's title and arranger (auto-saves). What the director typed is kept when the set is analyzed again
- Delete or re-upload individual pages
- See which pages were flagged as duplicates, and choose which version to prefer
- Move pages that belong to another song to a new or an existing note set (see *UC-6b*)
- Mark a voice, or a single page of it, as needing a new scan (see *Rescans* below)
- Approve each page on its own, once (see *Page review* below)

At the top of the page the status line says where the set stands and what is still missing ("Mangler stemmer: mangler Tuba, Horn 2", "Til gjennomgang: 14 av 14 stemmer"), and warns when pages have no voice ("5 ukategorisert"). It stays one line: the details live on the voices.

**The voice table.** The voices are a table, one row per voice, grouped by instrument family: the voice's name, its status ("Mangler", "Trenger ny skann: side 2", "kan mangle sider", "kan mangle sang 1 til 16", "Ikke gjennomgått", "1 av 3 sider godkjent", "✓ Godkjent"), its pages as small thumbnails, and the scanner button. Every status sits on the voice it is about, so the page does not repeat it in a banner or a long list at the top. Above the table a row of chips counts the work by kind: **Alle**, **Mangler**, **Kan mangle sider**, **Trenger ny skann**, **Ikke gjennomgått** and **Godkjent**, each with how many voices it holds. One click narrows the table to those voices (a voice can be in more than one), and clicking the open chip again shows them all. A chip with nothing in it is left out. To the right of the chips: how far the page review of the voices has come ("9 av 116 sider godkjent", counting only pages that sit in a voice or in the score row, so the overview, the cover and pages with no voice are left out) and the **Oversikt** button that opens the overview pages (the score, when the set has no instrument list). The score's pages are the table's first row, **Partitur** (see *Scores*). The bar looks the same whether or not the set has an overview page: a set with none shows an orange warning where the **Oversikt** button would be ("⚠ Ingen oversiktsside"). Hovering it explains what an overview page is, that Notegruva uses it to check that no voice is missing, and that the list is otherwise only the voices found on the pages. That warning is said only there on the set's page, not also in the status line, so the director looks in one place for whether the voice list is complete. A missing voice's row has no pages. Nothing in the table can be dragged: a click on a page opens it full size, and a page gets or changes its voice with **Velg stemme** (see *UC-6*).

### Rescans

Looking a set over, the director often finds a voice that is readable but not good enough: a skewed page, a dark scan, a cut-off edge. Rather than remember it, they mark it. Each voice row has a small scanner button; clicking it marks every page of the voice **Trenger ny skann**, and the row then says which ("Trenger ny skann: alle sider"). When only one sheet is bad, the director opens it large and marks just that page (**Trenger ny skann** under the image, or the **N** key, see *Page review*); the row then says "Trenger ny skann: side 2". The × on the row's badge clears the voice. The marked pages get an orange frame, the **Trenger ny skann** chip above the table counts the voices, and the status line names them while there are three or fewer ("Trenger ny skann: Horn 2, Tuba"), else gives the number ("24 stemmer trenger ny skann").

A mark is a note for whoever stands at the scanner, not a gate: the set can still be uploaded (the marked page stays in Notegruva). It is allowed while a set uploads too, since it changes nothing the archive gets. The mark is on the page, not on one scan of it: when a page has older versions (duplicates) and none of them is good enough, **N** on any version marks the page. The mark sits on the version the set uses, every version shows it, and it drops a "use this version" picked in the same sitting. Older versions never count on their own.

**The list for the scanner.** *Trenger ny skann* (`/ny-skann`, linked from the home page as **Ny skann** next to **Last opp filer**, with the number of marked pages, shown only while something waits) lists every marked voice across the organization's sets, grouped by set: the voice, how much of it to scan ("1 av 3 sider", "Alle 2 sider"), who marked it and when, and the marked pages small. **Fjern merket** takes a voice off by hand.

**The mark settles itself.** The new scan is sent in as usual. When it lands in the set and is recognized as the same page, the new scan wins over the marked one and over its older versions: the marked page becomes its older version, the new one takes its place in the voice (and any voice a person set by hand), and the mark is gone from the row, the status line and the list. This happens once: a voice or a place a person gives the new scan afterwards stays, also when the set is analyzed again. If the new scan is not recognized, the director prefers it in the lightbox as in *UC-5*, with the same result.

### The scanning guide

Most of what goes wrong with a set goes wrong at the scanner, before Notegruva sees a page. So the app says how to scan, in one place: **Innstillinger → Skanning**, open to every member. An organization with no note sets yet sees the same guide on the home page, under "Ingen notesett ennå", since that is when it is needed most. The SFTP tab and an empty note set link to it.

The guide says three things:

- **The scanner settings**: A3 as the format (smaller formats cut the page, see below), 400 DPI, and PDF as the file type (images work too).
- **Tips**:
  - A voice printed across two pages can be a little larger than A3. Cut the sheet down the middle and scan each half on its own. That works as long as each half has something that says which voice it is, such as a header or a footer.
  - Scan the overview page (the page listing every voice) when there is one. It is what tells Notegruva which voices the set should have.
  - The front page is optional. It becomes the set's picture and follows the set to Styreportalen, which makes the set easier to recognize and keep in order later.
- **What the director does not have to think about**: pages upside down or askew, empty space around the music, and several songs scanned in a row.

### Scans cut off by the scanner

Sheet music is often larger than A4 or Letter. When the scanner is set to too small a format it cuts whatever sticks out: a title and part name on one sheet, a whole staff on the next. Nothing Notegruva does afterwards can bring that back, and pages with no title or part name also get sorted and named badly. So the director needs to know while they may still be standing at the scanner, not when they review the set.

Every page is checked as it comes in. When at least three pages are cut on the same edge of the scan, and they are a good share of the pages so far, of the session or of one file of it, **every member of the organization and hei@notegruva.no get an email within minutes**: which file it is, what is wrong and what to do (**Velg A3 som skanneformat**, scan again). The pages keep being processed. The usual email when the session is sorted says it again at the top, with the number of pages, and so do *Filer*, *Usorterte sider* and the set's page. On the set's page **Merk N sider for ny skann** puts them on the scanner's list (*Rescans*) in one click; nothing is marked until someone says so, since a mark is a person's verdict.

A page counts as cut only when its print starts right where the scanner's own white border ends, about 3 mm from the edge of the scan. A page that is printed close to its edge, but whole, is not marked. One sheet still proves little: a cover printed to its edge or a sheet fed askew looks the same. So a single page only gets a small **Avskåret?** on its thumbnail, a question to answer with **Vis original**. Pages from before the check existed (2026-11-05) are not marked until an operator runs the backfill on their set (`apps/web/scripts/backfill-scan-cut.mts`).

When the same page is scanned again in the right format, the set shows the new scan, not the cut one, even when the cut one came first. The cut scan stays one of the page's versions.

The same holds for a copy that was cut before it was scanned: a photocopy whose edge cut through the part name or the title. The scanner sees nothing wrong, but when another copy of the page reads the same lines whole ("Highlights from Grease" where the cut copy reads "hlights from Grease"), the set shows the whole copy. A version a member picked always stays the one shown.

The same holds for pencil. Players write on their parts (fingerings, breath marks, circled bars), and a band often has a clean copy of a part beside one that was written on. When two copies of a page are found and only one has pencil marks, the set shows the clean one, and that is the one sent to the archive. The written-on copy stays one of the page's versions. A copy that lacks part of the page (cut by the scanner or before it was scanned) still loses to a whole one with pencil, and a version a member picked always stays the one shown.

### Page review

Pages are approved one at a time, and the upload sends the approved ones. A member judges each page on its own, once, and never has to look at it again. Clicking a page opens it large, **one page at a time**; the arrows on either side (or ← →) move to the previous and next page, across voices, and the strip at the bottom shows where they are. **W A S D** work like the arrow keys, so the left hand can move while the right one gives the verdict: **A** and **D** turn the page, **W** and **S** step through a page's versions. The strip holds every page of the set wherever the page was opened from: cover, overview, the voices, pages in no voice, and ignored pages (faded, at their place in their voice).

Under the page are three verdicts, each with its key printed on the button:

| Verdict | Key | Means |
|---------|-----|-------|
| **Godkjenn** | **Enter** | The page is good. |
| **Trenger ny skann** | **N** | The page goes back to the scanner (see *Rescans*). |
| **Ignorer side** | **I** | This one scan is not part of the set (blank, a stray sheet, a bad version). |

The voice the page is filed under stands right above the page's top left corner, because that is where a part prints its own name: the reviewer checks one against the other without moving their eyes across the screen. On a big screen the name starts at the page's left edge, whatever the page's shape. A small arrowhead in the margin beside the page points at the line where the page prints its part's name, so the reviewer does not have to search for it: on page 2 of a part the name is small, and some parts print it on the right. When the page is filed under one voice and prints the name of another, the arrowhead points at the name it prints. A page whose name could not be placed has no arrowhead.

A page has at most one verdict: giving one replaces the other. The verdict shows at once above the page ("Godkjent" in green, "Trenger ny skann" in orange, "Ignorert" in grey, or "Ikke vurdert"), with the page framed in the same colour. On a big screen it is always at the same spot, the top right corner of the frame around the page, whatever the voice is called and whatever shape the page has. A verdict never moves the lightbox: the page stays on screen, so the reviewer sees the verdict land, can take it back, and goes to the next page by hand (→ or **D**). When the verdict was the last one missing, a green pill in the top left corner says "Alle sider er vurdert" for a couple of seconds. A thin strip along the top edge of the page view shows how far the review has come: green for the share of the set's pages that are approved, orange for those waiting for a new scan (ignored pages do not count). It takes no room from the page, so a reviewer on a phone always knows how much is left. **I** on a page with several versions takes out only the version on screen: when the set was using it, the next version takes its place in the voice and the page stays in the set (↓ or **S** shows it). The page leaves the set only when every version is ignored. A member's decision stays: running the analysis again, or adding pages to the set, keeps an approved version as the one the set uses, does not bring an ignored page back, and it does not ignore again a blank page the member included. Only blank pages the system ignored by itself are looked at again. Taking the mark off brings a version back as an older version (unless no other version is left in use). **Enter**, **N** and **I** pressed again take their mark off (an approval can also be taken back with **Fjern godkjenning** under **Flere handlinger**). On an older version of a page (a duplicate), **Enter** also makes that version the one the set uses, and **Enter** again undoes both. **A page has one approved version.** Approving a version takes the approval and the *Trenger ny skann* mark off the page's other versions, which then read "Ikke vurdert"; an ignored version stays ignored. Only the version the set uses can show as approved, so picking another version without approving it leaves the page with no verdict. For the same reason a page loses its approval when a new scan takes its place. Editing the image (**Rediger bilde**, also under **Flere handlinger**) takes the page's approval away, since what was approved has changed.

**Recover missing scanner text.** Open the page and choose **Kjør på nytt → OCR + Analyse**, or choose **Kjør OCR + analyse på nytt** for the whole set. An intact PDF page with separate scanner masks can be rebuilt from the stored source without uploading it again. The page keeps its identity. A split slice, an image with pending edits or a missing source uses the usual raw scan instead. The raw action can discard image edits. To read a crop or rotation you just saved, use **Analyser på nytt**.

Saving an image edit (turning or cropping a page) only stores the new image. It does not read the page again and does not start a new analysis of the set, so the save is fast and the director can fix page after page without being interrupted (see *Guiding principle: never stop the work*). The page shows its new image at once. The set's page then shows a notice with the number of edited pages ("3 sider er endret") and the button **Analyser på nytt**, which the director clicks when done. That re-run first reads the edited pages again, then analyses the set. Until then the text read from the page, the voices and the duplicates are the ones from before the edits, and the set can not be approved or synchronized.
Saving an image edit (turning or cropping a page) only stores the new image. It does not read the page again and does not start a new analysis of the set, so the save is fast and the director can fix page after page without being interrupted (see *Guiding principle: never stop the work*). The page shows its new image at once. The set's page then shows a notice with the number of edited pages ("3 sider er endret") and the button **Analyser på nytt**, which the director clicks when done. That re-run first reads the edited pages again, then analyses the set. Until then the text read from the page, the voices and the duplicates are the ones from before the edits, and the set can not be synchronized.

On the set's page the verdicts show on every page: approved pages have a green frame, pages for the scanner an orange one, and pages nobody has looked at stay plain (the large thumbnails under *Hele settet* also say **✓ Godkjent** or **Ny skann** on the page). A voice whose pages are all approved says **✓ Godkjent** in its row, and the bar above the voice table counts the progress over the voices' pages ("12 av 30 sider godkjent"), so it is full when every voice is approved. Page approvals decide what goes up: **Last opp til Styreportalen** sends only the approved pages (see *5. Synchronize to the archive*). When every page has a verdict, the set is *Klar til opplasting*.

**On a phone or tablet** the same review works with the fingers. Swiping left or right moves to the next or previous page, with the neighbouring page following the finger; swiping up or down moves between a page's versions (nothing happens on a page with one version). Pinching zooms in on the notes and double tap zooms in on the tapped spot and back out, so a director can check a bar on a phone; one finger then moves around the zoomed page, and a swipe only turns the page again once it is zoomed back out. The three verdicts are large buttons at the bottom, in reach of a thumb, without the keys printed on them, and the strip of pages above them scrolls under a finger. They are ordered for a right thumb, since most reviewers are right-handed: **Godkjenn**, the verdict given most, is the widest button and sits at the far right, with **Ny skann** and **Ignorer** to its left and the **⋯** menu at the far left, where a rare action belongs. On a phone held sideways the buttons sit beside the page in the same order from top to bottom, so **Godkjenn** is at the bottom, and the strip is gone. The back gesture or back button closes the page view and stays on the set's page, instead of leaving it. A page with no voice has a wide **Velg stemme** button right above the verdicts, and the **⋯** menu has **Flytt til annen stemme…** for a page that is on one. Both open the list of voices as a sheet over the lower part of the screen, with the top of the page still showing above it (see *UC-6*). A finger on the page only swipes and zooms: it can never move the page to another voice.

### Download a copy

A member chooses **Last ned** on a note set. They can print the whole set as one PDF, download one part as a PDF or get a ZIP with one PDF per part. The dialogue shows the available parts, page counts and how many active pages are still unavailable. It explains that every finished page is included, also pages nobody has approved yet. Ignored pages and copies are omitted.

The member can keep reviewing while the file is prepared. A failed export can be retried. Downloading leaves the set, its page verdicts and the external archive unchanged.

### 5. Synchronize to the archive

Once a set is processed and its pages reviewed, the director synchronizes it to the external archive tool (the score goes up as one file under *Dirigent / Partitur*, each voice as one file; the cover and the instrument list stay in Notegruva, since *Dirigent / Partitur* is only for score pages and the archive has no place for a cover image yet). The system signs in to the destination (a stored, reusable session, captured once: the director types their archive email and password into Notegruva, which signs in for them; logins that need a phone or another provider are not supported). With **Husk passordet** ticked (the default), Notegruva saves the password encrypted with WorkOS, outside its own database, and signs in again by itself when the session expires, so the director is not asked again before each sync. If the archive rejects the saved password (it was changed), Notegruva forgets it and asks once. The director sees the saved login under *Innstillinger* → *Styreportalen* and can delete it there (**Glem passordet**)., creates the entry, uploads the cleaned parts with their extracted metadata (title, credits, instrument/voice per page), and records the resulting external link and timestamp on the note set. From then on, the synced parts are what section leaders and musicians find in the archive.

**A voice's file reads in the order the set's page shows.** Each voice goes up as one file with its pages in the order of the voice table (see the spec, *Page order within a voice*), not in the order they came out of the scanner: a stack fed with the back sides first reads right on the set's page, and so it reads right in the archive. What a member reviewed is what the musicians open (decided 2026-12-15; until then the file followed scan order). The score's pages are in scan order, as its row on the set's page shows them.

The archive only accepts parts tagged with a voice from the ensemble's own voice list. Before uploading, the system checks that list and shows the voices the set has but the archive lacks ("Clarinet 4", "Horn in F 3"), named the way the ensemble already names its voices. **A voice name is never taken from the text printed on a page**, because that fills the ensemble's list with voices used by one song ("FLUTE 3/PICCOLO", "DUET for Eb INSTRUMENTS"). A sheet shared by several instruments goes under the voice of each instrument ("Cornet 1" and "Trumpet 1"). A sheet of a flex set goes under its part and key, "Part 3 in Eb", whether or not it names an instrument (decided 2026-12-11): the band hands out parts, and who plays them changes. The instrument is in the file name. A part that has no instrument and that Notegruva named from the page by itself ("Bass Line Reinforcement") goes under one shared voice, **Annet**, and keeps its own name as the file name. A name a person chose is respected: a voice made with **Ny stemme** becomes a voice of that name in the archive, and a voice renamed on the set's page is uploaded with the new name as its file name. The director unticks any that should not be created and confirms; the rest are added to the archive's voice list before the upload. A voice that is unticked, or that the archive refuses to create (for example because the signed-in user lacks admin rights there), is left out of the upload, and the set's page says so under the sync result.

Synchronization is only available once processing is `done`, the set has a title, no review question is open (*Trenger tilsyn*), and no edited page waits for **Analyser på nytt**. No page has to be approved first. Re-syncing a set that was already pushed sends only the difference: the archive entry is kept, voices that were not uploaded before are added, and a voice whose pages changed since (a better scan preferred over the old one, a page rotated or cropped, a page added, removed or moved, or a page order that is no longer the one the set's page shows) is uploaded again and replaces its old file. Unchanged voices are left alone, and a voice that was uploaded but no longer exists in the set is never deleted from the archive. Before a re-sync the set's page says what will be sent. It names each voice whose file in the archive is replaced, with what changed in it ("Dette erstattes i Styreportalen: Klarinett 2: samme sider i ny rekkefølge (side 1 og 2 har byttet plass). Trompet 1: side 2 er endret, side 4 er ny."), names the new voices ("Nye stemmer: Horn 3") and counts the rest ("22 stemmer er uendret og blir liggende"). Voices with the same reason share a line, so a set where many voices only changed order stays short. A page number is the page's place in the voice as the set's page shows it. What it can say depends on when the file went up: "same pages, new order" and "new file name" are known for every file; which page was edited, swapped for another scan, added or taken out is known for a file uploaded since December 2026, when the upload began to record each page. For an older file it says how many pages the file has now and had before, or "en eller flere sider er endret". With nothing changed it says so, sends nothing, and the set counts as published again. Title and credits are written only when the entry is created; later edits to them are made in the archive.

**Only approved pages, unless the director asks for all.** A set can be uploaded while page review is still going on, for example when a member checked most of it. **Last opp til Styreportalen** sends each voice (and the score) with only its approved pages: a page nobody approved, or one marked for a new scan, stays in Notegruva, so nothing nobody checked goes up by accident. A voice with no approved page is held back. So a leftover page in a voice (an old scan that a rescan did not replace) never holds back the voice's good pages (decided 2026-12-02, after a set where 10 voices stayed out because of one such page each; before that a voice went up only when every page was approved). One limit: a voice already in the archive is never replaced by a version with fewer pages. It is held back and its file stays, so a whole part never becomes a part that misses pages. The arrow beside the button holds **Last opp alle stemmer**: every voice with all its pages, approved or not. "All its pages" is each page once, in the version the set uses: older versions of a page stay in Notegruva, and so do pages with no voice. The question before the upload says so (decided 2026-12-14), so nobody expects every scan of a page in the archive. The menu warns that it also sends pages nobody approved and that it is easier to fix pages in Notegruva first, and a confirm asks again before it starts. The confirmation starts with what will not go up, voice by voice and with the reason ("Dette lastes ikke opp: Klarinett 2: hele stemmen, fordi ingen av sidene er godkjent. Klarinett 1: 1 av 3 sider, fordi den ikke er godkjent."), then only counts what goes up ("Resten lastes opp (22 filer)."): the director must decide on what stays behind, not read the list of what is fine (decided 2026-12-12, after the list of 23 voices that went up hid the two that did not). A file that is replaced is not "what is fine": it swaps what the musicians already have, so on a re-sync those voices are named too, after what will not go up (decided 2026-12-15, see the paragraph above). The set's page says so after the upload. A voice that went up without its unapproved pages is what the director asked for, so the set's page then says only "✓ De godkjente sidene ble lastet opp." and does not list what stayed behind (decided 2026-12-03, after a director read "resten er ikke godkjent" on 14 voices as a failed upload; the left-out pages were extra scans he had skipped on purpose). A held-back voice keeps the entry from being marked *Komplett*; a voice sent without some of its pages does not, since *Komplett* is about the voices. A held-back voice already in the archive is left as it is. When no voice on the set has an approved page, there is nothing approved to send, so the main button offers the whole set: a click says that no page is approved yet and asks whether to upload every voice with all its pages (each in the version the set uses, as above). A yes starts the same upload as **Last opp alle stemmer** (decided 2026-12-14, after an administrator who trusted the sorting met a greyed-out button, with the reason in a tooltip and the way forward behind the arrow). **Last opp til Styreportalen** for ticked sets on the home page works the same way, with the same arrow, except that it never sends unapproved pages by itself: with approved pages only, a set where no voice has an approved page is not uploaded, and the home page names it.

The upload runs in the background on the server. So once the director confirms **Last opp**, Notegruva goes back to the list of note sets and opens the queue in the top bar with that set's row marked: the director sees it is on its way and can work on other sets at once (decided 2026-12-03; before, the set's page turned into a full-page progress view, and people thought they had to wait there). A click on the set in the queue opens its page, which while the set uploads shows only the upload: each step (connecting, creating voices, creating the entry, uploading the voices with a count such as "3 av 7", fetching the link) with a progress bar, **Til notesettene** and **Avbryt opplasting**, and it says that the upload goes on in the background, so there is no need to wait there. Nothing on the set can be edited or moved until it finishes.

Before the upload starts, the login, the check against the archive and the confirmation sit in one card with the steps across the top (**Logg inn › Sjekk › Bekreft › Last opp**), so the director sees where they are and what comes next, and the page does not jump between boxes of different colours.

**What runs is visible on every page.** One pill in the top bar shows whatever the server is doing for the organization, and only while it does it: files arriving ("Skriveren sender: 14 filer", "Tar imot e-post: 1 fil"), a closed batch being sorted ("Sorterer 31 sider"), sets being read ("Behandler 3 notesett"), and sets on their way to Styreportalen ("Laster opp 3 notesett"). An upload that waits for the director's answer comes before all of that ("1 venter på svar", in amber), since it is the one thing that goes nowhere without them. On a phone it shows only the mark and the number, so the bar fits. When several things run, it names the first in the order the work moves (files arriving, sorting, reading, uploading). Clicking it lists all of it in groups: *Kommer inn* (each batch with its files so far, or how far sorting has read), *Behandles* (each set with its step, in the same words as on the set's page), and *Til Styreportalen* (the set uploading with its current step and a progress bar, the ones waiting their turn, and the ones that just finished). A director can stop a set being read, and take a set out of the upload queue, there. When nothing runs any more, the pill says how the last upload ended: green ("2 publisert") for a minute, or red ("1 feilet") until someone opens it, so a failure is not missed. The home page has no line about the latest delivery: past deliveries are under **Filer**, and one that is arriving is in the pill.

**A song that is already in the archive gets no second entry.** Pages for a song often arrive in parts: some voices are scanned now, the rest weeks later and become a new note set, or the band typed the entry into the archive by hand before Notegruva existed. Before a set's first upload, Notegruva looks for the song among the entries it uploaded earlier and in the archive's own list. When an entry has the same or a near title (ignoring case, accents and punctuation), the director chooses on the set's page: one of the entries, best match first and preselected, or a new entry. When the best entry names another arranger, the new entry is preselected instead. Notegruva never adds to an existing entry without asking, also when title and arranger are both the same. Voices the entry already has are left as they are: their file stays, and the set's page lists them after the upload ("Oppføringen har allerede «Horn in F 1». Den filen er beholdt"). The destination is a swappable connector (currently Styreportalen); see `docs/spec.md`, *Synchronization to an external archive*.

**Upload several sets at once.** The director ticks the sets on the home page and presses **Last opp til Styreportalen** in the selection bar. One click logs in to the archive if needed, checks the voice list and the archive's entries once for all the sets together (the director confirms the missing voices, and chooses an entry for any set whose match is not certain, in one list, not once per set), then uploads the sets one after the other. The check and the question are kept on the server, like a single set's: the director may leave the page while it checks or before answering, and nothing is lost. The pill in the top bar shows the run ("4 notesett") and then asks for the answer on every page ("1 venter på svar"), with the same form as on the home page; the answer can be given in either place, by any member, also days later. Only one such run is open per organization at a time, so a second member sees the same question and not a new one. Two sets in the run with the same title go into one entry. The sets then show in the top bar's queue pill (above) with their progress and result. A set that fails does not stop the others; an expired login does stop the run.

**The upload runs on the server.** Once the director has pressed **Last opp** on a set (and logged in to the archive, if needed), they can leave the page: the check of the voice list and the archive's entries goes on without them. When the check finds nothing to choose, the upload starts by itself. When it finds something to choose (voices to create, an entry to add to, what a new upload replaces), it waits, and the pill in the top bar says "1 venter på svar" on every page; the director answers right there in the pill's list, or on the set's page, today or next week. Nothing they started is dropped because they went elsewhere (owner, 2026-12-04; until then the check and its question lived only on the set's page). Once confirmed, the upload no longer needs them: they can close the tab or the laptop, and it goes on. The sets wait their turn in a queue. Notegruva does one thing in Styreportalen at a time: one check or one upload. A check comes before the uploads that wait, since someone waits for its answer, but it waits for an upload that has started. A set that waits shows *Venter på tur*, whether it waits for its check or for its upload. Opening the set's page or the home page again shows how far it has come. **Avbryt** stops it: a set still waiting is not uploaded, and the one being uploaded stops after its current step (what was already uploaded stays in the archive, and the next upload skips it). If the server is restarted mid-upload, another one carries on where it stopped.

### 6. Browse the working set

The home page shows all note sets as a list of compact rows, the director's working set of digitalization jobs, in progress and synced. With many sets and many loose half-sets, the director needs to see which ones are worth working on, also on a phone, so each row is one line on a wide screen (two or three on a phone, and on a tablet held upright, where the title gets a line of its own): a small cover, the title and arranger, how many voices are found out of the overview page's list ("16/18", with one square per voice, green when found), the page count, and the status. The title is never cut: a long one wraps onto more lines. A set with no overview page shows an orange warning where the squares would be ("⚠ Ingen oversiktsside"), and hovering it says that the voices cannot be checked without one and that this is why the set sits low in the list. Chips above the list pick the order, remembered in that browser: **Nærmest ferdig** (the default: sets still being read first, then sets that are *Klar til opplasting* with an overview page, which only wait for the upload. Then the sets in review with an overview page. Every set without one comes after these, *Klar til opplasting* ones included: only a set with an overview page can be checked against a voice list, so those are the ones the director can upload with most confidence. A set marked ready with no overview page therefore sits below a set with an overview page that still misses voices, and a set that holds only a cover never sits at the top. Failed sets come last. Inside each of these: ready before missing voices, then the highest share of voices found, then the most pages), **Flest sider**, and **Nyeste**. Shift-click ranges follow the order shown. Filter chips under the search box are the page's overview (the owner asked on 2026-11-28 for one, not a status strip and a heading per stage that said the same as the rows): **Alle**, **Trenger tilsyn**, then one chip per stage that has sets (**Mangler stemmer 3**, **Til gjennomgang 5**, **Publisert 40**), each with its count. A click shows only that stage, a second click (or **Alle**) everything again. The picked chip keeps its colour and gets an outline around it, a little out from the chip, and the pick is kept while the tab is open, like the search. *Trenger tilsyn* stays a block of its own above the list, since each of those sets waits for a decision with its own buttons; the other sets are one list, where sets in work come first, then the ones uploading, then the published ones, in each order the sort chips pick. A search box above the chips filters the sets as the director types: it matches the title, composer, lyricist, arranger and original artist, ignores case and accents ("ostergaard" finds "Østergaard"), and needs every word typed. The chips then count only the sets that match. The search is kept while the browser tab is open, so when the director opens a set and goes back (the browser's back button or **← Notesett**), the same search is still there; a new tab starts empty. A set being processed shows its step ("Finner stemmene") in place of the voice squares. A set on its way to Styreportalen shows the step the upload is on and a progress bar there, or *Venter på tur* while it waits behind another set, so the director can see which set is leaving and how far it got without opening the header's pill. *Publisert* is the one stage with a filled badge and a check mark, so a finished set never looks like one still waiting on someone. On the set's own page a published set shows a panel with when it was uploaded and a button to open it in Styreportalen. On a phone the set's own page puts the title first, full width and wrapping, with a small cover under it; empty credit fields fold into one *+ Legg til* line, and the next step (**Last opp til Styreportalen**) is a wide button pinned to the bottom of the screen, in reach of a thumb. A button that cannot be used yet is not shown there. (This is the *ingestion* surface, not the ensemble's permanent library, which lives in the destination archive.)

## Use cases

### UC-1: Digitize a batch of sheet music

The director sits down with a stack of sheet music and a phone or scanner. They create a note set for the song, then drop the scanned images into it. The pipeline processes each page — cropping, straightening, running OCR. The system detects the title, arranger, and which instrument each page is for. The director reviews the results and corrects anything the system got wrong.

### UC-2: Digitize a multi-page PDF

A scanner produces a single PDF with many pages. The director creates a note set, drops the PDF in, and the system splits it into individual pages. Each page is processed independently through the same pipeline.

### UC-2b: Digitize a sheet that prints two voices on one page

Some publishers print two complete instrument parts on a single physical sheet — e.g., Flute on the top half and Oboe on the bottom half, each with its own title, credits, staves, and footer. The director scans the sheet as one image and drops it in. The system detects the multi-voice layout, slices the scan at the white valley between the two sections, and runs each slice through the file pipeline as if it were its own page. The director sees two separate page entries, each labelled with its own voice.

### UC-2c: Mail in a batch of scans

The director's scanner can email what it scans, or they photographed the pages on their phone and would rather not open a laptop. They send (or forward) the scans to the ensemble's ingestion address, which they copied from *Innstillinger* once and saved in the scanner's address book. Notegruva sorts the attachments like any drop: into the note set they belong to, a new one, or *Trenger tilsyn*. The subject is used as the title for pages where none can be read, unless it is a device-generated string like "Scanned from a Xerox Multifunction Printer". Processing starts immediately, and every member gets an email when it is done, listing each set with its status. Next time the director opens the app, the sets are on the home page, processed.

Three things can turn mail away, and all **bounce back to the sender** rather than vanishing:

- The address is unknown — mistyped, or an address that was rotated away.
- The notes never arrived as files. Above roughly 18 MB the sender's mail client quietly uploads the attachments to its own cloud and sends a link instead — Gmail to Google Drive, Outlook to OneDrive, Apple Mail to iCloud Mail Drop. The director attached the scans and is told the mail had none, which is why this is called out separately: the delivery log says *Sendt som lenke*, names the provider, and shows the link itself so the pages are one click away. Notegruva cannot download from those links — most are locked to the sender's account or decrypted in the recipient's browser — so the way through is to open the link and upload the files, or to split the sending across several smaller e-mails.
- The sender is not a member of the organization. Only members may mail in scans, since the address alone would otherwise be enough for anyone who learned it. A scanner that sends from its own device address (`scanner@officejet.local`) is therefore rejected; the director forwards from their own account instead.

Either way the attempt is recorded and shown under *Innstillinger* → *E-post* → *Siste leveranser*, so a delivery that didn't arrive can be explained instead of guessed at. The log keeps each attempt for 12 months, then deletes it. If an address leaks, the director issues a new one there; the old address stops working immediately.

A rejected sender is usually not an intruder but the director themselves, mailing from an address the system doesn't know — a private account, or the scanner's own device address. So the delivery log offers **Godkjenn avsender** next to any such attempt. Approving does two things at once: that exact address may send from now on, and the attachments from the refused mail — kept for seven days — are processed immediately into a note set. Nobody has to send anything twice. Approved addresses are listed alongside the organization's members under *Godkjente avsendere*, and can be removed again.

### UC-2d: Scan a stack at the printer, straight into Notegruva

The director has a pile of arrangements to digitize and an office printer that can scan to SFTP. Today that means scanning to a USB stick, walking to a laptop, and uploading the files one note set at a time. Instead, they set up the printer once with the organization's SFTP login from *Innstillinger* (server, port, username, password), and then just scan.

Each scan job becomes one file on the server. A note set is usually several files (typically two to five: the score, then the parts in a few jobs), the director scans several songs in one go, and sometimes a whole stack goes into one long scan. So Notegruva does not treat a file as a note set. It collects every file that arrives while the director is scanning into one **batch**:

1. Every file starts processing (straighten, crop, read the text) the moment it has finished uploading.
2. When no new file has arrived for a few minutes, the batch is considered complete. A director who knows the stack is done can press **Sorter nå** on the batch instead of waiting.
3. Notegruva then reads the title from the pages and **sorts them into songs**: files in a row that show the same title belong to the same song; a file with a new title starts the next one; a long scan is cut where the title changes. Two arrangements of nearly the same title, mixed in one scan, become two songs when each arranger is named on several pages. Pages where no title could be read (for example a continuation page) stay with the song they lie inside: the pages between two pages of the same song, and the pages at the end of a file. Untitled pages that lie between two different songs are left unsorted (step 4), since nothing says which of the two they belong to.
4. Each song is matched against the note sets that already exist. A new song becomes a new note set. A song that is there already is **added to its note set**: nobody is at the app while the printer scans, and one song often arrives as several scan jobs, so asking each time would leave a pile of half sets. This happens when exactly one note set has the same title and it does not name another arranger. When that is not clear (two sets with the title, only a near title, or a set that is uploading to the archive), the song becomes a note set of its own, marked *Trenger tilsyn*, where the director says whether it belongs to the existing one (see *UC-7*). Pages that showed no title at all are left **unsorted**: they stay with the batch under *Filer*, and the next batch is sorted together with them, so a cover scanned ten minutes later still finds its parts.
5. Each affected note set then runs the normal note-set pipeline (deduplicate, analyze, store).
6. When every note set in the batch is done, **every member of the organization gets one email**: which note sets are new, which got new pages, and which need attention, with a link to each and the set's status (*Mangler stemmer: mangler Tuba, Horn 2*, *Til gjennomgang: 14 av 14 stemmer*, *Feilet*) and, when the set has pages with no voice, how many (*5 ukategorisert*), so the reader knows before opening the app which sets need pages and which only need a look. The first line counts the sets at each stage, like the filter chips on the home page.

**Scan one note set in one go.** Sorting leans on that: the pages of one song lie together in the stack, in one scan job or in several in a row. Two songs in one job are fine, one after the other. What it cannot sort is a pile of loose sheets from many songs: a sheet with a readable title still finds its song, but the untitled sheets around it have nothing to go by and wait under *Usorterte sider*, where a person places them. That is on purpose. Before, each such sheet went into the note set of the sheet scanned before it, and a wrong page inside a note set is much harder to find than a loose one is to place.

While the batch is still arriving, it shows on the home page as a single set ("Skanning fra skriveren") with how many pages are processed so far, so the director can see that the scans got through. After sorting, it is replaced by the real note sets, each marked **Ny** until someone opens it. The *Filer* page shows the same session file for file.

None of this depends on anyone being in the app. The SFTP server ticks every minute (and once when it starts) and asks Notegruva to close batches that have gone quiet and to re-fire any step that got lost on the way, so a scanning session always ends in sorted note sets and the email, even after a restart in the middle of it.

The login can only upload. It cannot list, read or delete anything on the server, so a leaked password lets someone drop files into the organization's inbox and nothing more. If it leaks, the director makes a new password under *Innstillinger*; the old one stops working at once. The password is shown once, when it is made, because only a hash is stored.

Sorting reads OCR'd titles, so it can be wrong. When it knows it is unsure about which set, the set lands in *Trenger tilsyn*; when it reads no title, the pages stay unsorted under *Filer* rather than becoming a set nobody can name. When it is wrong without knowing, the director ticks the stray pages on the set's page and moves them to the right set, or to *Usorterte sider* to deal with later (*UC-6b*). Opting out of the notification email is a planned setting; for now everyone in the organization gets it.

### Data model additions

```
OrgAllowedSender
  orgId, address (primary key — exact address, never a domain)
  addedAt, addedBy (who approved it)

EmailDelivery
  ... shareLinks — cloud links found in the body of a message that
      carried no attachments, so the log can show what was really sent
```

### UC-7: Decide what Notegruva could not

The director opens the app after a scanning session. At the top of the home page, under **Trenger tilsyn**, are the note sets Notegruva was unsure about, each with a preview of its first page, its best title guess, and why it was unsure:

- **Ligner på flere notesett**: the title matches more than one existing note set (two arrangements of the same song, for instance).
- **Ligner på et notesett som finnes**: a note set with the same title exists, but Notegruva could not read the arranger on both, so it may be the same arrangement or another one; or a note set with nearly the same title and the same arranger exists (a cover scanned alone, where OCR read "Eliot Morketida" for "Et lys imot mørketida"); or, once the pages were analyzed, one with the same title from another scanning session.

**When a person uploads, Notegruva never merges on its own. It asks.** A note set is one arrangement: two arrangements of "Loch Lomond" are two note sets. A title and an arranger read from a scan can both be wrong, and pages merged into the wrong set are harder to find than a question is to answer. So when pages dropped on the home page or sent by email look like an existing note set (the same title, and not another arranger), they wait here as a set of their own, and the existing set is the first choice under **Hører til…**. This holds even when title and arranger are both the same. Same title with another arranger: a new note set, no question.

**Scans from the printer are the exception** (*UC-2d*). Nobody is watching, and a song scanned in three jobs must end up as one note set. They are added to the one note set with the same title, unless it names another arranger. Only the unclear cases wait here, and so do pages a person uploaded earlier that a printer scan later names.

Notegruva looks again after it has analyzed a new set, since analysis reads the title much better than the first sorting does. When two sets turn out to be the same song, also two from the same scanning session, the later one is marked here and the director decides.

For each, the director either clicks **Behold som nytt notesett**, or **Hører til…**, which opens a list of note sets (the likely matches first, then a search on title and arranger) and moves the pages into the chosen set. That set is then analyzed again with the new pages. The card names the set or sets the pages look like (**Ligner på: …**, each a link to that set), so the director can check before deciding. With exactly one likely set, **Hører til «<title>»** moves the pages there in one click, and the picker stays under **Annet notesett…**. Sets waiting for a decision are kept out of the main list until they are resolved.

The same banner with the same two choices sits at the top of the set's own page, because the notification email links straight there and the director wants to look at the pages before deciding. After **Hører til…** the browser goes to the set the pages moved into. The *Filer* page offers the decisions too, next to the batch the set came from.

**Pages with no title are a different case.** Nobody can upload or match a set that has no name, and a part page with no printed title shows no title to read, so such pages do not become a note set at all. Notegruva only makes a set, or adds pages to one, when the signal is strong enough; everything below that goes to the **staging area**, *Usorterte sider* (a tab on *Filer*; **Filer** in the top bar and the tab both show the number of pages waiting, and it is linked from each batch and from the notification email). It is the one place a person goes to sort what Notegruva could not. The page shows every waiting page as a thumbnail, grouped by where it came from (a printer session, an upload, an email, or "Flyttet fra «Loch Lomond»" for pages a person moved out of a set), oldest first. Within that the sheets are loose: scan order does not tie them together. The exceptions are strong signals: sheets printed with the same catalog number are shown together under **Samme katalognummer: BDM00030**, sheets bought in one order from a sheet-music store under **Samme ordrenummer: 000049457** (see *Sheets bought as downloads* below), and sheets that read the same title under **Samme tittel: «Highlights from Frozen»**, each with **Velg gruppen** to tick them all, and the rest come after under **Løse ark**. A sheet that looks cut off says so (see *Scans cut off by the scanner*). Two things can happen to them. A later scanning session is sorted together with them, and an old page joins a song of that session by itself when there is evidence on the page: it reads the same title, or its footer carries the same catalog number. That is what happens when a director scans the parts first and the cover ten minutes later, for the parts that print the title or the catalog number. Lying next to the new pages in scan order is not evidence (decided 2026-11-11): an old page with neither waits, however long, also when it was moved here by hand. Or the director places them by hand: tick the pages that belong together (across groups too), then **Nytt notesett**, or **Legg i notesett…** and a pick from the list. A page can be opened large before deciding, and placed from there too: **Legg i notesett…** in its menu opens the same pick. The tick is in the large view as well (**Velg**, or Space, the same key as on the grid), the same tick as on the grid, and ticked pages carry a ✓ in the strip under the page. So the director steps through the pages with → and ←, ticks the ones that belong together, and sends them off with **Legg i notesett…** in the header, or closes the view and uses the bar. The pick opens on top of the large view, which stays open and goes on to the next page still waiting. The pick works from the keyboard: type part of the title or the arranger (words in any order), ↑ ↓ to mark a set, Enter to place the pages there. Enter does nothing until a set is marked, so it never places pages by accident. Every action that has a key shows that key on its button: **Mellomrom** on **Velg**, **Esc** on **Lukk** and **Avbryt**, **Enter** on the marked set. The bar's **⋯** menu has the rest. If a page was read badly (wrong title, missing catalog number), **Kjør OCR på nytt** reads it again from the scan, and its group and suggestion follow the new reading. A page scanned sideways or upside down is turned with **Roter**, and read again. **Sorter på nytt** sorts the picked pages again the way an upload is sorted, so pages that now read as one song become a note set by themselves (never added to an existing set without asking). **Trenger ny skann** marks a page for the scanner, as on a set's page, and it shows on the rescan list. **Ignorer** puts a page that is not music to place (a licence page, a blank page) out of the way: it is kept under **Ignorerte sider** at the bottom, not counted, and never sorted into a set; **Ta med igjen** undoes it. *Filer* still offers the same two choices per uploaded file. The count of waiting pages rides on **Filer** in the top bar, so they are not forgotten. Older sets marked **Fant ingen tittel** from before this behavior keep their review actions.

**Sheets bought as downloads carry an order number.** A Norwegian sheet-music store prints a line up the left margin of every page it sells as a download, turned on its side: "Ordrenummer 000049457", the buyer, the date and "Lisens til 1 utskrift". Every page of one purchase carries the same number, so it ties together pages that print no title, wherever they lie in the stack. Notegruva reads the whole line and keeps it with the page's other OCR text, the way it keeps a footer, and takes the number from it. The line holds the buyer's name and email, as the scan itself does. Pages of one order go with the song the order's other pages name. The other way round holds too: in a stack of loose sheets, a page without the order number, lying between two pages of the order, is a sheet from somewhere else, and it waits in the staging area instead of joining the song by scan order. Two orders of one song are fine (a band buys a part more a year later); the number only ties pages, it never keeps a song apart. First seen on a printer scan of 2026-11-19, where 25 of 147 pages carried it.

**Notegruva also says where waiting pages may belong.** Pages pile up in the staging area, and a person should not have to remember them. So every time the staging area or a note set's page is opened, each waiting page is compared with the band's note sets: a page with the same catalog number or order number as a page of a set, or that reads the set's title (and does not name another arranger), may belong there. The title also counts where a part prints it small, in the line at the top or bottom of the page beside the page number ("Mambo - 2"). If those matches fail, another header line matching the title together with a compatible part can suggest a set. A person decides where a text suggestion goes. In the staging area such pages come first, under **Kan høre til et notesett**, one group per set, with **Legg i notesettet** and **Ikke her**. The set's own page shows a banner, "12 usorterte sider kan høre til her", with **Legg til 12 sider**, **Se sidene** and **Ikke her**. That is how the director finds out that a new set has pages waiting: a set made from a later scan of the score, or by hand from the staging area, shows them as soon as its analysis has read its title. **Ikke her** is remembered, so the same page is not suggested for that set again, and a page a person moved out of a set is never suggested back to it. Only strong signals count: a near title or a shared copyright line is not enough (decided 2026-11-17). About 40 % of pages carry neither a title nor a catalog number and get no suggestion from their text. In an organization where the team has enabled music reading (WorkOS metadata `music: enabled`), such a page is also compared by its music with the band's note sets, right after the upload is sorted: the sets its own upload made or added to, and the sets of earlier uploads. When the bars on it line up clearly with the bars on pages of one set, the page is put in that set: that is part of sorting, not a suggestion. The same check runs on the pages of the upload that went into a song only because they were scanned next to it: when their music clearly belongs to another set, they move there. When the match is less clear, the page is suggested for that set, or for the two sets it fits, with the reason "samme musikk"; a weak match says nothing. Music never chooses on its own between two sets that share music (two carol books with the same carol): there a clear match is a suggestion. A set that is approved or being published never gets or loses a page by itself; there a clear match is a suggestion too, and a page a person placed stays where they put it. To have something good to compare with, Notegruva reads two whole voices of each note set it is sure about, as soon as the set is analyzed. It is sure when the two voices fit each other bar by bar. Pages that already wait in the staging area are then compared with that set too. This works for wind parts. Percussion parts, scores and covers are rarely matched.

When the director sees two or more cards on the home page that are really one song, they tick the box in each card's corner and press **Slå sammen** in the bar that appears at the bottom. The pages are gathered in the set with the most pages (its link stays the same), the others disappear, and the set is analyzed again with every page. When the director is already on a set's page and knows where it belongs, the set's ⋯ menu has **Slå sammen med…**: it opens the same picker as **Hører til…** (search on title and arranger), every page moves into the chosen set, this set disappears, and the browser goes to the chosen set, which is analyzed again with every page. Here the director picks which set is kept, so its link stays the same.

Ticking works the same everywhere in Notegruva, on note set cards, on a set's pages and in the staging area, and the way photo and mail apps do it: ticking a card while holding Shift ticks every card between it and the last card clicked, so a whole row or more is selected in two clicks (and unticked the same way, when the last click was an untick); Cmd/Ctrl+A ticks everything shown, Escape unticks it all. The same tick boxes let the director act on several sets at once with the main actions of a set's own page. The bar at the bottom offers (for directors) **Last opp til Styreportalen** for the ticked sets that are ready to upload (processing done, a title, no open review question, at least one approved page). The button says how many of the ticked sets it applies to ("Last opp til Styreportalen (2 av 3)") and leaves the others alone.

A note set that was already synchronized to the archive and then gets new pages shows **Nye sider etter synk** on its card, and on its own page says how many pages came in after the last sync, so the director knows to look them over and synchronize again.

### UC-3: Synchronize a finished set to the archive

The director has finished digitizing a song — every page processed, classified and reviewed. They click synchronize. The system signs in to the external archive (reusing a stored session), creates the entry, and uploads each cleaned part with its title, credits, and instrument/voice metadata. The note set records the external link and sync time. The director does not have to wait on the page: once they confirm, the upload runs on the server, and they can close the tab. Before rehearsal, a section leader opens the *archive tool* (not Notegruva) and finds the song's parts organized by instrument — the output of this sync. If a voice was missing at the first sync and its pages turn up weeks later, or the director finds a cleaner scan of a page and prefers it, they approve the new pages and sync again: only that voice is uploaded, into the same entry, and a replaced voice's old file is removed.

When several sets were reviewed by someone else during the week, the director does not open each one: they tick those cards on the home page and press **Last opp til Styreportalen** in the selection bar (*Workflow* → *5*).

### UC-4: See what's available and what's missing

The director opens a note set and sees all digitized pages organized by instrument. The instrument list is the union of (a) the voices declared on the overview page and (b) any additional voices the parser actually found in scans — alternate transpositions like `Bb` tuba next to a declared "Tuba", and any voices the overview omitted entirely. Voices not on the overview are marked "ikke i oversikt" so the director can spot a possible OCR hallucination at a glance. (A set with no overview page does not mark its rows this way: the one warning above the table covers them all.) The "X missing" warning is anchored to overview-declared voices only, but a missing overview entry is treated as satisfied when a sibling alternate (same name + voice, different key/clef) has pages — the publisher provided a variant, not nothing.

Some sets arrive without any overview page. There is then no declared instrumentation to validate against, so the "X / Y voices found" ratio would be meaningless. In that case the director sees the same voice bar and table as always, with a warning in the place of the overview button that the set has no overview and the listed voices were simply collected from the pages and may be incomplete.

A voice may also have fewer pages than its peers without anything being missing — publishers routinely cram sparse parts (e.g. piccolo, percussion II) onto a single dense page when others take two. To avoid crying wolf, the "kan mangle sider" warning combines two structural signals:

1. **Final barline detected on any of the voice's pages.** Each page is scanned for the thin–thick double bar that publishers print at the end of a piece. If we see it anywhere in the voice, the part has its ending and is treated as complete — even if it's much shorter than its peers.
2. **Staff-system count vs. set median.** When no final barline is detected, we fall back to comparing the voice's total staff systems against the set median. A voice well below the typical count looks short.

The warning only fires when both signals point that way: no detected ending AND staff-system total below threshold. That keeps short-but-complete parts (piccolo, percussion II) unflagged while still catching voices that genuinely lost a page (e.g. an alto sax v1 with only three staves on its single page).

In a song book the warning also reads the song numbers: a voice that lacks songs the other voices have says which ones ("kan mangle sang 1 til 16", see *Page types* → *Song books*). It counts under the same chip, **Kan mangle sider**.

### UC-5: Re-scan a bad page

A page was scanned at a bad angle. The director marks it **Trenger ny skann** (*Workflow* → *Rescans*), so it shows on the scanner's list. Later the re-scanned image is dropped into the same note set. The duplicate detection system flags the pair; a marked page always loses to its new scan, which then takes its place by itself. So does a page the scanner cut off (*Scan check*). Without either, the older copy may stay preferred. The director opens the page in the lightbox, steps through its versions with ↑ ↓ (or **W** and **S**), and picks the better scan with **Bruk denne** (or approves it with **Enter**, which also makes it the one used). The preferred version inherits the original's instrument assignment and position. The director can also delete the old version outright.

### UC-6: Correct the system's guesses

The automatic classification got an instrument assignment wrong (e.g., "Trumpet 1" labeled as "Trumpet 2"). The director manually corrects it on the detail page. This manual override is preserved even if the pipeline re-runs on new uploads.

Putting a page on a voice is always a choice the director makes with a button, never a drag. Until 2026-11-12 a page could be dragged onto a voice, and a board of every voice opened the moment a drag began. That made a move too easy to do by accident, most of all on a phone, where a finger that wanted to scroll picked a page up. And a thumbnail is too small to tell which voice a page is: the director has to see the page full size first. So nothing on the set's page can be dragged any more.

**Velg stemme** opens the list of the set's voices beside the page, in the full-screen page view, so the director reads the part's name on the page itself while choosing, and can zoom in first. On a big screen the list is a panel on the right and the page keeps the rest of the screen. On a phone it is a sheet over the lower part of the screen, with the top of the page, where the name is printed, still showing above it. (On a phone held sideways it is a panel on the right, as on a big screen.) The list has one row per voice, in instrument-family order, with the number of pages each has. A voice the overview lists but no page has is orange ("Mangler"), since a page with no voice often is one of those. A search field narrows the list; it also finds a family by its Norwegian name ("klarinett" finds the Clarinet voices) and a voice by any name Notegruva knows for its instrument ("klokkespill" finds Bells). Under the set's voices, **Andre stemmer** lists the voices the band usually has that this set lacks (each with how many of the band's sets have it), so a part the set has no voice for yet, like a handwritten glockenspiel part, gets its voice in one click instead of typing it. A band with only a few sets so far is offered every instrument Notegruva knows instead; a band with more finds those by searching. A click on a voice puts the page there and closes the list. **+ Ny stemme** under the list makes a voice the set does not have (next paragraph). How easy the list is to reach depends on the page:

- **A page with no voice.** Giving it one is the common thing to do, so the button is right there: in the page view as a light **Velg stemme** button right above the verdicts (as wide as the row of thumb buttons on a phone), and under each page in *Ukategorisert*, where it opens that page full size with the list already open.
- **A page that is on a voice.** Somebody, or the analysis, already decided where it goes, so moving it is one step further away: **Flere handlinger → Flytt til annen stemme…** in the page view. The list marks the page's voice "Her nå", and **Flytt til Ukategorisert** takes the page off its voice. A version hidden as a copy of a page that is really another part (page 1 of Trombone 2 hidden behind page 1 of Trombone 1) is moved on its own: on that version the menu says **Flytt denne versjonen til en stemme…**, and the pick makes it a page of the chosen voice, while the page it was hidden behind stays where it is.

Both are there whether the page was opened from the voice table, from *Ukategorisert* or from *Hele settet*. The list follows the director from page to page: it always acts on the page on screen. **✕**, Escape and the back gesture close the list and leave the page view open, so the director keeps their place and can go on to approve the page. The button is there once the set has been analyzed the first time, also while it is analyzed again.

When the set has no voice for a page, the director makes one. Some parts have names Notegruva does not know (a flex part like "Part 1 in Bb"), so their pages wait under *Ukategorisert*. A few such names Notegruva has learned: "Bass Line Reinforcement", an extra bass part some publishers print, gets its own voice under Tuba/Bass by itself. The director clicks **+ Ny stemme** in the voice list and types the name printed on the page; what was typed in the list's search is carried over, and Notegruva suggests the lines it read at the top of the page. If the name is a voice the set already has, or an instrument Notegruva knows ("2. trompet"), the page simply goes to that voice, so the set never gets two voices for one part. Otherwise the director picks the section the voice belongs to (Tuba/Bass, Slagverk, …) and the new voice appears in the voice list. It stays there through later re-analysis, also if its pages are moved away; an empty one says "Ingen sider", is never reported as missing, and can be removed with **Fjern stemmen**. It is uploaded to the archive under the typed name. Each voice made this way is logged for the Notegruva team, so common names can be taught to the automatic reading. Until flex parts ("Part 1 in Bb") are supported, this is also how a flex sheet is filed by hand.

In *Ukategorisert*, **Foreslå stemmer fra OCR** runs the current classifier on the set's saved OCR. The director sees each suggested voice beside its page and chooses which suggestions to use. Pages with a voice, a review verdict or a manual decision keep their place.

A page taken off its voice stays off it when the set is analyzed again, and an older scan of the same page does not bring the voice back. When the page is scanned again later, the new scan is read like any new page and gets its voice; the page that was taken off becomes its older version, still there to step to in the lightbox.

The director can also rename a voice (the ✎ next to its name, in the voice list or in the title of the full-screen page view while reviewing pages), for example "Mallet Percussion" to "Percussion I" when Notegruva read the wrong line of the overview. The name is kept for this set through later re-analysis and is used as the file name in the archive. Each rename is logged for the Notegruva team as a sign the automatic naming was wrong. If the new name is a voice the set already has (renaming "Mallet Percussion" to "Percussion I" when there is a "Percussion I"), Notegruva says so and offers to move the pages to that voice instead, so the set does not end up with two voices for one part; the emptied voice is then gone from the list, also after re-analysis. If other sets in the library already call the voice something else ("Slagverk 1"), that name is offered, so the archive keeps one name per part. The director can always keep the name they typed.

Reordering pages *within* a voice by hand is intentionally not supported: page order within a voice is derived automatically (see the spec, *Page order within a voice*) and manual reordering was deemed unnecessary.

### UC-6b: Split pages that belong to another song

A scanned PDF, or a drop onto a set's page, sometimes holds pages of more than one song: a binder scanned in one go, two short pieces back to back. They all land in one note set, which then gets one title, one overview, and a second "1st Trumpet" that looks like a duplicate of the first.

On the set's page every page in the gallery has a tick box (shown on hover, always on a touch screen). The director ticks the pages that belong elsewhere; once one is ticked, a click anywhere on a page ticks it instead of opening it, shift-click ticks a range, and a page's duplicates follow it. The keyboard works too: arrows move between pages (and **W A S D** like them), Space ticks, Shift+arrow ticks as it moves, Enter opens. In the bar at the bottom the director chooses **Flytt til nytt notesett**, **Flytt til notesett…**, which opens the same picker as "Hører til…" (search on title and arranger), or **Flytt til usorterte**, which puts the pages in the staging area (*UC-7*) to be placed later; a later scan never sorts them back into the set they were moved out of. Moving every page of a set there deletes the emptied set and opens *Usorterte sider*; the set's ⋯ menu has **Flytt til usorterte** to do that for the whole set in one step. A single page can also be moved from its menu in the lightbox: **Flytt til annet notesett…** opens the same picker, and **Flytt til usorterte** puts the page in the staging area right away. Both items are there wherever the page was opened from: the cover in the set's header, the **Oversikt** button, the voice table, *Ukategorisert* or *Hele settet*. A stray cover is often the first page the director sees, so it must be movable from there.

The pages keep their scans and their OCR. Both sets are analyzed again: the new set gets its own title, credits and voice list, and this set loses the stray voices. A set that receives pages shows **Nye sider** and, if it was synced, **Nye sider etter synk**. The page says where the pages went, with a link. Pages can be moved while either set is being analyzed again; only a set that is processed for the first time has to finish first. After a move from the page view, it stays open and shows the next page. When several pages are moved one after the other, each set is analyzed once, a few seconds after the last move. The whole set cannot be moved this way: that is **Hører til…** or **Slå sammen**, and those wait until the analysis is done. The *Filer* page keeps following every uploaded file's pages, so it shows the sets they ended up in.

**Notegruva notices the mixed set itself.** When the analysis of a set finds that its pages look like two or more songs (a title that changes partway through, a second cover, the same voices recurring on different sheets, another copyright line), the set's page opens with a banner: "Dette settet ser ut til å inneholde 2 stykker: «Loch Lomond» (14 sider), «Highland Cathedral» (11 sider)". It offers **Del opp**, which keeps the largest piece in this set and makes a new note set of each other piece, all analyzed again; **Se sidene**, which ticks the pages that would leave, so the director can correct the guess before moving; and **Avvis**, after which the set is never asked about again. While the suggestion stands, the second song's parts are shown as voices of their own rather than hidden as duplicates of the first song's, so the voice list is readable before the decision. Batch sorting (UC-2c, UC-2d and the home-page drop zone) already separates songs by title when a file arrives, so this mostly catches drops straight onto a set's page and the scans whose titles could not be read.

**Two editions of one song.** Some songs are printed both for full band and with numbered parts ("Part 1 in Bb") for a band of any size. Scanned together they land in one note set, since the title is the same. When the analysis finds a full set of numbered sheets beside a full set of ordinary ones, Notegruva moves the numbered sheets to a note set of their own by itself, named like the first with "(flex)" after the title. Both sets show a line that says so, with a link to the other set and **Slå sammen igjen**, which puts the pages back; the set is then never split this way again. If someone has worked on the set, nothing moves by itself: a page is approved, marked for a new scan or ignored, a voice or page type is set by hand, pages were moved in or a set was merged in by hand, or the set is uploaded. The banner with **Del opp**, **Se sidene** and **Avvis** shows instead, and says how many pages each edition has. **Del opp** then keeps the ordinary part names in this set, also when they are the fewest. Sheets that print the header of neither edition may be a third one. They are only suggested, in the same banner. Two editions that both have ordinary part names are not found; the director splits them with the tick boxes.

### UC-6c: Gather a song's pages from a line of text

A song's pages are spread out: some in its note set, some unsorted, some in a set where they do not belong. The director sees the song's name on a page and wants the rest of them. This works in an organization where the team has enabled it (the WorkOS feature flag `gather`).

With a page open in the large view, the director taps or clicks a line of text on it. The line is marked, and a panel shows the text as Notegruva read it. The text can be corrected or shortened, and more lines can be tapped; a page must then have all of them. Tapping a marked line again removes it. Double tap still zooms.

On a note set's page the panel says how many pages outside the set have the text, and where they are: "14 sider utenfor dette notesettet: 9 usorterte, 5 i «Polar Express»". It also says how many of the set's own pages have it. **Hent sidene** brings the pages into this note set. The unsorted ones are included from the start. Pages in another note set may belong there, since a medley prints the names of its songs, so each such set is listed with its page count and nothing is taken from it until the director ticks it. The set's name is a link that opens it in a new tab, and a ticked set shows the pages that would leave it. The unsorted pages are only counted. A set that is approved, published, being uploaded or being processed is listed with the reason its pages cannot be taken, and so is a set where every page has the text: that is **Slå sammen**. A page someone moved out of this set, or answered **Ikke her** for, is not counted.

In the staging area the tap gathers unsorted pages only. **Nytt notesett** makes a set of them and the page itself. When note sets that exist have pages with the text, the panel names them and offers **Legg i «…»** instead.

**Where the text stands counts too.** A title fits a page that prints it at the top, or small at the top or bottom as later pages of a part do. A page with the same words in the middle of the music (a medley that names its songs) does not fit. A catalog number or an order number fits wherever it is printed, also when it runs up the side of the page. Text along the left and right edge can be tapped like any other. Of a store's order line only the order number is shown, since the line also names the buyer.

**Text that is found everywhere gets no button.** "Trumpet 1" or "Allegro" would gather half the library. An instrument, a tempo, a credit or a text found in more than three other songs is not enough by itself. The panel says why ("Finnes i 43 andre notesett") and asks for one more line.

**A large move asks twice.** When more than 20 pages would move, or pages would leave more than one other note set, the button opens a question first. It says how many pages move and from where ("Flytt 34 sider? 22 usorterte, 8 fra «Polar Express», 4 fra «Mambo»"), shows the pages that leave each note set with a link to the set, and its button repeats the number: **Flytt 34 sider**. This holds in the staging area too.

Afterwards the sets are analyzed again, as for any move, and the page says how many pages came and from where, with **Angre**. That puts pages from other sets back where they were and unsorted pages back in the staging area. It is on the page of the set that got the pages, also for pages gathered in the staging area, and can be pressed once the set is analyzed. It is offered until the set is approved or uploaded, or one of the pages has moved on. After **Angre** the same pages can be gathered again with a better line.

A page with no readable text is never found this way.

### UC-7: Manage who is in the organization

A new section leader is taking over part of the librarian work. The director opens *Innstillinger* → *Medlemmer*, invites them by email, and picks their role: *Admin* makes them a director (they can sync, approve senders and manage members), *Member* gives ordinary access. The invite arrives by email; once accepted, they appear in the list. The director can change someone's role or remove them from the same list, and a removed member loses access within about a minute. Members also count as allowed senders for the email channel (UC-2c), so inviting someone is also how they get to mail in scans.

Only directors see this section. It is WorkOS's own members table embedded in the page, themed to match the app, and for now its text is in English. We want it in Norwegian as soon as WorkOS's widget SDK supports that (see *Future considerations*).

### UC-7b: My profile and my invitations

A member opens the user menu and picks **Min profil**. The page shows their first and last name, which they can change and save, their email address, and the organizations they are in with their role in each (*Administrator* or *Medlem*). The email address can't be changed here yet.

The director of a second band invites someone who already uses Notegruva. The invitation email still works, but the member doesn't need it: **Invitasjoner** in the user menu shows a count, and the page lists each pending invitation sent to their email address, with the organization, who sent it and when it runs out. **Bli med** makes them a member and switches the app to that organization; **Avslå** withdraws the invitation, and the director sees it as withdrawn in the members table. Only invitations to the exact address they are signed in with are shown.

Someone with no organization yet, or several and none chosen, sees their pending invitations at the top of the page, above the demo offer or the organization picker, with the same two buttons. So a person who was invited, but signed in without the email's link, is not offered a demo when a band is waiting for them.

### UC-8: Try Notegruva without an organization

Someone hears about Notegruva and signs in, but no ensemble has invited them yet. Instead of a dead end, they get a demo: they type the name of their band or choir and click **Start demo**. That makes an organization of their own, with them as its director, and takes them straight to the home page.

A demo has room for **three note sets**. Every set counts, whether it came from a drop or *Nytt tomt notesett*, and deleting one does not give the slot back, so the demo can't be reused forever. A drop that starts with room left is sorted in full, even if it holds more songs than there is room for: nothing the user uploaded is thrown away. A banner on the home page and on *Filer* shows how much is used. Once the room is gone, new uploads and new sets are refused, and the banner says to contact `hei@notegruva.no`. Everything already made stays usable: review, approve and sync work as usual.

Email and SFTP are shown under *Innstillinger* but locked: a demo only uploads in the browser. The tabs say what the channel does and that it needs full access.

Each new demo emails the Notegruva team (who, which org), so we can follow up. To give an org full access, the team opens it in the WorkOS dashboard and changes the metadata `plan` from `demo` to `full` (or deletes the key). The app picks it up within a minute. There is no admin app for this yet; WorkOS is the one place to see and change it. Orgs made by us (not through the demo) have no `plan` key and always have full access.

The screen also says that someone whose band already uses Notegruva should ask the director for an invite instead. An invitation that is already waiting is shown above the demo (*UC-7b*).

### UC-9: Tell Notegruva what went wrong with a note set

A member opens a set and sees something off: a voice read as the wrong instrument, a page that is missing, a title that is wrong. They click **Gi tilbakemelding** in the set's action bar, write what they saw in plain words, and send it. Any member can do this, in a demo org too.

The message is emailed to the Notegruva team (`hei@notegruva.no`), with who sent it, the organization, the set's title and a link to the set, so the team can open it straight away. Reply-to is the member, so the team answers with a normal reply. The text is not stored in the app: the email is the record (the manual action log only notes that feedback was sent). If sending fails, the dialog says so and keeps the text, so the member can try again.

### UC-10: See what the organization costs

The pilot pays what the machines cost and nothing on top, so its directors can see that cost. Under *Innstillinger* → *Kostnad* they see one month at a time: the total so far, and what it is made of (fixed costs, reading pages, reading music, AI, publishing, work on deleted note sets, storage). Two lists open under it: what the fixed costs are, and the note sets that were worked on in the month with what each cost. Earlier months are links at the top.

The numbers are worked out from what the app measures, at list prices and without VAT. The page says so, and that it is not an invoice.

Only directors see the tab, only in an organization where the team has enabled it (the WorkOS Feature Flag `costs`), and they see only their own organization. A demo never has it. It shows direct cost, so it is for organizations that pay direct cost. When an organization later pays a margin, the tab must show its price instead; that is not built.

### UC-11: A band stops using Notegruva

A band that stops keeps its data for 3 months and pays only for storage in that time, so it can come back or ask for its notes. Then everything it left is deleted: its note sets and pages, the scans and PDFs behind them, its email log, approved senders, SFTP login and saved Styreportalen login, its usage and cost counts, and the organization itself in WorkOS with its memberships. A member who is in no other organization loses their login too. What the band published to Styreportalen stays there: that archive is the band's own.

The owner does this with a script, never the app: it first shows what it would delete and how many bytes, and deletes only when told again.

## Data model

```
NoteSet
  id (nanoid)
  title (nullable — auto-detected or manual)
  composer (nullable text[] — auto-detected or manual)
  lyricist (nullable text[] — auto-detected or manual)
  arranger (nullable text[] — auto-detected or manual)
  recordingArtist (nullable text[] — auto-detected or manual)
  metadata (JSON — additional extracted metadata)
  expectedInstruments (JSON — instruments listed on overview pages)
  coverFileId (reference to the cover page file)
  pipelineStatus (file_processing → deduping → analyzing → storing → done | failed)
  analyzedAt (nullable: when the set last got a finished result; it keeps that result while it is analyzed again)
  storageMode (local | remote)
  externalId (nullable — the destination archive's id for the synced entry)
  externalUrl (nullable — direct link to the synced entry)
  externalIngestedAt (nullable — last successful sync timestamp)
  externalIngestStatus (idle → queued → running → done | failed — sync state, separate from pipelineStatus; queued waits for the server's sync queue)
  externalSyncCheck (nullable JSON: the check before one set's upload while it runs or waits for the director's answer)
  externalSyncRequest (nullable JSON: what the director confirmed for a queued sync: voices to create, the entry to add to)
  externalIngestQueuedAt, externalIngestRunId, externalIngestHeartbeatAt (the sync queue's order, the run that owns a running sync, and its last sign of life)
  externalIngestProgress (nullable JSON: how far a running sync is, for the pages that show it)
  externalIngestError (nullable JSON — structured failure detail)
  externalIngestWarnings (nullable JSON: parts the last sync left out because the archive lacks their voice, or whose old file it could not delete)
  externalParts (nullable JSON: per uploaded part, its voice, the archive's file id and a fingerprint of its pages in the order they were sent, so a re-sync sends only the difference; since December 2026 also each sent page's id and hash, so a re-sync can say which page changed)
  voiceSummary (nullable JSON: { found, total, missing[], short[], hasOverview, scoreOnly },
      what the last analysis or manual voice edit found; lets the list pages
      tell "Mangler stemmer" from "Til gjennomgang")
  (The status is derived, never stored: see
      docs/spec.md, *Note set status*)
  createdAt, updatedAt

File
  id (nanoid)
  noteSetId → NoteSet
  originalName, mimeType, fileSize
  sortOrder
  status (pending → processing → done | failed)
  errorMessage
  rawBlobUrl (page image; the cleaned page once processed)
  originalExpiresAt (nullable: until when the original can be viewed)
  scanCut (nullable JSON: the edge of the scan frame the ink runs up to, and how close)
  cleanedBlobUrl (processed version)
  previewBlobUrl (thumbnail)
  cleanAnalysis (JSON — orientation, skew, crop, isBlank)
  duplicateOfId (self-reference — if this is a duplicate of another file)
  versionPickedAt (nullable: when a member picked this version with "Bruk denne"; it stays in use after a new analysis)
  ignoredAt (soft-delete)
  ignoredSource (auto | manual: who last decided; a member's decision survives a re-run)
  rescanRequestedAt, rescanRequestedBy (nullable — "Trenger ny skann"; does not count on a duplicate or ignored page)
  pageApprovedAt, pageApprovedBy (nullable: "Godkjent" on this version; one verdict per page with rescan and ignored, and one approved version per page)
  pageCategory (overview | instrument | cover | score: overview is the instrument list, score a page of the full score)
  pageCategorySource (auto | manual)
  assignedInstrument (JSON — name, key, voice, group)
  assignedInstrumentSource (auto | manual)
  batchDocumentId (nullable → IngestBatchDocument: the uploaded file this
      page came from, kept after sorting moves the page to another set)
  createdAt, updatedAt

StageRun
  id (nanoid)
  stage (orient | clean | extract | dedupe | analyze | store)
  fileId (nullable — null for note-set stages)
  noteSetId → NoteSet
  status (blocked → pending → processing → done | failed)
  result (JSON — stage-specific output)
  error
  createdAt, updatedAt

OrgInbox
  orgId (primary key — one inbound address per organization)
  token (unguessable; the address is <mailbox>+<token>@<ingestion domain>)
  createdAt, rotatedAt

EmailDelivery
  id (nanoid)
  orgId (nullable — an unknown address belongs to no org)
  toAddress, fromAddress
  subject, messageId
  status (accepted | rejected_unknown_address | rejected_sender | rejected_no_attachments | failed)
  reason (nullable — the text the sender was bounced with)
  noteSetId (nullable — the set this delivery created)
  attachmentCount
  heldUntil (nullable — while set, the attachments are kept and replayable)
  heldFiles (nullable JSON — the parked attachments)
  receivedAt

SftpAccount
  orgId (primary key: one SFTP login per organization)
  username (unique, typed into the printer)
  passwordHash (scrypt; the password itself is shown once and never stored)
  createdAt, rotatedAt, lastLoginAt

OrgUsage
  orgId (primary key)
  noteSetsCreated (every set the org has ever made; never lowered, drives the demo limit)
  updatedAt

StorageUsage (counted once a day)
  day, orgId (primary key)
  bytes

IngestBatch
  id (nanoid)
  orgId
  channel (upload | sftp | email)
  titleHint (nullable: an email subject, used where no title can be read)
  outcome (the note sets the batch produced or added to)
  status (open → closed → grouped)
  quietAt (when the batch counts as complete if nothing more arrives)
  stagingNoteSetId (the set files land in until grouping)
  closedAt, groupedAt, notifiedAt
  createdAt

IngestBatchDocument
  id (nanoid)
  batchId → IngestBatch
  name, size
  sortStart (first sort_order of this file's pages, so pages and their
      split slices can be traced back to the uploaded file)
  receivedAt

NoteSet
  ... ingestBatchId (nullable: the batch this set came from)
  ... ingestTitle (nullable: the OCR title sorting matched on, until analysis names the set)
  ... reviewReason (nullable: no-title | ambiguous; set means "Trenger tilsyn")
  ... reviewCandidates (nullable: note set ids it might belong to)
  ... pagesAddedAt (nullable: last time sorting added pages to this set)
  ... lastOpenedAt (nullable: last time a member opened the set's page;
      drives the "Ny" / "Nye sider" markers)

ExternalSession
  id (nanoid)
  orgId, portal (the keyed destination — e.g. "styreportalen")
  storageState (JSON — reusable login session, with IndexedDB, captured by the password login or the in-app bridge)
  capturedAt
  lastSeenValidAt (nullable — last time the session was confirmed valid)
  loginEmail, loginSavedAt (nullable — set while a saved login is in WorkOS
      Vault; the password itself is only there, never in our DB)

ExternalBulkSync
  orgId (at most one per organization)
  run (JSON: a bulk upload while it is checked or waits for the director's
      answer: its sets in order, the pages chosen, and the question: voices the
      archive lacks, each set's entry choice. Gone once the sets are queued)
  updatedAt
```

## Future considerations

- **Additional destination connectors** — new `NoteSetSink` implementations for archives beyond Styreportalen (each new vertical = a new connector). The destination is replaceable by design.
- **API-based sync** — replace the browser-automation connector with a direct API integration where the destination exposes one (`ApiSink` behind the same `NoteSetSink` interface), removing the browser-automation dependency.
- **PDF export** — combine selected parts into a single PDF as an alternative output alongside archive sync.
- **Norwegian members table** — the embedded WorkOS members table (UC-7) is English only, because WorkOS has not yet published the translation package its widgets need. Switch it to Norwegian as soon as the SDK supports that.
- **Multi-ensemble** — support for multiple ensembles (bands, orchestras, choirs, schools) within one deployment.

(Searching, browsing, and sharing parts with musicians are the *destination archive's* job, not Notegruva's — this tool's responsibility ends once a set is synced.)

### Notestudio
Players with ordering rights can choose Homr + OpenAI to add percussion cues, dynamics and articulations to a new reading or a selected saved Homr version. They review cost and pages first and get a separate draft.

Notestudio identifies pitched and unpitched percussion separately and lets players audition other band instruments.

Directors can review source pages before ordering, exclude duplicates, audition accidental corrections, select them individually and save tuning or corrections as approved part versions. Earlier versions remain available. Reopening a part and assembling a new score prefer the approved version.

In Notestudio the mixer adjusts each pitched part by semitones for playback. A score can highlight possible clashes for review. Written notes stay intact.

From the player, **Tilbake til Notestudio** shows the same selection of voices and versions. **Fortsett i spilleren** returns to the current work, including unsaved edits in this tab. From the list, **Tilbake til notesettet** leaves the studio. Directors can use **Rediger tittel** to correct the title of the whole set.

Members can edit dynamics, hairpins, slurs, ties, accents, staccato, rehearsal marks and line breaks in a part. They can switch between the written systems and automatic layout.

Members open saved versions or local MusicXML, listen, edit, suggest changes to a stored part and export PDF or MusicXML. Directors select one, several or all processed voices, review an estimate and confirm a background reading. They can save revisions, approve one without discarding alternatives, assemble a score from aligned voices and extract individual parts from a score. A scan is always a draft to verify.

Directors can preview how many pages an OpenAI order reuses and the estimated charge for the remaining pages. They can explicitly request a fresh reading. When a score excludes parts with different measure counts, a director can separately order a check against the score length. The result is a draft. Only matching lengths can join the score.
