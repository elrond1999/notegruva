# Read suspect edge text in both orientations

## docs/spec/batch-ingestion.md

### Scan check

Replace

> A page with no known size (an image file) is not judged.

With

> A page with no known size (an image file) is not judged.
>
> For a flagged edge with less than 60% ink on the first qualifying row, read the outer 5.5% of the page depth with local Tesseract (single block, at most 2,200 px wide, 1.5 seconds per read). Turn the edge to the bottom. If the first read finds no qualifying text, turn the strip another 180° and map the boxes back to scan coordinates. Keep the warning on OCR failure. Keep the existing scanner-border test unchanged. A curved dark edge or a white gutter alone grants no extra exemption.
>
> Two kinds of text qualify. A copyright block runs from a line containing “copyright” or © through a later “published by” or “all rights reserved” line in reading order. Every box in it must end more than two strip pixels from the scan edge. A single line needs mean word confidence of at least 90% and two adjacent words of at least three letters each. Measure the line on the grayscale scan reduced to at most 1,275 px wide, counting pixels below 128. Its outer box boundary must be more than two analysis pixels inside the frame and its last row within two pixels of the flagged row. Inside the box that row must contain ink, at most one quarter of the peak dark-pixel count on any preceding row of the line. The peak must be below 80% of the box width, leaving over 20% clear.
>
> Mask only the accepted boxes plus two analysis pixels on each side in the check's temporary bitmap. Recheck all four edges against the same 3.1 mm threshold. If the same edge still qualifies after masking, keep its mark. The stored image does not change.

Replace

> Both dedupe steps keep a page with `scan_cut` behind a copy without it (*Dedupe*, *Expected instruments*).

With

> Both dedupe steps keep a page with `scan_cut` behind a copy without it (*Dedupe*, *Expected instruments*). Clearing a mark removes that disadvantage. The next duplicate ranking can therefore show a different copy under the existing tie breakers. The text check itself neither picks a copy nor moves a page.
