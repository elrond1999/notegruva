# A clipped copy loses to a whole one

Status: done
Date: 2026-12-14

## Why

In *Highlights From GREASE* (scanned 2026-11-22) every part was scanned two or
three times. One of the scan files was of paper copies that had been cut on the
left before they were scanned: "ARITONE SAXOPHONE", "hlights from Grease",
"PAUL MURTH". The set showed those copies, and the owner had to pick a less cut
version by hand, voice after voice (9 voices on 2026-12-14).

The scan check (`files.scan_cut`) does not see this. It looks for ink at the
edge of the scanner's frame, and this scan was A3: the cut sheet lay well
inside it. So both dedupe steps saw no difference between the copies and kept
the earliest, which was often the cut one.

## What changes

Of two or more copies of one page, the set shows the one whose text is
complete. Each copy is compared with the other copies of the same page, line by
line on its OCR text: a copy whose lines lack letters at the start or the end
that another copy has ("hlights from Grease" against "Highlights from Grease")
is clipped. The copy that lost the fewest letters is shown, when it is clearly
fewer than the copy that would be shown today.

It is a rank, like the scanner cut: after a member's approval and after the
scanner cut, before scan order. A member's pick still wins over it, and a page
that loses hands its place and any voice a person set to the copy that wins,
once, as a cut page does today.

## Out of scope

- Telling the director. A clipped copy gets no **Avskåret?** mark and no email.
  The set just shows the better copy; the clipped one stays one of the page's
  versions.
- A page scanned only once. With no second copy there is nothing to compare,
  and a clipped label is handled by the cut-label reading (fixed in this same
  PR as a bug fix: "ARITONE SAXOPHONE" now reads as Baritone Sax).
- Pages with too little text to compare (a page of music with no header). Their
  copies keep the order they have today.

## Decisions

- Text, not pixels (2026-12-14). Both copies are already OCR'd, the lines are
  stored, and a lost letter is exactly what a person notices. A pixel measure
  (where the staves start) would need the images again and a cut photocopy
  has no frame edge to measure against.
- Only lines of 8 characters or more count, and a line counts only when the
  other copy's line holds it whole and is at most 12 characters longer: short
  lines ("mf", "A") and a different line that happens to start the same way
  say nothing.
- Tuned on all of production (2026-12-14). The first version, which summed
  each copy's losses against every other copy over all its lines, switched 99
  pages in 29 sets, nearly all OCR noise ("5 in tempo" against "in tempo",
  notes read as "aaaa"). Three limits took it to 7 pages in 3 sets, each a real
  cut: only letters cut inside a word count; only the header and footer lines
  (top quarter, bottom eighth) are read; and the copy in use is compared with
  each other copy head to head, not summed over a group.
- Measured on *Highlights From GREASE* with `diagnose/twin-clip.mts`: of the 9
  pages where the owner picked a version, the rule makes the same pick on 5.
  On the other 4 the cut copy lost 0 to 3 letters of what OCR read, under the
  margin; the owner's picks stay, since an approval ranks first.
- The margin is 4 letters (owner, 2026-12-14). Copies of one uncut scan differ
  by 0 to 3 head to head; the real cuts found show 4 to 6.
- The rank sits after the scanner cut and before "a person placed it", as the
  scanner cut does: a clipped copy a person placed hands its place and voice to
  the whole one (2026-12-14).

## Open questions

None. Approved 2026-12-14: margin 4 letters, and a sweep of every set after
the build (dry run first, then re-run the sets that change).
