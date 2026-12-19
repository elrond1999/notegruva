---
name: ops-cli
description: The one way to write and run an operator command in Notegruva (`pnpm ops <command>`): something the owner runs from a laptop against production, such as a backfill, a report or deleting an org. Typed flags, dry run by default, `--execute` to write. Read before adding a script under apps/web/scripts/ or a command under apps/web/src/ops/, and before running one.
---

# Operator commands (`pnpm ops`)

An operator command is code the owner runs by hand against an environment:
a backfill, a one-off repair, a report, deleting an org. There is one way to
write one and one way to run it.

## Running

From the repo root, with `apps/web/.env.local` filled (`pnpm env:pull`, which
points it at production):

```bash
pnpm ops --help                   # every command
pnpm ops <command> --help         # its flags
pnpm ops <command> [flags]        # a dry run, if the command writes
pnpm ops <command> [flags] --execute
```

`ERR_MODULE_NOT_FOUND` for `@notegruva/core/dist/...` means the packages are not built since
the last pull: `pnpm --filter './packages/*' -r build`.

The first line names what the command talks to (`database <host>/<name>,
s3://<bucket>/<prefix>`) and its mode (`read-only`, `dry run`,
`EXECUTE: writes`). Read it before `--execute`.

## The rules

1. **One entry.** A command is a file in `apps/web/src/ops/commands/`, made
   with `defineOpsCommand` (`src/ops/define.ts`), and listed in
   `src/ops/registry.ts` under its own name. No new `.mts` script in
   `apps/web/scripts/` (the ones there predate this; move one over when you
   touch it).
2. **Dry run by default.** A command that writes anything (rows, blobs, a
   vendor such as WorkOS) sets `mutates: true`. It then gets `--execute` from
   the framework: never declare `--execute`, `--yes`, `--write` or `--dry-run`
   yourself. The safe mode is the one you get by forgetting a flag.
3. **Every write goes through `ctx.apply("<what>", fn)`.** In a dry run it
   prints `would <what>` and skips `fn`, so the dry run cannot write by
   mistake. The framework ends a dry run with "nothing was written, re-run
   with --execute". The dry run shows what would happen: counts, bytes, the
   ids or names a person checks before `--execute`.
4. **Typed flags.** Declare them in `options` on the commander command
   (`@commander-js/extra-typings`), and `run` gets them typed, no casts. A flag
   that must have a shape gets a parser that throws `InvalidArgumentError`
   (see `define.test.ts`), so a bad value stops before anything runs.
   `requiredOption` for what the command can not run without.
5. **Logic in `lib/`, IO in the command.** Which rows, which blobs, the order
   of deletes: a function in `src/lib/` with its own tests (a `*.db.test.ts`
   for queries). The command file reads flags, calls it, prints.
6. **Re-runnable.** A command that stops halfway is started again with the
   same flags and finishes the job. Order the writes so that is true, and say
   how in the command's comment.
7. **No secrets or personal data in the output.** Print counts and ids, not
   emails, passwords or page text.
8. **Never opens a page image** (CLAUDE.md, *Real pages never go to an AI
   model*). List blobs by key and size.

A command that reads a new column cannot run against production before the deploy, not even as a dry run
("Failed query", 2026-12-19): the column is added at boot. Prove it in a db test instead, with
`command.build(io).parseAsync(["--org", org], { from: "user" })` (`music-reference.db.test.ts`).

## Adding a command

```ts
// src/ops/commands/backfill-thing.ts
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { defineOpsCommand } from "@/ops/define"

export const backfillThing = defineOpsCommand({
  name: "backfill-thing",
  description: "one line, shown in --help",
  mutates: true,
  options: (cmd) => cmd.requiredOption("--org <id>", "the org", parseOrgId),
  async run({ options, apply, log }) {
    const rows = await findRows(options.org)       // lib/, tested
    log(`${rows.length} rows to fix`)
    await apply(`fix ${rows.length} rows`, () => fixRows(rows))
  },
})
```

Then add `"backfill-thing": () => import("@/ops/commands/backfill-thing").then((m) => m.backfillThing)`
to `src/ops/registry.ts`. `registry.test.ts` checks the key matches the name.

Files under `src/ops/` follow the web app's import rule (`@/lib/x`, no `.js`).
Run commands against production only when the task says so; a read-only
command is fine for diagnosing, a `--execute` needs the owner's yes in the
session.
