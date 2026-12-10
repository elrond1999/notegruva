# Delta: the cut-off check measures in millimetres

## docs/use-cases.md

### Changed: Scans cut off by the scanner

Was:

> One sheet proves little: a cover printed to its edge or a sheet fed askew looks the same.

Becomes:

> A page counts as cut only when its print starts right where the scanner's own white border ends, about 3 mm from the edge of the scan. A page that is printed close to its edge, but whole, is not marked. One sheet still proves little: a cover printed to its edge or a sheet fed askew looks the same.

## docs/spec/batch-ingestion.md

### Changed: Scan check

Was:

> A page is flagged when ink starts within 1.4% of the frame's size from an edge. The result goes in `files.scan_cut` as `{ edge, gap }`.

Becomes:

> A page is flagged when the white between an edge and the first ink is at most 3.1 mm (`MAX_GAP_MM`). That is the scanner's own band, 3 mm on every edge whatever the format: what is cut starts right where the band ends, and a page that is only printed close to its edge has more white than that. The frame's size in mm comes from the PDF page (`extractPageImage` returns it with the image), since the image alone does not tell A3 from A4. A page with no known size (an image file) is not judged. Until 2026-12-10 the limit was 1.4% of the frame's size, 5.9 mm on A3, which marked 88 of 214 whole pages that day and sent a false email. Of the 550 pages marked by then, the new limit keeps 238. The result goes in `files.scan_cut` as `{ edge, gap }`, the gap as a share of the frame.

Was:

> One page proves little: covers printed to their edge and sheets fed askew are flagged too (a few in every long A3 session).

Becomes:

> One page proves little: covers printed to their edge and sheets fed askew are flagged too.

Was:

> Replayed on all 33 scans this fires on the Letter sessions and on no A3 one.

Becomes:

> Replayed on 2026-12-10 on every scan stored since the check began, this fires on the two Letter sessions and one A4 upload, and on no A3 one.

Was:

> A long session hides a badly cut file (two files of 2026-11-22 were cut on 57% and 68% of their pages, the session on 13%), so for a batch

Becomes:

> A long session hides a badly cut file, since the scanner's format can change between two files, so for a batch

Was:

> Pages with no source PDF (single image uploads, voice slices) are skipped.

Becomes:

> Pages with no source PDF (single image uploads, voice slices) are skipped. `pnpm ops recheck-scan-cut` reads the pages that have a mark again, from the source PDF, and removes the marks the check no longer makes. It is a dry run without `--execute`, and sends no email.
