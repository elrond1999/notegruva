"use client"

import { Fragment } from "react"
import { AlertDialog, Button, Callout, Checkbox, Flex, Heading, IconButton, Spinner, Text, TextField } from "@radix-ui/themes"
import { pagesText } from "@/lib/staging-suggestion-text"
import type { GatherAnswer } from "@/lib/text-gather-types"
import { GatherSetLink, GatherSetPages, GatherSetSection } from "./gather-set-pages"
import { blockedText, chosenCount, outsideText, ownText, refusalText } from "./text-gather-model"
import type { TextGather } from "./use-text-gather"

/**
 * What is picked on the page and how many other pages have it
 * (docs/use-cases.md, UC-6c). Stands beside the page like the voice list; the
 * lightbox gives it its place. Presentational: `useTextGather` holds the state.
 */
export function TextGatherPanel({ gather, touch = false }: { gather: TextGather; touch?: boolean }) {
  const { picks, texts, answer, busy, error, changed, question } = gather
  const refusal = answer && refusalText(answer, texts)
  return (
    // `data-voice-picker` keeps the keys typed here from the page view
    // (isShortcutBlocked in lightbox.tsx).
    <Flex
      role="region"
      aria-label="Hent sider med samme tekst"
      data-voice-picker=""
      direction="column"
      gap="4"
      style={{ maxHeight: "100%", overflowY: "auto", overscrollBehavior: "contain" }}
    >
      <Flex align="start" justify="between" gap="3">
        <Flex direction="column" gap="1">
          <Heading as="h2" size="5">
            Hent sider med samme tekst
          </Heading>
          <Text as="p" size="2" color="gray">
            Trykk på flere linjer for å finne færre sider.
          </Text>
        </Flex>
        <IconButton
          type="button"
          variant="ghost"
          color="gray"
          size="3"
          aria-label="Lukk"
          title="Lukk"
          aria-keyshortcuts="Escape"
          onClick={gather.close}
          style={{ flexShrink: 0, fontSize: 20 }}
        >
          ✕
        </IconButton>
      </Flex>

      <Flex direction="column" gap="2">
        {picks.map((pick) => (
          <TextField.Root
            key={pick.line}
            size={touch ? "3" : "2"}
            value={pick.text}
            aria-label="Tekst å lete etter"
            disabled={busy !== null}
            onChange={(e) => gather.editText(pick.line, e.target.value)}
          >
            <TextField.Slot side="right">
              <IconButton
                type="button"
                variant="ghost"
                color="gray"
                size="1"
                aria-label={`Fjern «${pick.text}»`}
                disabled={busy !== null}
                onClick={() => gather.removeLine(pick.line)}
              >
                ✕
              </IconButton>
            </TextField.Slot>
          </TextField.Root>
        ))}
      </Flex>

      {changed && (
        <Callout.Root color="amber" size="1">
          <Callout.Text>Sidene er endret siden de ble telt. Ingenting er flyttet. Dette er det nye antallet.</Callout.Text>
        </Callout.Root>
      )}
      {error && (
        <Callout.Root color="red" size="1" role="alert">
          <Callout.Text>{error}</Callout.Text>
        </Callout.Root>
      )}

      <Flex direction="column" gap="3" aria-live="polite">
        {!answer && !error && texts.length > 0 && (
          <Flex align="center" gap="2">
            <Spinner />
            <Text size="2" color="gray">
              Teller sider…
            </Text>
          </Flex>
        )}
        {refusal && (
          <Text as="p" size="3">
            {refusal}
          </Text>
        )}
        {answer && !refusal && (gather.onSet ? <FromElsewhere gather={gather} answer={answer} touch={touch} /> : <FromStaging gather={gather} answer={answer} touch={touch} />)}
      </Flex>

      <AlertDialog.Root open={question !== null} onOpenChange={(open) => !open && gather.answerQuestion(false)}>
        <AlertDialog.Content maxWidth={question?.sets.length ? "680px" : "440px"}>
          <AlertDialog.Title>Flytt {pagesText(question?.pages ?? 0)}?</AlertDialog.Title>
          <AlertDialog.Description size="3">{question?.from}.</AlertDialog.Description>
          {question && question.sets.length > 0 && (
            // Scrolls by itself, so the buttons stay in view.
            <Flex direction="column" gap="4" mt="4" style={{ maxHeight: "50dvh", overflowY: "auto" }}>
              {question.sets.map((set) => (
                <GatherSetSection key={set.id} set={set} />
              ))}
            </Flex>
          )}
          {/* Radix puts the focus on Cancel, so Enter pressed twice moves nothing. */}
          <Flex gap="3" mt="5" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                Avbryt
              </Button>
            </AlertDialog.Cancel>
            {/* Not AlertDialog.Action: closing is what the answer does. */}
            <Button onClick={() => gather.answerQuestion(true)}>Flytt {pagesText(question?.pages ?? 0)}</Button>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </Flex>
  )
}

interface PartProps {
  gather: TextGather
  answer: GatherAnswer
  touch: boolean
}

/** On a set's page: where the pages are, and which to take. */
function FromElsewhere({ gather, answer, touch }: PartProps) {
  const { busy, choice, texts } = gather
  const own = ownText(answer.own)
  const any = answer.unsorted.count > 0 || answer.sets.some((s) => s.blocked === null)
  const rowStyle = { display: "flex", gap: 8, alignItems: "center", minHeight: touch ? 40 : 28 }
  return (
    <>
      <Text as="p" size="3" weight="medium">
        {outsideText(answer, texts)}
      </Text>
      {(answer.unsorted.count > 0 || answer.sets.length > 0) && (
        <Flex direction="column">
          {answer.unsorted.count > 0 && (
            <Text as="label" size="3" style={rowStyle}>
              <Checkbox
                checked={choice.unsorted}
                disabled={busy !== null}
                onCheckedChange={(on) => gather.setUnsorted(on === true)}
              />
              {answer.unsorted.count} {answer.unsorted.count === 1 ? "usortert" : "usorterte"}
            </Text>
          )}
          {answer.sets.map((set) => {
            const ticked = set.blocked === null && choice.sets.has(set.id)
            return (
              <Fragment key={set.id}>
                <Text as="label" size="3" color={set.blocked ? "gray" : undefined} style={rowStyle}>
                  <Checkbox
                    checked={ticked}
                    disabled={busy !== null || set.blocked !== null}
                    onCheckedChange={(on) => gather.setTicked(set.id, on === true)}
                  />
                  <span>
                    {set.count} i <GatherSetLink set={set} />
                    {set.blocked && (
                      <Text as="span" size="2" style={{ display: "block" }}>
                        Kan ikke hentes: {blockedText(set.blocked)}
                      </Text>
                    )}
                  </span>
                </Text>
                {ticked && <GatherSetPages set={set} strip />}
              </Fragment>
            )
          })}
        </Flex>
      )}
      {own && (
        <Text as="p" size="2" color="gray">
          {own}
        </Text>
      )}
      {any && (
        <Button
          size={touch ? "4" : "3"}
          disabled={chosenCount(answer, choice) === 0 || busy !== null}
          loading={busy === "here"}
          onClick={gather.gatherHere}
        >
          Hent sidene
        </Button>
      )}
    </>
  )
}

/** In the staging area: a new set, or one that has the text already. */
function FromStaging({ gather, answer, touch }: PartProps) {
  const { busy } = gather
  const { count } = answer.unsorted
  const size = touch ? "4" : "3"
  return (
    <>
      <Text as="p" size="3" weight="medium">
        {count > 1 ? `${count} usorterte sider har teksten, medregnet denne.` : "Ingen andre usorterte sider har teksten."}
      </Text>
      {answer.sets.map((set) =>
        set.blocked ? (
          <Text key={set.id} as="p" size="2" color="gray">
            «{set.title}» har også teksten, men {blockedText(set.blocked)}.
          </Text>
        ) : (
          <Button
            key={set.id}
            size={size}
            disabled={busy !== null}
            loading={busy === set.id}
            onClick={() => gather.gatherInto(set)}
            style={{ height: "auto", minHeight: 40, whiteSpace: "normal", paddingBlock: 8 }}
          >
            Legg {set.count === 1 ? "siden" : pagesText(set.count)} i «{set.title}»
          </Button>
        ),
      )}
      {count > 1 && (
        <Button
          size={size}
          variant={answer.sets.some((s) => s.blocked === null) ? "soft" : "solid"}
          disabled={busy !== null}
          loading={busy === "new"}
          onClick={() => gather.gatherInto(null)}
        >
          Nytt notesett
        </Button>
      )}
    </>
  )
}
