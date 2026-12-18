# Delta: Download cleaned parts

## docs/use-cases.md

### Added: Download a copy, under Workflow after Page review

A member chooses **Last ned** on a note set. They can print the whole set as one PDF, download one part as a PDF or get a ZIP with one PDF per part. The dialogue shows the available parts, page counts and how many active pages are still unavailable. It explains that finished pages are included even before approval. Ignored pages and copies are omitted.

The member can keep reviewing while the file is prepared. A failed export can be retried. Downloading leaves the set, its approval and the external archive unchanged.

## docs/spec/note-set-status.md

### Added: Download a copy, under Note set status

A download is scoped to the signed-in member's organization. Check the set and requested part against that organization before reading any file. Check access again on retrieval. Only active, non-duplicate pages with completed processing and a cleaned image qualify. An empty selection yields no file. If any selected image cannot be read, fail the export rather than deliver a partial part.

List the cover and overview first, then parts using the voice table's names and corrected page order, then remaining pages under **Ufordelte sider**. Omit empty groups. Use the same groups for all formats. Give ZIP entries distinct, path-safe names. Deliver the attachment privately with caching disabled. No download changes the derived status of the set.

## docs/spec/processing-pipeline.md

### Added: Download preparation, under Fast requests on the web machine

The web machine checks access and records the selection. A worker assembles multi-page exports from cleaned images. The member can keep working while the file is prepared. Temporary files expire and are deleted. If the selected pages change before assembly completes, ask the member to refresh the selection.

## docs/spec/architecture.md

### Added: Download exception, under Offline cold-start splash

The service worker lets the browser handle requests to `/api/notesett/<id>/download` directly, even when Safari reports a navigation. The three-second splash timeout still applies to ordinary page navigations.
