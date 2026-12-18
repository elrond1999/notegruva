# Delta: Require corroboration before suggesting a split

## docs/spec/batch-ingestion.md

### Added: Under Detecting a mixed set

Strip page-number noise from automatic credits without editing manually entered metadata. Require two supporting pages for a title used as cluster evidence. Restrict publisher evidence to copyright and publishing lines. Retain supported cover boundaries. Hide a stale split suggestion only if every group shares a filename-derived header and there are no corroborated competing titles. Require matches on at least half the pages of each group or on at least five pages covering two thirds of the set. A separated page counter may follow a matching title. Preserve numbers embedded in work titles. Keep manual splitting available.
