import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button } from "@radix-ui/themes"
import { FILES_LEAD, FilerHeader, STAGING_LEAD } from "./filer-header"

export default { title: "Filer Header" } satisfies Meta

const STAGING = `12 sider venter på å bli plassert. ${STAGING_LEAD}`

const upload = <Button size="3">Last opp filer</Button>

export const FilesTab: StoryFn = () => (
  <FilerHeader active="innleveringer" unsorted={12} lead={FILES_LEAD} action={upload} />
)
export const FilesTabNothingUnsorted: StoryFn = () => (
  <FilerHeader active="innleveringer" unsorted={0} lead={FILES_LEAD} action={upload} />
)
export const UnsortedTab: StoryFn = () => <FilerHeader active="usorterte" unsorted={12} lead={STAGING} />
