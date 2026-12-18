import { Text } from "@radix-ui/themes"
import { fileImageUrl } from "@/lib/file-image"
import type { GatherSet } from "@/lib/text-gather-types"

/** The set's name as a link. A new tab, so what is picked stays. */
export function GatherSetLink({ set }: { set: Pick<GatherSet, "id" | "title"> }) {
  return (
    <a href={`/notesett/${set.id}`} target="_blank" rel="noreferrer" title="Åpne notesettet i en ny fane" className="gather-set-link">
      «{set.title}»
    </a>
  )
}

/**
 * The pages that would leave a set, so a person sees what they take. One row
 * that scrolls sideways in the panel (`strip`), all of them in the question.
 */
export function GatherSetPages({ set, strip = false }: { set: GatherSet; strip?: boolean }) {
  if (set.pages.length === 0) return null
  return (
    <ul className="gather-pages" data-strip={strip ? "" : undefined} aria-label={`Sider fra «${set.title}»`}>
      {set.pages.map((page, i) => (
        <li key={page.id}>
          <img
            src={fileImageUrl(page.id, "preview", page.version)}
            alt={`Side ${i + 1} av ${set.pages.length}`}
            loading="lazy"
          />
        </li>
      ))}
    </ul>
  )
}

/** A set in the question: its name, how many pages it loses, and the pages. */
export function GatherSetSection({ set }: { set: GatherSet }) {
  return (
    <section>
      <Text as="p" size="2" weight="medium" mb="2">
        {set.count} fra <GatherSetLink set={set} />
      </Text>
      <GatherSetPages set={set} />
    </section>
  )
}
