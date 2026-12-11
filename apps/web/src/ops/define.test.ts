import { describe, it, expect } from "vitest"
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { defineOpsCommand, describeTarget, type OpsCommand, type OpsEnv, type OpsIo } from "@/ops/define"

function capture(env: OpsEnv = {}): OpsIo & { lines: string[] } {
  const lines: string[] = []
  return { lines, env, log: (line = "") => lines.push(line), error: (line) => lines.push(line) }
}

function parseCount(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new InvalidArgumentError("must be a whole number above 0")
  return n
}

/** A mutating command that records what it was given and what it wrote. */
function writer() {
  const seen: Array<{ org: string; count: number; execute: boolean }> = []
  const writes: string[] = []
  const command = defineOpsCommand({
    name: "write-thing",
    description: "writes a thing",
    mutates: true,
    options: (cmd) =>
      cmd.requiredOption("--org <id>", "the org").option("--count <n>", "how many", parseCount, 1),
    async run({ options, execute, apply }) {
      // Typed: `org` is a string and `count` a number, with no cast.
      const org: string = options.org
      const count: number = options.count
      seen.push({ org, count, execute })
      await apply(`write ${count} for ${org}`, async () => writes.push(org))
    },
  })
  return { command, seen, writes }
}

async function run(build: OpsCommand, args: string[], io = capture()) {
  const cmd = build.build(io).exitOverride().configureOutput({ writeErr: (s) => io.lines.push(s), writeOut: () => {} })
  await cmd.parseAsync(args, { from: "user" })
  return io
}

describe("defineOpsCommand", () => {
  it("is a dry run without --execute: apply only says what it would write", async () => {
    const w = writer()
    const io = await run(w.command, ["--org", "org_1", "--count", "3"])
    expect(w.seen).toEqual([{ org: "org_1", count: 3, execute: false }])
    expect(w.writes).toEqual([])
    expect(io.lines).toContain("would write 3 for org_1")
    expect(io.lines.at(-1)).toBe("\nDry run: nothing was written. Re-run with --execute to apply.")
    expect(io.lines[0]).toMatch(/^ops write-thing \(dry run\) → /)
  })

  it("writes with --execute", async () => {
    const w = writer()
    const io = await run(w.command, ["--org", "org_1", "--execute"])
    expect(w.seen).toEqual([{ org: "org_1", count: 1, execute: true }])
    expect(w.writes).toEqual(["org_1"])
    expect(io.lines[0]).toMatch(/^ops write-thing \(EXECUTE: writes\) → /)
    expect(io.lines.join("\n")).not.toContain("Dry run")
  })

  it("refuses a missing or badly typed flag before running", async () => {
    const w = writer()
    await expect(run(w.command, [])).rejects.toThrow(/--org/)
    await expect(run(w.command, ["--org", "org_1", "--count", "two"])).rejects.toThrow(/whole number/)
    expect(w.seen).toEqual([])
  })

  it("gives a read-only command no --execute", async () => {
    let execute: boolean | null = null
    const reader = defineOpsCommand({
      name: "read-thing",
      description: "reads",
      mutates: false,
      async run(ctx) {
        execute = ctx.execute
      },
    })
    const io = await run(reader, [])
    expect(execute).toBe(false)
    expect(io.lines[0]).toMatch(/\(read-only\)/)
    await expect(run(reader, ["--execute"])).rejects.toThrow(
      /unknown option/,
    )
  })
})

describe("describeTarget", () => {
  it("names the database host and the bucket, never the password", () => {
    const target = describeTarget({
      DATABASE_URL: "postgresql://user:secret@db.example.com:6432/notegruva?sslmode=require",
      S3_BUCKET: "notegruva",
      BLOB_PATH_PREFIX: "production",
    })
    expect(target).toBe("database db.example.com/notegruva, s3://notegruva/production")
    expect(target).not.toContain("secret")
  })

  it("says so when there is no database or the blobs are local", () => {
    expect(describeTarget({ DEFAULT_STORAGE_MODE: "local" })).toBe("database no DATABASE_URL, local blobs")
  })
})
