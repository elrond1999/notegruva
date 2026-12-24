/**
 * Storybook config that lets the real Lightbox load: the app's config, with
 * its server actions swapped for a stub. Storybook's Next.js framework already
 * mocks next/navigation. See ../../SKILL.md, *The one hard constraint*.
 *
 * Run it from apps/web, where Storybook is installed:
 *   ./node_modules/.bin/storybook dev -c ../../.claude/skills/preview-ui/lightbox/storybook --port 61178
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { StorybookConfig } from "@storybook/nextjs-vite"
import app from "../../../../../apps/web/.storybook/main.ts"

const here = (file: string): string => fileURLToPath(new URL(file, import.meta.url))
const web = here("../../../../../apps/web")

const config: StorybookConfig = {
  ...app,
  // Kept out of the app's own story glob: only this config can load them.
  stories: ["../*.stories.tsx"],
  staticDirs: [`${web}/public`],
  previewHead: (head) => head + readFileSync(`${web}/.storybook/preview-head.html`, "utf8"),
  viteFinal: async (vite, options) => {
    const base = app.viteFinal ? await app.viteFinal(vite, options) : vite
    return {
      ...base,
      // Bare imports in the stories here (react) resolve from apps/web,
      // the only place pnpm put them.
      root: web,
      server: { ...base.server, fs: { ...base.server?.fs, allow: [here("../../../../../")] } },
      resolve: { ...base.resolve, dedupe: [...(base.resolve?.dedupe ?? []), "react", "react-dom"] },
      plugins: [
        {
          name: "lightbox-harness-actions-stub",
          enforce: "pre",
          // The set page's own components import it as "../actions".
          resolveId: (id, importer) =>
            id === "@/app/notesett/[id]/actions" ||
            id === "@/app/actions" ||
            id === "@/app/gather/actions" ||
            (id === "../actions" && importer?.includes("/notesett/[id]/_components/"))
              ? here("../actions-stub.ts")
              : undefined,
        },
        ...(base.plugins ?? []),
      ],
    }
  },
}

export default config
