import { Flex, Heading } from "@radix-ui/themes"
import { LogoMark } from "./logo-mark"

/**
 * The note and the wordmark at the start of the top bar. Below 640px only the
 * note shows, larger (globals.css); the word is hidden from sight there but
 * still names the home link for a screen reader.
 */
export function TopBarBrand() {
  return (
    <Flex align="baseline" gap="2" className="top-bar-lockup">
      <LogoMark size={16} />
      <Heading size="4" className="brand-mark">
        Note<span className="brand-mark-accent">gruva</span>
      </Heading>
    </Flex>
  )
}
