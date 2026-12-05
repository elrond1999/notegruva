# The entry page (`/notearchive/noteset/<id>`)

Checked live 2026-10-20 on "Det går et festtog gjennom landet!" (`5bL4Ph9vZRhMLPoppxlR`).
Page object: `apps/web/src/lib/external/styreportalen/pages/entry.ts`.

- **Heading**: first `h1`–`h4` reads `<Arkivnummer> - <Tittel>` ("3 - Det går et festtog ...").
  An id that does not exist (deleted entry) renders the same page with
  `undefined - undefined` and "Notefiler (0)", no error, no redirect. A live entry shows that
  placeholder briefly while Firestore loads, so wait for the real heading before deciding.
- **File list** ("Notefiler (N)" tab): an **MUI DataGrid**, not a `<table>`.
  `.MuiDataGrid-row[data-id]` per file; `data-id` is the notefil's Firestore id (20 chars),
  stable, what a re-sync records as `notefilId`. Cells are `[role=gridcell]`: Filnavn (link
  to files.styreportalen.no), Info `<Instrumentgruppe> - <Stemme>` ("Saksofon - Alto sax 1"),
  Lenke, Skriv ut, pencil (`button.btn-link`). Footer: "Antall rader: 25".
- **Virtualized**: only rows in view render (17 of 25 seen). Narrow with the "Søk" input
  (MUI input, `placeholder="Søk"`) before looking for a row.
- **Rediger notefil**: the pencil opens a Bootstrap `div.modal.show[role=dialog]`, title
  "Rediger notefil": Filnavn input, Instrumentgrupper / Stemmer react-selects, green `+`,
  `Slett notefil` (btn-danger, left), `Avbryt` (btn-danger), `Lagre`. Opening and cancelling
  is safe. `Slett notefil` deleted the file in the live `replace` run (2026-10-20) through
  `deleteNotefil`'s native-confirm-or-SweetAlert2 handling; which of the two it was is not
  captured yet.
- **Deleting the entry**: the red `button.btn-danger` (`fa-trash`) top-right opens a
  SweetAlert2 popup "Er du sikker på at du vil slette det valgte notesettet?" with
  Avbryt / No / **Slett** (`.swal2-confirm`), then the portal goes to `/notearchive/notes`.
- **The search is remembered**: text typed into "Søk" on one entry shows up on the next entry,
  even after a full page load. On 2026-10-24 the user's Chrome still had "Alto sax 1" from a
  session days earlier, filtering the file list to "Antall rader: 0 av 1"; the value was in
  neither sessionStorage nor localStorage, so where it lives is unknown and a stored
  Playwright session may carry it too. `search()` always clears and refills the box, and
  `voiceLabels()` clears it before reading the whole list.
- **Reading every file**: `voiceLabels()` reads the voice of every row through
  `readGridRows` (`pages/grid.ts`), which scrolls the virtualized grid. The page has three
  `.MuiDataGrid-root` grids; the file list is the first.
- **Chrome `javascript_tool` gotcha**: returning a row's full attribute list, or
  `location.pathname` on this page, is replaced by `[BLOCKED: ...]`. Return named
  attributes only (`getAttribute("data-id")`).
- **Playwright `hasText` gotcha**: a row's text is its cells' text run together with no
  separator ("…Altosax 1.pdfSaksofon - Alto sax 1Last ned"), so a `\b<label>\b` regex
  on the row never matches. Filter `[role=gridcell]` instead (hit live 2026-10-20).
- **Load timing**: the grid and its "Søk" box render a few seconds after
  `domcontentloaded` (splash, then a spinner). Wait for the box before typing, or the
  search is silently skipped.
