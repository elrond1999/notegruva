# Delta: Reduce false scan warnings near printed text

## docs/spec/batch-ingestion.md

### Added: Under Scan check

Check every suspect edge independently. Discount readable text only where the outermost ink tapers, the line has gaps between glyphs and there is substantially more ink inside it. Keep warnings for continuous staff lines, dense clipped text and ambiguous regions. If local OCR fails, retain the original evidence. Describe the finding as a possible cut and ask the reviewer to check that edge.
