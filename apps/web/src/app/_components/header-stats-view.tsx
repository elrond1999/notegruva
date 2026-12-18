import { Flex, Popover, Text } from "@radix-ui/themes"
import { StatsIcon } from "./stats-icon"
import { factAriaLabel, type HeaderFact } from "./header-stats-model"

export interface HeaderStatsViewProps {
  /** The facts to show, in rotation order (`headerFacts`). Not empty. */
  facts: HeaderFact[]
  /** Which fact the top bar shows now. */
  index: number
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Hover or focus on the button: the host stops the rotation meanwhile. */
  onHoldChange?: (held: boolean) => void
}

/**
 * The top bar's rotating fact (header-stats.tsx), without the fetching and
 * the timer: a hairline after the brand, then one fact at a time, the number
 * in the brand's italic serif and its label in small capitals, so it reads
 * as part of the masthead. It is a button: a click opens the overview with
 * every fact and a line on what each one counts. On a phone the button shows
 * an icon instead of the fact (globals.css).
 */
export function HeaderStatsView({ facts, index, open, onOpenChange, onHoldChange }: HeaderStatsViewProps) {
  const fact = facts[index] ?? facts[0]
  if (!fact) return null
  return (
    <span className="top-bar-count">
      <span className="top-bar-count-rule" aria-hidden="true" />
      <Popover.Root open={open} onOpenChange={onOpenChange}>
        <Popover.Trigger>
          <button
            type="button"
            className="top-bar-count-trigger"
            aria-label={factAriaLabel(fact)}
            onPointerEnter={() => onHoldChange?.(true)}
            onPointerLeave={() => onHoldChange?.(false)}
            onFocus={() => onHoldChange?.(true)}
            onBlur={() => onHoldChange?.(false)}
          >
            <span className="top-bar-count-icon">
              <StatsIcon />
            </span>
            {/* The key restarts the fade-in each time the fact changes. */}
            <span key={fact.id} className="top-bar-count-fact">
              <span className="top-bar-count-number">{fact.value}</span>
              <span className="top-bar-count-label">{fact.label}</span>
            </span>
          </button>
        </Popover.Trigger>
        <Popover.Content size="2" align="start" style={{ width: 340, maxWidth: "calc(100vw - 32px)" }}>
          <Text as="div" size="2" weight="medium" mb="3">
            Arkivet i tall
          </Text>
          <Flex direction="column" gap="3" asChild>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {facts.map((f) => (
                <li key={f.id}>
                  <span className="top-bar-count-fact top-bar-count-fact-wrap">
                    <span className="top-bar-count-number top-bar-count-number-large">{f.value}</span>
                    <span className="top-bar-count-label">{f.label}</span>
                  </span>
                  <Text as="div" size="1" color="gray" mt="1">
                    {f.detail}
                  </Text>
                </li>
              ))}
            </ul>
          </Flex>
        </Popover.Content>
      </Popover.Root>
    </span>
  )
}
