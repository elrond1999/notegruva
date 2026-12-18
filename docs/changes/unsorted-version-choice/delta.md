# Delta: Suggest likely sets across uploads and distinguish editions

## docs/spec/batch-ingestion.md

### Added: Under Suggestions

For an otherwise unmatched title, require at least 70% normalized edit similarity, matching numbers, a matching credit and a compatible expected part before suggesting a near match. Show distinguishing details when multiple sets fit. Keep ambiguous matches in the manual picker. Respect organization boundaries, existing exclusions and dismissals. Only a user action moves a page.
