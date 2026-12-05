import { configDefaults, defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

// `@/…` resolves to `src/…` (matching tsconfig paths) so tests can import app
// modules.
//
// Two groups of test files:
//   unit: every file that does not touch the database. They share nothing, so
//         the files run in parallel (6s instead of 35s one at a time).
//   db:   the `*.db.test.ts` files. They share the one database the global
//         setup provisions, and each truncates it in `beforeEach`, so the
//         files run one at a time: one file's reset must not wipe another
//         file's rows mid-test. They also need a generous timeout for the
//         cluster boot.
// A file with `.pixel.` in its name runs real OCR on a page image. CI leaves
// those out of the fast run (`--exclude`) and runs them in ci-pixel.yml.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          exclude: [...configDefaults.exclude, "**/*.db.test.ts"],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: "db",
          include: ["**/*.db.test.ts"],
          globalSetup: "./src/test/pg-global-setup.ts",
          hookTimeout: 60_000,
          testTimeout: 30_000,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
})
