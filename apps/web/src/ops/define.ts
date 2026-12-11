/**
 * The one way to write an operator command: something the owner runs from a
 * laptop against production (a backfill, a report, deleting an org). Run as
 * `pnpm ops <command>` from the repo root. The rules are in the `ops-cli`
 * skill.
 *
 * What a command gets from here, so it does not hand-roll it:
 * - typed flags: `options` declares them on a commander `Command` from
 *   `@commander-js/extra-typings`, and their types flow to `run`;
 * - dry run by default: a command that `mutates` gets an `--execute` flag it
 *   does not declare itself, and its writes go through `ctx.apply`, which only
 *   says what it would do until `--execute` is passed;
 * - a header saying which database and bucket the command talks to, and a
 *   closing line saying nothing was written.
 */
import { Command, type OptionValues } from "@commander-js/extra-typings"

/** The environment a command reads its target from. */
export type OpsEnv = Record<string, string | undefined>

/** What `run` gets. */
export interface OpsContext<O> {
  /** The parsed flags, typed by `options`. */
  options: O
  /** True only with `--execute` on a mutating command. */
  execute: boolean
  /**
   * The one way to write. With `--execute`: prints `what` and runs `write`.
   * Without: prints "would <what>" and skips it, returning `undefined`.
   */
  apply<T>(what: string, write: () => Promise<T>): Promise<T | undefined>
  log(line?: string): void
}

export interface OpsCommandSpec<O extends OptionValues> {
  /** Kebab-case, the word after `pnpm ops`. */
  name: string
  description: string
  /** True when the command writes anything: rows, blobs, a vendor's data. */
  mutates: boolean
  /** Declares the flags on `cmd` and returns it, so their types reach `run`. */
  options?: (cmd: Command) => Command<[], O>
  run(ctx: OpsContext<O>): Promise<void>
}

export interface OpsCommand {
  name: string
  description: string
  mutates: boolean
  /** The commander command, wired to the header, dry run and exit code. */
  build(io?: OpsIo): Command<[], Record<string, unknown>>
}

/** Where a command writes its output and what it targets; tests swap it. */
export interface OpsIo {
  log(line?: string): void
  error(line: string): void
  env: OpsEnv
}

const processIo: OpsIo = {
  log: (line = "") => console.log(line),
  error: (line) => console.error(line),
  env: process.env,
}

export function defineOpsCommand<O extends OptionValues = Record<string, never>>(spec: OpsCommandSpec<O>): OpsCommand {
  return {
    name: spec.name,
    description: spec.description,
    mutates: spec.mutates,
    build(io = processIo) {
      const base = new Command(spec.name).description(spec.description)
      const withOptions = (spec.options ? spec.options(base) : base) as unknown as Command<[], Record<string, unknown>>
      if (spec.mutates) {
        withOptions.option("--execute", "apply the changes; without it the command is a dry run")
      }
      withOptions.action(async () => {
        const { execute: executeFlag, ...options } = withOptions.opts()
        const execute = spec.mutates && executeFlag === true
        io.log(header(spec, execute, io.env))
        const ctx: OpsContext<O> = {
          options: options as O,
          execute,
          log: io.log,
          async apply(what, write) {
            if (!execute) {
              io.log(`would ${what}`)
              return undefined
            }
            io.log(`${what}…`)
            return write()
          },
        }
        await spec.run(ctx)
        if (spec.mutates && !execute) {
          io.log("\nDry run: nothing was written. Re-run with --execute to apply.")
        }
      })
      return withOptions
    },
  }
}

function header(spec: { name: string; mutates: boolean }, execute: boolean, env: OpsEnv): string {
  const mode = !spec.mutates ? "read-only" : execute ? "EXECUTE: writes" : "dry run"
  return `ops ${spec.name} (${mode}) → ${describeTarget(env)}\n`
}

/**
 * Which database and blob store the env points at, with no secret in it:
 * the database host and name, and the bucket and prefix.
 */
export function describeTarget(env: OpsEnv): string {
  let database = "no DATABASE_URL"
  if (env.DATABASE_URL) {
    try {
      const url = new URL(env.DATABASE_URL)
      database = `${url.hostname}${url.pathname}`
    } catch {
      database = "an unreadable DATABASE_URL"
    }
  }
  const storage =
    (env.DEFAULT_STORAGE_MODE ?? "remote") === "local"
      ? "local blobs"
      : `s3://${env.S3_BUCKET ?? "?"}/${env.BLOB_PATH_PREFIX || "development"}`
  return `database ${database}, ${storage}`
}
