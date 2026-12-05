import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex, IconButton } from "@radix-ui/themes"
import { TopBarBrand } from "./top-bar-brand"
import { GearIcon } from "./gear-icon"
import { FilesNavLinkView } from "./files-nav-link-view"

export default { title: "Files Nav Link" } satisfies Meta

/** A copy of the top bar's right side, to see "Filer" with and without
 *  unsorted pages next to the settings cog. */
function TopBar({ unsorted }: { unsorted: number }) {
  return (
    <header className="top-bar">
      <TopBarBrand />
      <Flex align="center" gap="3" style={{ marginLeft: "auto" }}>
        <FilesNavLinkView unsorted={unsorted} />
        <IconButton size="1" variant="soft" color="gray" aria-label="Innstillinger">
          <GearIcon />
        </IconButton>
      </Flex>
    </header>
  )
}

export const NoneWaiting: StoryFn = () => <TopBar unsorted={0} />
export const SomeWaiting: StoryFn = () => <TopBar unsorted={12} />
export const OneWaiting: StoryFn = () => <TopBar unsorted={1} />
