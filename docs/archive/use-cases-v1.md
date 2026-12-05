# Notegruva

## Background

A marching band maintains a physical archive of sheet music — binders and folders of printed pages accumulated over years. Finding a specific part for a specific song means flipping through stacks of paper. Pages get lost, damaged, or misfiled. When a musician needs their part, someone has to dig through the archive manually.

The goal is to digitize this archive into a searchable, organized digital library via a web app.

## Actors

- **Band director** — manages the archive, scans and organizes sheet music
- **Section leader** — needs parts for their section before rehearsal
- **Musician** — needs their specific part for a song

## Core concept: Note sets

A **note set** is a named collection of scanned sheet music pages that belong together — typically all the parts for one song or arrangement. It's the digital equivalent of a physical folder in the binder.

Each note set has:

- **Title** — the song name (e.g. "Stars and Stripes Forever")
- **Arranger** — who arranged this version (e.g. "John Philip Sousa")
- **Files** — the individual scanned pages, each representing one sheet of music

The director decides which set a batch of scans belongs to, then drops them in. Metadata (title, arranger) is entered manually — no OCR-based guessing.

## Workflow

### 1. Create a note set

The director creates a new (empty) note set from the home page. They can name it now or later.

### 2. Add files

From the note set detail page, the director drops scanned images or PDFs:

- **Images** (PNG, JPG) are uploaded directly and become one file each.
- **PDFs** are split into individual pages automatically. Each page becomes a separate file in the note set.

All files go through the **clean pipeline** automatically after upload:

1. Upload to blob storage
2. Register in database with status `pending`
3. Clean worker picks it up — deskews, crops, adjusts orientation
4. Cleaned version stored, status becomes `done`

The director can keep adding files while cleaning runs in the background.

### 3. Review and organize

The note set detail page shows a gallery of all pages. Cleaned pages show the processed version; pending pages show the raw scan with a progress indicator.

The director fills in or corrects the title and arranger in the metadata sidebar. These fields auto-save as you type.

### 4. Browse the collection

The home page shows all note sets as a card grid, ordered by most recently updated. Each card shows the title, arranger, file count, and a thumbnail of the first page.

## Use cases

### UC-1: Digitize a batch of sheet music

The director sits down with a stack of sheet music and a phone or scanner. They create a note set for the song, then drop the scanned images into it. The clean pipeline processes each page automatically. The director fills in the title and arranger.

### UC-2: Digitize a multi-page PDF

A scanner produces a single PDF with many pages. The director creates a note set, drops the PDF in, and the system splits it into individual pages. Each page is cleaned independently and appears in the gallery.

### UC-3: Find a specific part

Before rehearsal, a section leader opens the app and finds the note set for the song they need. They browse the gallery to find their part.

### UC-4: See what's available for a song

The director opens a note set and sees all digitized pages at a glance — making it easy to spot which parts are still missing.

### UC-5: Re-scan a bad page

A page was scanned at a bad angle. The director drops the re-scanned image into the same note set. The old bad scan can be deleted from the gallery.

## Data model

```
NoteSet
  ├── id (nanoid)
  ├── title (nullable — "Uten tittel" if blank)
  ├── arranger (nullable)
  ├── createdAt
  └── updatedAt

File
  ├── id (nanoid)
  ├── noteSetId → NoteSet
  ├── originalName
  ├── mimeType, fileSize
  ├── sortOrder
  ├── status (pending → processing → done | failed)
  ├── rawBlobUrl (original scan)
  ├── cleanedBlobUrl (processed version)
  ├── cleanAnalysis (orientation, skew, crop, isBlank)
  ├── createdAt
  └── updatedAt
```

## Future considerations

- **Search** — filter note sets by title or arranger
- **PDF export** — combine multiple parts into a single PDF for printing
- **Missing part detection** — given a known list of instruments, flag which parts haven't been scanned yet
- **Page reordering** — drag to rearrange pages within a note set
- **Per-page metadata** — instrument and part number on individual files
