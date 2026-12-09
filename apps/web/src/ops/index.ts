/**
 * `pnpm ops <command> [flags]`: the entry for operator commands. The rules are
 * in the `ops-cli` skill; `define.ts` is how a command is written.
 */
import { Command } from "@commander-js/extra-typings"
import { opsCommands } from "@/ops/registry"

const program = new Command("ops").description(
  "Operator commands against the environment in apps/web/.env.local. Mutating ones are a dry run until --execute.",
)

const requested = process.argv[2]
const names = requested && requested in opsCommands ? [requested] : Object.keys(opsCommands)
for (const name of names) {
  const command = await opsCommands[name]()
  program.addCommand(command.build())
}

try {
  await program.parseAsync(process.argv)
} catch (err) {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err))
  process.exitCode = 1
}
// The database pool keeps the process alive; a command is done when it returns.
process.exit(process.exitCode ?? 0)
