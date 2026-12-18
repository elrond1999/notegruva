"use client"

import { useState } from "react"
import { Button, CheckboxGroup, Flex, RadioGroup, Text } from "@radix-ui/themes"
import { needsEntryChoice } from "./external-sync"
import type { ArchiveEntry, EntryTargets, ProposedVoice, SetMatch, SyncChanges } from "./external-sync"
import { addedLine, isResync, joinNames, partName, replacedLines, resyncCountLine, sentLine } from "./sync-changes-text"
import { SyncFlowCard } from "./sync-flow-card"

/** The radio value for "make a new entry" in the entry choice. */
const NEW_ENTRY = "new"

/**
 * What the director confirms before the upload. On a first upload that
 * matches an entry already in Styreportalen: that the set is added to it, or,
 * when the match is not certain, which entry (or a new one), the best match
 * chosen. On a re-sync: the parts that are new or changed since the last
 * sync (only those are sent, a changed one replaces its old file). And the
 * voices the band's Styreportalen lacks, all ticked; the director unticks any
 * that should not be created (a misread instrument, say). Unticked voices are
 * not uploaded. The home page's bulk upload uses it too, with the voices and
 * matches of every set (`titles` names them) and no changes, and the header's
 * activity popover shows it `plain` for a set whose check waits for an answer.
 */
export function SyncConfirm({
  voices,
  changes,
  matches,
  titles,
  plain = false,
  onConfirm,
  onCancel,
}: {
  voices: ProposedVoice[]
  changes: SyncChanges | null
  matches: SetMatch[]
  /** The sets' titles by id, when the confirm covers several sets. */
  titles?: Record<string, string>
  /** Without the card and its steps: inside the header's activity popover. */
  plain?: boolean
  onConfirm: (keys: string[], targets: EntryTargets) => void
  onCancel: () => void
}) {
  const [checked, setChecked] = useState<string[]>(() => voices.map((v) => v.key))
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(matches.map((m) => [m.noteSetId, m.suggested ?? NEW_ENTRY])),
  )
  const skipped = voices.length - checked.length
  const targets: EntryTargets = Object.fromEntries(
    matches.map((m) => {
      const choice = choices[m.noteSetId]
      return [m.noteSetId, m.sameAs || choice === NEW_ENTRY ? null : (choice ?? null)]
    }),
  )
  const content = (
    <Flex direction="column" gap="3">
        {matches.map((m) => (
          <EntryMatchView
            key={m.noteSetId}
            match={m}
            titles={titles}
            choice={choices[m.noteSetId] ?? NEW_ENTRY}
            onChoose={(value) => setChoices((c) => ({ ...c, [m.noteSetId]: value }))}
          />
        ))}
        {changes && <ChangesSummary changes={changes} />}
        {voices.length > 0 && (
          <>
            <Text size="2">
              <strong>
                {voices.length === 1
                  ? "1 stemme finnes ikke i Styreportalen."
                  : `${voices.length} stemmer finnes ikke i Styreportalen.`}
              </strong>{" "}
              De legges til i korpsets stemmeliste før opplastingen. Fjern haken for stemmer som
              ikke skal opprettes. Da lastes de heller ikke opp.
            </Text>
            <CheckboxGroup.Root size="2" value={checked} onValueChange={setChecked}>
              {voices.map((v) => (
                <CheckboxGroup.Item key={v.key} value={v.key}>
                  {v.name}{" "}
                  <Text color="gray" size="1">
                    ({v.gruppe})
                  </Text>
                </CheckboxGroup.Item>
              ))}
            </CheckboxGroup.Root>
          </>
        )}
        <Flex gap="2" wrap="wrap">
          <Button size="2" color="bronze" onClick={() => onConfirm(checked, targets)}>
            {voices.length === 0
              ? changes && isResync(changes)
                ? "Last opp endringer"
                : "Last opp"
              : checked.length === 0
                ? "Last opp uten disse stemmene"
                : skipped > 0
                  ? `Opprett ${checked.length} og last opp`
                  : "Opprett og last opp"}
          </Button>
          <Button variant="soft" size="2" color="gray" onClick={onCancel}>
            Avbryt
          </Button>
        </Flex>
    </Flex>
  )
  return plain ? content : <SyncFlowCard step="confirm">{content}</SyncFlowCard>
}

/**
 * One set's existing entry: where it goes without asking, which earlier set
 * in the run it follows, or the choice between the candidates and a new entry.
 */
function EntryMatchView({
  match,
  titles,
  choice,
  onChoose,
}: {
  match: SetMatch
  titles?: Record<string, string>
  choice: string
  onChoose: (value: string) => void
}) {
  const name = titles ? `«${titles[match.noteSetId] ?? "Notesettet"}»` : "Notesettet"
  if (match.sameAs) {
    return (
      <Text size="2">
        Et notesett til med tittelen {name} legges i samme oppføring.
      </Text>
    )
  }
  if (!needsEntryChoice(match)) return null
  return (
    <Flex direction="column" gap="2">
      <Text size="2">
        <strong>
          {name} ligner på {match.candidates.length === 1 ? "en oppføring" : "oppføringer"} i
          Styreportalen.
        </strong>{" "}
        Velg om stemmene skal legges til der. Stemmer oppføringen har fra før blir liggende.
      </Text>
      <RadioGroup.Root size="2" value={choice} onValueChange={onChoose}>
        {match.candidates.map((e) => (
          <RadioGroup.Item key={e.externalId} value={e.externalId}>
            Legg til i «{entryName(e)}»{" "}
            <Text color="gray" size="1">
              {entryDetail(e)}
            </Text>
          </RadioGroup.Item>
        ))}
        <RadioGroup.Item value={NEW_ENTRY}>Opprett ny oppføring</RadioGroup.Item>
      </RadioGroup.Root>
    </Flex>
  )
}

/** An entry as the portal heads it: "<Arkivnummer> - <Tittel>". */
function entryName(e: ArchiveEntry): string {
  return e.archiveNumber ? `${e.archiveNumber} - ${e.title}` : e.title
}

function entryDetail(e: ArchiveEntry): string {
  const parts = [
    e.arranger ? `arr. ${e.arranger}` : null,
    e.fileCount === null ? null : e.fileCount === 1 ? "1 fil" : `${e.fileCount} filer`,
    e.noteSetId ? "lastet opp fra Notegruva" : null,
  ].filter(Boolean)
  return parts.length > 0 ? `(${parts.join(", ")})` : ""
}

/**
 * What the upload leaves out comes first and is named voice by voice: that is
 * what the director must decide on. A file a re-sync replaces is named too,
 * with what changed in it, since it swaps what the musicians already have.
 * What goes up as it should is only counted. The words are in
 * `sync-changes-text.ts`.
 */
function ChangesSummary({ changes }: { changes: SyncChanges }) {
  const name = (key: string) => changes.names?.[key] ?? partName(key)
  const inArchive = new Set(changes.heldInArchive ?? [])
  const trimmed = Object.entries(changes.trimmed ?? {})
  const leftOut = changes.held.length + trimmed.length
  const sent = changes.added.length + changes.changed.length
  const replaced = sent > 0 && isResync(changes) ? replacedLines(changes) : null
  const added = replaced ? addedLine(changes) : null
  return (
    <Flex direction="column" gap="2">
      {leftOut > 0 && (
        <Flex direction="column" gap="1">
          <Text size="2" weight="bold">
            Dette lastes ikke opp:
          </Text>
          <ul style={{ margin: 0, paddingLeft: "1.25rem" }}>
            {changes.held.map((key) => (
              <li key={key}>
                <Text size="2">
                  <strong>{name(key)}</strong>: hele stemmen,{" "}
                  {inArchive.has(key)
                    ? "fordi ikke alle sidene er godkjent. Filen som ligger i Styreportalen fra før blir liggende."
                    : "fordi ingen av sidene er godkjent."}
                </Text>
              </li>
            ))}
            {trimmed.map(([key, t]) => (
              <li key={key}>
                <Text size="2">
                  <strong>{name(key)}</strong>:{" "}
                  {t.total - t.sent === 1
                    ? `1 av ${t.total} sider, fordi den ikke er godkjent.`
                    : `${t.total - t.sent} av ${t.total} sider, fordi de ikke er godkjent.`}
                </Text>
              </li>
            ))}
          </ul>
          <Text size="1" color="gray">
            Vil du ha dem med, godkjenn sidene i notesettet først.
          </Text>
        </Flex>
      )}
      {replaced && replaced.length > 0 && (
        <Flex direction="column" gap="1">
          <Text size="2" weight="bold">
            Dette erstattes i Styreportalen:
          </Text>
          <ul style={{ margin: 0, paddingLeft: "1.25rem" }}>
            {replaced.map((line) => (
              <li key={line.names.join("|")}>
                <Text size="2">
                  <strong>{joinNames(line.names)}</strong>: {line.reason}.
                </Text>
              </li>
            ))}
          </ul>
        </Flex>
      )}
      {added && <Text size="2">{added}</Text>}
      <Text size="2">{replaced ? resyncCountLine(changes) : sentLine(changes, sent, leftOut > 0)}</Text>
    </Flex>
  )
}
