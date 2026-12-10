# The cut-off check measures in millimetres

Status: done
Date: 2026-12-10

## Why

On 2026-12-10, 88 of 214 pages got **Avskåret?**, and the members got an email
asking them to scan again in A3. The pages were whole, and they were scanned in
A3 already. A warning that is often wrong is soon ignored.

The scanner leaves a white band of 3 mm along every edge of the frame. Music that
is really cut starts exactly where that band ends. The check instead marks every
page with ink within 1.4% of the frame's size. On an A3 frame that is 5.9 mm, so
a page with its title printed 4 mm from the edge is marked too.

## What changes

- A page is marked only when the white at the edge is the scanner's own band,
  3.1 mm or less. The size comes from the PDF page.
- The email, the notices and **Avskåret?** work as before. There are fewer of them.
- The false marks already stored are removed by an operator command, after the
  owner's OK.

Every stored mark, judged again with the new rule:

| | today | 3.1 mm |
|---|---|---|
| pages marked | 548 | 230 |
| pages marked on 2026-12-10 | 88 | 10 |
| the two Letter scans that really were cut (2026-11-02, 2026-11-05) | both warn | both warn |
| A3 sessions that warn (2026-11-22, 2026-12-10) | 2 | 0 |
| the A4 upload of 2026-12-05 | warns | warns |

These numbers came from the gaps stored with the marks. The finished code read every
marked page again from its source PDF (a dry run, 2026-12-10): of 550 pages it keeps
238 and clears 312. It keeps 8 more than the estimate. A mark stores one edge, the
closest as a share of the frame, and on an A3 frame another edge can be closer in
millimetres. The other rows of the table came out the same.

Nobody has checked whether the A4 upload of 2026-12-05 is really cut. This change
does not touch it: its ink starts right at the edge.

## Out of scope

- How many pages it takes before an email goes out.
- Cuts in the white part of a sheet, which leave no ink at the edge. They stay
  unseen, as today.

## Decisions

- Millimetres, not a smaller percentage (2026-12-10): the band is 1.09% of a
  Letter frame's height and 0.72% of an A3's, so a percentage that finds the
  Letter cuts also marks whole A3 pages.
- 3.1 mm, not 3.0 (2026-12-10): the check reads rows of about 0.2 mm, and the band
  measures 3.02 to 3.04 mm. The next row is 3.2 mm or more, so nothing lies between.
- A page with no known size is not judged (2026-12-10): without the size there is
  no way to tell the band from a narrow margin. All 548 marks so far are on PDF
  pages.
- Accepted risk (2026-12-10): all scans so far come from one scanner model and one
  upload. A scanner with a wider band would cut pages and get no mark. Nothing
  seen so far does that.
- The two files of 2026-11-22 that gave the rule for single files no longer count
  as cut (2026-12-10): most of their marked pages have more white than the band.
  The rule stays, since a format can still change between two files.

## Open questions

None.
