import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button } from "@radix-ui/themes"
import { ScanCutNotice } from "./scan-cut-notice"

export default { title: "Scan Cut Notice" } satisfies Meta

export const WithAction: StoryFn = () => (
  <ScanCutNotice
    pages={44}
    action={
      <Button size="1" variant="soft" color="orange">
        Merk 44 sider for ny skann
      </Button>
    }
  />
)

export const Plain: StoryFn = () => <ScanCutNotice pages={3} />
