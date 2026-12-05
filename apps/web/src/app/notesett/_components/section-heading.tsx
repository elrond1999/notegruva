import { Flex, Text } from "@radix-ui/themes"
import { CheckMark } from "@/app/_components/note-set-status-badge"

/**
 * The heading over one group of note sets on the home page ("Trenger
 * tilsyn", "I arbeid", "Publisert"): a strong rule, the name, how many, and
 * one line on what the group is. `done` marks the published group with the
 * same filled check as its badge. Presentational, so it can be storied.
 */
export function SectionHeading({
  title,
  count,
  description,
  done,
}: {
  title: string
  count: number
  description: string
  done?: boolean
}) {
  return (
    <Flex direction="column" gap="3">
      <hr className="editorial-rule-strong" />
      <Flex align="center" gap="3" wrap="wrap">
        {done && (
          <Flex
            align="center"
            justify="center"
            style={{
              width: 26,
              height: 26,
              borderRadius: "50%",
              background: "var(--bronze-9)",
              color: "var(--bronze-contrast)",
              flexShrink: 0,
            }}
          >
            <CheckMark size={16} />
          </Flex>
        )}
        <h2 className="editorial-title" style={{ fontSize: "var(--font-size-7)", margin: 0 }}>
          {title}
        </h2>
        <Text size="4" color="gray" style={{ fontVariantNumeric: "tabular-nums" }}>
          {count}
        </Text>
        <Text size="2" color="gray">
          {description}
        </Text>
      </Flex>
    </Flex>
  )
}
