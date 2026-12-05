/**
 * Run `psql` against production from a diagnose script.
 *
 * Prod is on PlanetScale since 2026-11-16 and needs a verified TLS
 * certificate (`sslmode=verify-full`). psql older than 16 does not know
 * `sslrootcert=system` and looks for ~/.postgresql/root.crt, which fails with
 * "root certificate file ... does not exist". Point it at the OS bundle unless
 * the caller set PGSSLROOTCERT, the same way `prod-sql.sh` does.
 *
 * A failed `execFileSync` error message holds the whole command line, and so
 * the DATABASE_URL with its password: rethrow with psql's own stderr only.
 */
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"

const BUNDLES = ["/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"]

function psqlEnv(): NodeJS.ProcessEnv {
  if (process.env.PGSSLROOTCERT) return process.env
  const bundle = BUNDLES.find((path) => existsSync(path))
  return bundle ? { ...process.env, PGSSLROOTCERT: bundle } : process.env
}

/** `psql <databaseUrl> -t -A -c <query>`, trimmed output. */
export function runPsql(databaseUrl: string, query: string, maxBuffer = 64 * 1024 * 1024): string {
  try {
    return execFileSync("psql", [databaseUrl, "-t", "-A", "-c", query], {
      encoding: "utf8",
      maxBuffer,
      env: psqlEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
  } catch (err) {
    const stderr = (err as { stderr?: string | Buffer }).stderr?.toString().trim()
    throw new Error(`psql failed: ${stderr || "no error output"}`)
  }
}
