import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { PortalLoginSavedView } from "./portal-login-saved-view"

export default { title: "Settings / Styreportalen login" } satisfies Meta

const base = { pending: false, error: null, onForget: () => {} }

const frame = (children: React.ReactNode) => <div style={{ maxWidth: 900, padding: 24 }}>{children}</div>

export const Saved: StoryFn = () =>
  frame(<PortalLoginSavedView {...base} email="dirigent@example.no" savedAt="28. okt. 14:05" />)

export const NoneSaved: StoryFn = () => frame(<PortalLoginSavedView {...base} email={null} savedAt={null} />)

export const ForgetFailed: StoryFn = () =>
  frame(
    <PortalLoginSavedView
      {...base}
      email="dirigent@example.no"
      savedAt="28. okt. 14:05"
      error="Klarte ikke å glemme passordet. Prøv igjen."
    />,
  )
