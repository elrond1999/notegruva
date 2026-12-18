# Delta: Require corroboration before suggesting a split

## docs/spec/batch-ingestion.md

### Added: Under Detecting a mixed set

Strip page-number noise from automatic credits without editing manually entered metadata. Require two supporting pages for a title used as cluster evidence. Restrict publisher evidence to copyright and publishing lines. Retain supported cover boundaries. Hide a stale split suggestion when each group shares the same filename-derived header on at least half its pages and there are no corroborated competing titles. Keep manual splitting available.
