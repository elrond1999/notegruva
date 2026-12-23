/**
 * Every operator command behind a loader, keyed by its name. `index.ts` loads
 * only the command named on the command line, so one command's imports (the
 * database, S3, WorkOS) never load for another. A key must equal its command's
 * `name`; `registry.test.ts` checks that.
 */
import type { OpsCommand } from "@/ops/define"

export const opsCommands: Record<string, () => Promise<OpsCommand>> = {
  "apply-sort-plan": () => import("@/ops/commands/apply-sort-plan").then((m) => m.applySortPlanCommand),
  "backfill-display-images": () =>
    import("@/ops/commands/backfill-display-images").then((m) => m.backfillDisplayImages),
  "backfill-pencil-marks": () =>
    import("@/ops/commands/backfill-pencil-marks").then((m) => m.backfillPencilMarks),
  "delete-org": () => import("@/ops/commands/delete-org").then((m) => m.deleteOrg),
  "music-pass": () => import("@/ops/commands/music-pass").then((m) => m.musicPass),
  "music-read-all": () => import("@/ops/commands/music-read-all").then((m) => m.musicReadAll),
  "music-reference": () => import("@/ops/commands/music-reference").then((m) => m.musicReference),
  "music-report": () => import("@/ops/commands/music-report").then((m) => m.musicReport),
  "read-margins": () => import("@/ops/commands/read-margins").then((m) => m.readMargins),
  "recheck-scan-cut": () => import("@/ops/commands/recheck-scan-cut").then((m) => m.recheckScanCut),
  "restore-cut-headers": () =>
    import("@/ops/commands/restore-cut-headers").then((m) => m.restoreCutHeadersCommand),
  "s3-usage": () => import("@/ops/commands/s3-usage").then((m) => m.s3Usage),
}
