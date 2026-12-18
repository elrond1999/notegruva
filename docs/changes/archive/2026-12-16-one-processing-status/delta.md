# Delta: One status while a note set is processed, the same everywhere

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched.

## docs/use-cases.md

### Added: *Core concept: Note sets* → *Status*, after the paragraph that starts "Alongside these, **Feilet** marks a set"

While a set is *Behandles* it is at one of four steps: **Leser sidene**, **Ser etter like sider**, **Finner stemmene**, **Lagrer**. Every place that says how far a set has come uses these words: the set's own page, the list behind the pill in the top bar, the set's row on the home page, and the tooltip on the status badge. A step never has two names, and a page never says the same status twice.

### Changed: *Workflow* → *2. Upload files*, the paragraph that starts "While an upload or the pipeline is running"

Was:

> While an upload or the pipeline is running, the detail page hides the metadata section (cover, title, composer, arranger …), since it is empty or half-filled until the pipeline writes it, and gives the space to a single narrow, centred progress indicator instead. The metadata section returns once processing finishes. The voice table keeps its full width, since it is what the director scans for missing parts.

Becomes:

> While an upload or the pipeline is running, the detail page hides the metadata section (cover, title, composer, arranger …), since it is empty or half-filled until the pipeline writes it. The metadata section and the voice table show once processing finishes. While files are still being sent from the browser, the upload's own progress takes that space. From then on the status line alone says how far the set has come: the badge *Behandles*, the step it is on, "Steg 3 av 4", and a thin bar below. While the pages are read it also counts them ("Leser sidene, 34 av 36"). The pages follow right under it, so the director can look at them while the rest runs. **Last opp til Styreportalen** is not shown until processing has finished.

### Changed: *Workflow* → *5. Synchronize to the archive*, the paragraph "What runs is visible on every page"

Was:

> *Behandles* (each set with its step)

Becomes:

> *Behandles* (each set with its step, in the same words as on the set's page)

### Changed: *Workflow* → *6. Browse the working set*, the sentence on a set that is uploading

Was:

> A set on its way to Styreportalen shows the step the upload is on and a progress bar in place of the voice squares, or *Venter på tur* while it waits behind another set, so the director can see which set is leaving and how far it got without opening the header's pill.

Becomes:

> A set being processed shows its step ("Finner stemmene") in place of the voice squares. A set on its way to Styreportalen shows the step the upload is on and a progress bar there, or *Venter på tur* while it waits behind another set, so the director can see which set is leaving and how far it got without opening the header's pill.

## docs/spec/note-set-status.md

### Added: *Note set status*, two new paragraphs before *Rescans*

**Processing steps.** A set that is `processing` is at one of four steps, one per non-terminal `pipeline_status`: `file_processing` (1, "Leser sidene"), `deduping` (2, "Ser etter like sider"), `analyzing` (3, "Finner stemmene"), `storing` (4, "Lagrer"). The words and numbers live in one place, `processingStep()` in `lib/note-set-status.ts`, and no component has its own. `noteSetStatusDetail` returns the step's text for a `processing` set, which is how it reaches the home page's row, the badge's tooltip on the home page and in the files view, and the status line on the set's page. The pill's list (`processingLine` in `activity-model.ts`) calls `processingStep()` too.

On the set's page the status line (`status-line.tsx`) adds "Steg 3 av 4" and a bar in four parts. The first part is half the bar and fills with the share of pages that are read; the others are only done, running or waiting, since nothing measures how far they are. The page count ("34 av 36") shows only there, because the pill is refreshed on another timer and would show another number. The upload button is left out, not disabled, while `pipeline_status` is not `done`, pages are still being sent or a page is being read again.

## docs/spec/external-sync.md

### Changed: *The activity pill*, when the pill asks

Was:

> The pill polls every 10 s while anything runs and every 30 s otherwise, not at all in a hidden tab, and at once when a page queues a sync (`nudgeSyncQueue`), on navigation and when the tab comes back.

Becomes:

> The pill polls every 10 s while anything runs and every 30 s otherwise, not at all in a hidden tab, and at once when a page queues a sync (`nudgeSyncQueue`), when the open set's page sees a new processing step, on navigation and when the tab comes back. The other way round, when the pill's answer has another step for the open set than its page shows, the page asks at once. The home page and **Filer** join in the same way: while they list a set being processed they refresh at once when the pill or the set's page sees another step for it, and they tell the others when their own refresh brings a new one. Each asks only when what it shows differs, so a new step costs at most one extra request from each place, and they never stay apart for a whole interval.

### Changed: *The activity pill*, the popover's groups

Was:

> The popover groups the work (*Kommer inn*, *Behandles*, *Til Styreportalen*).

Becomes:

> The popover groups the work (*Kommer inn*, *Behandles*, *Til Styreportalen*). A set under *Behandles* shows its step in the shared words, with its number ("Finner stemmene, steg 3 av 4"; see *Note set status* → *Processing steps*).

## docs/spec/processing-pipeline.md

### Changed: *Client safe-to-leave contract*, the pace of the loop

Was:

> - The loop runs every 3 s for its first minute, then every 10 s.

Becomes:

> - The loop runs every 3 s for its first minute, then every 10 s. It also asks at once when the activity pill reports another step for the set than the page shows (*The activity pill*).
