# Notegruva: Technical Specification

The specification is the source of truth for **how the application works technically**: runtime environments, architectural decisions, and how specific problems are solved. Code is a best-effort implementation of what is described here.

It is split by area into the files under `docs/spec/`. This file is the index. Read the files for the areas your change touches before making changes; update them when a change alters the architecture or approach (through a change folder, see `docs/changes/README.md`).

See `docs/use-cases.md` for what the application does and why.

## Finding a section

Code comments and other documents point here by section name, like `docs/spec.md` (*Deploys and shutdown*). The list below names each file, its sections (bold) and their subsections (italic). A name that is not in the list is a deeper heading: `grep -rn "<name>" docs/spec/` finds it.

A reference from one section to another (*Batch ingestion* → *The sweep*) works the same way across files.

## Files

### `docs/spec/architecture.md`

Where the code runs, which packages exist and how they depend on each other, and the rules for adding a dependency.

- **Runtime environments**: *Web app (Next.js on Fly.io)*, *Marketing site (static, on Cloudflare Pages)*, *Email worker (Cloudflare Worker)*, *SFTP gateway (Fly app)*, *OMR service (Fly app)*, *CLI (local Node.js)*, *Operator commands (local Node.js)*, *Worker (local development polling)*
- **Dependency policy**: *Allowed by default*, *Allowed with care*, *Disallowed*, *Build-time / dev-only exceptions*, *Process*
- **Package architecture**: *Dependency direction*, *What lives where*, *Swapping a provider*

### `docs/spec/processing-pipeline.md`

What happens to one page from upload to a sorted part: the stages, the rules that read instrument, voice, title and page type, and how a set is analysed.

- **Processing pipeline**: *Pipeline definition*, *Stage details*, *Pipeline orchestration in the web app*, *Fast requests on the web machine*, *Ingestion: pull queue & autoscale*, *Deploys and shutdown*, *Pipeline timing & telemetry*, *Re-run entry points*

### `docs/spec/ocr-and-images.md`

How text is read from a page, how a page with several voices is split, and how PDFs and images are handled.

- **OCR strategy**: *Engine hierarchy*, *Text parsing pipeline*, *Voices made by hand*, *Renamed voices*
- **Multi-voice page splitting**
- **PDF handling**
- **Image processing**

### `docs/spec/batch-ingestion.md`

How many files uploaded together are queued, processed by the worker fleet and sorted into note sets.

- **Batch ingestion**: *Batches*, *The sweep*, *Grouping*, *`groupPages`: segments and songs*, *`matchExistingSet`*, *Placing a group*, *Unsorted pages*, *After analysis*, *Review ("Trenger tilsyn")*, *Selecting several things*, *Moving some pages between sets ("Flytt til…")*, *Gathering pages by a line of text*, *"Ny": what nobody has looked at*, *Scan check*, *Notification*, *Evaluating grouping*, *The files view*

### `docs/spec/email.md`

How scans sent by email become uploads, and the mail the app sends.

- **Email ingestion**: *Addressing*, *The three gates*, *What becomes a note set*, *Approving a sender, and holding their mail*, *The delivery log*, *Size ceiling*, *Notes that arrive as a link*
- **Outbound email**

### `docs/spec/sftp-ingestion.md`

How a printer uploads scans over SFTP.

- **SFTP ingestion**: *Why SFTP, and not FTP or SMB*, *Credentials*, *The gateway contract*

### `docs/spec/organizations.md`

Sign-in, organizations, roles and members.

- **Organizations and members**: *Demo orgs*, *Organization feature flags*, *Model vendors get text, never a page*, *AI is opt-in per organization*, *Music reading is opt-in per organization*, *Pages shown to a development agent*, *The data processing agreement*, *Deleting an organization*

### `docs/spec/note-set-status.md`

The states a note set moves through and what each one allows.

- **Note set status**: *Rescans*, *Page review*, *Page order within a voice*, *Missing songs in a song book*, *Putting a page on a voice*, *Pages with no voice*

### `docs/spec/external-sync.md`

How a finished note set is pushed to the band's archive (Styreportalen).

- **Synchronization to an external archive**: *The sink abstraction*, *Routes & sessions*, *The activity pill*, *Sync queue*, *Schema*

### `docs/spec/storage-and-database.md`

Where files and rows live: blob storage and the Postgres database.

- **Storage**: *Blob storage abstraction*, *Blob categories*, *Original scans*, *S3 provider (production)*, *Local provider (development)*, *Storage mode selection*
- **Database**: *Technology*, *Schema*, *Manual action log*, *Migration strategy*, *Key design decisions*

### `docs/spec/operations.md`

Environment variables, diagnostics, and the alerts that tell the owner something is wrong.

- **Configuration**: *Environment variables*
- **Diagnostics**
- **Operational alerting**: *Cost alerts*, *The email Worker*
