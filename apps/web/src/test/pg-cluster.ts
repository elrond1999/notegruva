import { execFile } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { createServer } from "node:net"

const run = promisify(execFile)

export interface EphemeralPg {
  /** node-postgres connection string for the running cluster. */
  url: string
  /** Stop the postmaster and delete the data directory. */
  stop: () => Promise<void>
}

/** True when local Postgres binaries (initdb/pg_ctl) are on PATH. */
export async function pgBinariesAvailable(): Promise<boolean> {
  try {
    await run("initdb", ["--version"])
    await run("pg_ctl", ["--version"])
    return true
  } catch {
    return false
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address()
      if (addr && typeof addr === "object") {
        const { port } = addr
        server.close(() => resolve(port))
      } else {
        server.close(() => reject(new Error("could not determine a free port")))
      }
    })
  })
}

/**
 * Spin up a throwaway Postgres cluster in a temp directory — a real postmaster,
 * so concurrent connections and FOR UPDATE SKIP LOCKED behave exactly as in
 * production (which an in-process single-connection engine can't reproduce).
 * Trust auth on 127.0.0.1 only; the data dir is removed on stop.
 */
export async function startEphemeralPg(): Promise<EphemeralPg> {
  const dataDir = await mkdtemp(join(tmpdir(), "notegruva-pg-"))
  const port = await freePort()

  // --no-sync: durability is irrelevant for a disposable test cluster, and it
  // shaves seconds off initdb. Trust auth keeps the connection string simple.
  await run("initdb", ["-D", dataDir, "-U", "postgres", "-A", "trust", "--no-sync", "-E", "UTF8"])

  await run("pg_ctl", [
    "-D", dataDir,
    "-l", join(dataDir, "postmaster.log"),
    "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dataDir} -c fsync=off`,
    "-w",
    "start",
  ])

  const url = `postgresql://postgres@127.0.0.1:${port}/postgres`

  const stop = async () => {
    try {
      await run("pg_ctl", ["-D", dataDir, "-m", "immediate", "-w", "stop"])
    } catch {
      // best-effort — the postmaster may already be gone
    }
    await rm(dataDir, { recursive: true, force: true })
  }

  return { url, stop }
}
