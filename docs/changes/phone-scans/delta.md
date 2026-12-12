# Delta: Faint phone scans

## docs/use-cases.md

### Changed: 3. Automatic processing

Was:

> 2. **Clean** — crop to content, remove bleed artifacts

Becomes:

> 2. **Clean** — crop to content and remove bleed artifacts. On faint scans with clear staff patterns, darken the music, straighten bowed lines and correct perspective where the staff margins support it. Preserve marks near the edges.

## docs/spec/processing-pipeline.md

### Changed: Clean (`packages/core/src/clean/`)

Was:

> Crops to content and removes artifacts.

Becomes:

> Clean chooses between two paths before cropping. The usual crop, bleed, edge-line and shadow trims below handle crisp pages, blank pages, colour covers and pages without reliable staff geometry.
>
> **Faint music scans.** On a light page with mostly faint ink, require consistent staff patterns in multiple bands. Lift the paper towards white and darken the ink while keeping intermediate shades. Use the measured curvature to straighten the staves. Fit the left and right staff margins across systems independently of the curvature estimate. Skip perspective correction if the margins are parallel, too few systems agree or an outlier drives the fit.
>
> This path retains the page margins except for clear scanner borders. Fill newly exposed areas with white. Clear a shadow touching the crop only when it fades into the paper. Preserve isolated strokes on every edge. Both paths run the structural checks on the resulting image and leave the source untouched.
