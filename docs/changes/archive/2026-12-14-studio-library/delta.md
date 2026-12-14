## Replace in use-cases.md
On staging, members can open MusicXML, listen to individual parts or the ensemble, edit notes and download MusicXML and PDF. An administrator can order a paid reading of a single scanned part after reviewing its image and the estimated cost. The result is a draft to check against the scan.
## Replace in spec/organizations.md
The staging switch enables a signed-in editor without preloaded scores. Edits and playback stay in the browser tab. Opening the editor, importing files and uploading pages never trigger Notestudio transcription. Only a director in an organization with the WorkOS `ai` flag can confirm a paid read. The server opens a separate `withOrgFeature` scope, checks the selected file belongs to the active organization and reads its cleaned image. It sends one image to OpenAI with response storage disabled and no automatic retry. The server validates the returned events and constructs MusicXML. The response is private and uncached. No draft is written to storage.

## New use case
Members open saved versions or local MusicXML, listen, edit, suggest changes to a stored part and export PDF or MusicXML. Directors select one, several or all processed voices, review an estimate and confirm a background reading. They can save revisions, approve one without discarding alternatives, assemble a score from aligned voices and extract individual parts from a score. A scan is always a draft to verify.

## New specification
Notestudio uses the active organization's existing set and voice identities. Directors explicitly order the displayed list of page IDs. OpenAI requires the organization’s `ai` flag, director role, explicit confirmation and `store: false`. The confirmation distinguishes response storage from possible abuse monitoring logs. Local homr requires a configured reader and music permission. Jobs and versioned MusicXML are private PostgreSQL rows that cascade on set deletion. No automatic paid retry. Opening the library or importing a file never orders a reading.

## Add to spec/storage-and-database.md

### Notestudio
A `studio_versions` row belongs to a note set. Its voice key is the same instrument identity as the archive, `score` for the conductor score or a generated key for a separate imported part. An order stores the ordered cleaned-page IDs. The queue claims each version with a row lock, records page progress and token usage, and stores one MusicXML document on completion. The library loads metadata and fetches a selected version only within the active organization. One version per voice can be approved. A new reading, correction or import creates another version. Deleting the set cascades to the versions. PDF exports are created in the browser.
