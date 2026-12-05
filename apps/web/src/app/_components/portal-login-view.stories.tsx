import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { PortalLoginView } from "./portal-login-view"

export default { title: "Portal Login" } satisfies Meta

const noop = () => {}

const base = {
  pending: false,
  error: null,
  onSubmit: (email: string) => console.log("submit", email),
  onCancel: noop,
}

const frame = (children: React.ReactNode) => <div style={{ maxWidth: 1280, padding: 24 }}>{children}</div>

export const Password: StoryFn = () => frame(<PortalLoginView {...base} />)

export const SigningIn: StoryFn = () => frame(<PortalLoginView {...base} pending />)

export const Rejected: StoryFn = () =>
  frame(<PortalLoginView {...base} error="Feil e-post eller passord." />)
