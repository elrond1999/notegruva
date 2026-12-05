import type { ReactNode } from "react"
import { Callout, Flex, Text } from "@radix-ui/themes"
import { SCAN_CUT_FIX } from "@/lib/scan-cut-rules"

/**
 * The scan looks cut off: said the same way on a set's page, in the staging area
 * and in the files view (docs/use-cases.md, *Scans cut off by the scanner*). A
 * warning only: the pages can still be used, approved and uploaded.
 */
export function ScanCutNotice({ pages, action }: { pages: number; action?: ReactNode }) {
  return (
    <Callout.Root color="orange" size="1">
      <Flex align="center" justify="between" gap="3" wrap="wrap">
        <Callout.Text>
          <Text weight="medium">
            {pages} {pages === 1 ? "side" : "sider"} ser avskåret ut.
          </Text>{" "}
          Noter eller tekst går helt ut til kanten av skanningen, så flere sider kan mangle tittel, stemmenavn eller
          notelinjer. {SCAN_CUT_FIX}
        </Callout.Text>
        {action}
      </Flex>
    </Callout.Root>
  )
}
