// @ts-check
import { defineConfig } from "astro/config"

// Static marketing site served VM-less from Cloudflare Pages on the apex
// notegruva.no. No adapter / no SSR — Astro emits plain per-route HTML so the
// landing page never wakes the Fly app (docs/plans/static-marketing-site.md).
export default defineConfig({
  // Default `output: "static"`. The dynamic app lives on app.notegruva.no.
  site: "https://notegruva.no",
})
