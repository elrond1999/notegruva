# Delta for review of voice suggestions from saved OCR

## docs/use-cases.md

### Added under UC-6

> In *Ukategorisert*, **Foreslå stemmer fra OCR** runs the current classifier on the set's saved OCR. The director sees each suggested voice beside its page and chooses which suggestions to use. Pages with a voice, a review verdict or a manual decision keep their place.

## docs/spec/processing-pipeline.md

### Added under Re-run entry points

> **Foreslå stemmer fra OCR** is a preview of the deterministic classifier on stored extract results. It reads no image blobs and calls no OCR engine or external model. The server checks the selected suggestions again before writing. It only places completed pages that lack a voice, omitting duplicates, ignored and reviewed pages, pages marked for rescan and pages categorized by hand. It refreshes the voice summary after the selected pages are placed.
