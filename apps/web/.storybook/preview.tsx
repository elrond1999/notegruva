import { Theme } from "@radix-ui/themes"
import type { Preview } from "@storybook/nextjs-vite"
import "@radix-ui/themes/styles.css"
import "../src/app/globals.css"

const preview: Preview = {
  parameters: {
    // The decorator below draws the page itself, padding included.
    layout: "fullscreen",
    // Components call next/navigation's app-router hooks; Storybook mocks them.
    nextjs: { appDirectory: true },
  },
  globalTypes: {
    theme: {
      description: "Light or dark appearance",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light" },
  // Every story sits in the app's own Theme and page shell, so colors and
  // the page background match production.
  decorators: [
    (Story, { globals }) => (
      <Theme
        appearance={globals.theme === "dark" ? "dark" : "light"}
        accentColor="bronze"
        grayColor="sand"
        radius="small"
        panelBackground="translucent"
      >
        <div className="page-shell" style={{ padding: "var(--space-6)" }}>
          <Story />
        </div>
      </Theme>
    ),
  ],
}

export default preview
