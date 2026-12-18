## docs/use-cases.md
Directors can review source pages before ordering, exclude duplicates, audition accidental corrections, select them individually and save tuning or corrections as approved part versions. Earlier versions remain available. Reopening a part and assembling a new score prefer the approved version.

## docs/spec/storage-and-database.md
Correction batches lock the set and check the previous approval before storing new manual MusicXML versions atomically. Page subsets preserve source order and the worker verifies the full assignment. Repeated overfull homr percussion bars with one unambiguous duration candidate are repaired on the working copy for review. Leading expanded homr rests may be shortened on composition when the excess matches both repeat anchors of at least three parts and a strict majority. The order review flags parts with extra sheets.
