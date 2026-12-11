import { describe, it, expect } from "vitest"
import { opsCommands } from "@/ops/registry"

describe("opsCommands", () => {
  it("keys every command by its own name, in kebab-case", async () => {
    for (const [key, load] of Object.entries(opsCommands)) {
      const command = await load()
      expect(command.name).toBe(key)
      expect(key).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })
})
