/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** Absolute origin of the dynamic app; the "Logg inn" CTA links here. */
  readonly PUBLIC_APP_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
