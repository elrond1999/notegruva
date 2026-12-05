import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { DemoOfferView } from "./demo-offer-view"

export default {
  title: "Demo Offer",
} satisfies Meta

const base = {
  limit: 3,
  supportEmail: "hei@notegruva.no",
  onNameChange: () => undefined,
  onSubmit: () => undefined,
}

export const Empty: StoryFn = () => <DemoOfferView {...base} name="" pending={false} error={null} />

export const Starting: StoryFn = () => (
  <DemoOfferView {...base} name="Bærum Brass" pending error={null} />
)

export const Failed: StoryFn = () => (
  <DemoOfferView
    {...base}
    name="Bærum Brass"
    pending={false}
    error="Kunne ikke starte demoen. Prøv igjen, eller kontakt oss."
  />
)
