export const dynamic = "force-dynamic"

import { Flex, Text } from "@radix-ui/themes"
import { getOrgId } from "@/lib/auth"
import { loadRescanList } from "@/lib/rescan"
import { RescanList } from "./_components/rescan-list"

/**
 * *Trenger ny skann*: every voice a member flagged for a new scan, across
 * the org's note sets, so whoever stands at the scanner knows what to take
 * (docs/use-cases.md, *Workflow* → *Rescans*).
 */
export default async function RescanPage() {
  const sets = await loadRescanList(await getOrgId())
  const voices = sets.reduce((n, s) => n + s.voices.length, 0)

  return (
    <Flex direction="column" gap="6">
      <Flex direction="column" gap="2">
        <span className="editorial-eyebrow">Til skanneren</span>
        <h1 className="editorial-title" style={{ fontSize: "clamp(44px, 6vw, 72px)", margin: 0 }}>
          Trenger ny skann
        </h1>
        <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
          {voices > 0
            ? `${voices} ${voices === 1 ? "stemme" : "stemmer"} i ${sets.length} notesett skal skannes på nytt. `
            : ""}
          Send den nye skanningen inn som vanlig. Når Notegruva kjenner den igjen som samme side, tar den over
          plassen og merket forsvinner av seg selv.
        </Text>
      </Flex>
      <hr className="editorial-rule" />
      <RescanList sets={sets} />
    </Flex>
  )
}
