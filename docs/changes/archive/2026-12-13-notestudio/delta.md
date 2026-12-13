## Add to use-cases.md

### Notestudio
On staging, members can open MusicXML, listen to individual parts or the ensemble, edit notes and download MusicXML and PDF. An administrator can order a paid reading of a single scanned part after reviewing its image and the estimated cost. The result is a draft to check against the scan.

## Add to docs/spec/organizations.md

### Notestudio pilot
The staging switch enables a signed-in editor without preloaded scores. Edits and playback stay in the browser tab. Opening the editor, importing files and uploading pages never trigger Notestudio transcription. Only a director in an organization with the WorkOS `ai` flag can confirm a paid read. The server opens a separate `withOrgFeature` scope, checks the selected file belongs to the active organization and reads its cleaned image. It sends one image to OpenAI with response storage disabled and no automatic retry. The server validates the returned events and constructs MusicXML. The response is private and uncached. No draft is written to storage.
