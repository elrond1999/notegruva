// Run another apps/web script (cost-report, a backfill, a one-off query)
// against the throwaway Postgres from `pnpm dev:db` instead of production.
// Scripts read DATABASE_URL, and `.env.local` holds production's; this guard
// makes sure the target runs against a local database.
//
// Run from the repo root, with the URL `pnpm dev:db` printed:
//   DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres \
//     npx tsx apps/web/scripts/with-local-db.mts apps/web/scripts/cost-report.mts --json
//
// Refuses a non-local URL, so it can never point a script at production.

import path from "node:path"
import { pathToFileURL } from "node:url"

const url = process.env.DATABASE_URL ?? ""
const host = url ? new URL(url).hostname : ""
if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
  console.error("with-local-db: DATABASE_URL must be the local Postgres from `pnpm dev:db`")
  process.exit(1)
}
const [target, ...rest] = process.argv.slice(2)
if (!target) {
  console.error("usage: with-local-db.mts <script.mts> [args...]")
  process.exit(1)
}

// The target reads its own arguments from process.argv.
process.argv = [process.argv[0], path.resolve(target), ...rest]
await import(pathToFileURL(path.resolve(target)).href)
