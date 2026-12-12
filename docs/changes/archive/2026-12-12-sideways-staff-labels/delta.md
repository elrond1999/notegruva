# Delta: Read text in every direction

## docs/use-cases.md

### Changed: Page types → Score

Was:

> Notegruva tells it from an instrument list by how the names sit on the page (a score's names stand a staff apart down the left margin; a list's are packed line under line, under a heading like "Instrumentation").

Becomes:

> Notegruva tells it from an instrument list by how the names sit on the page (a score's names stand a staff apart down the left margin, also when they are printed on their side; a list's are packed line under line, under a heading like "Instrumentation"). Notegruva reads text in every direction on a page, so a name printed sideways or upside down is read too.

## docs/spec/processing-pipeline.md

### Added: Extract, after the *Margin text* bullet

> - **Turned text** (`turned-lines.ts`, `readTurnedLines`): a page can print text in other directions than across. Some scores print each staff's name turned 90°, reading bottom to top, just left of the staff (*That's Entertainment*, Bill Moffit's Soundpower Series: 13 wind staves labelled this way). The page's OCR reads only text that runs across. So after orient has turned the page upright, extract reads the whole page three more times with Paddle: turned 90° (for text that reads bottom to top), -90° (top to bottom) and 180° (upside down), in parallel with the other passes. Every line read is stored as read in `turnedLines` (`{ text, turn, centerX, centerY, height }`, the place on the upright page, `turn` one of 90, -90 and 180). A turned pass on a page with no such text reads the music as letters, so the lines are kept apart from `rawLines`: titles, credits, part labels and grouping never read them. Paddle may read several labels as one line ("Eb SAXES CLARS FL."). A failed pass only loses its lines. Pages extracted before this have no `turnedLines`. On a 4048 px wide page on a laptop the three passes took 0.6 to 0.8 s each, against 1.2 s for the pass across.

### Changed: Score pages and instrument lists → Telling them apart

Was:

> A *score* has **staff labels**: three or more instrument names in the left margin (starting in the left 22% of the page, ending before 35%, so a line of prose does not count), and the median gap between them, in label heights, is 1.8 or more.

Becomes:

> A *score* has **staff labels**: three or more instrument names in the left margin (starting in the left 22% of the page, ending before 35%, so a line of prose does not count), and the median gap between them, in label heights, is 1.8 or more. Or three or more different instruments named in the page's `turnedLines` (extract, *Turned text*), counted over all of them, since one line can hold several labels. Those instruments count as the score's staff labels do for the expected voices.
