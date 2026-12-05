"use client"

import { useState } from "react"
import { Button, Callout, Dialog, Flex, Select, Text, TextField } from "@radix-ui/themes"
import { INSTRUMENT_GROUPS } from "@notegruva/parser"
import { NEW_VOICE_NAME_MAX_LENGTH, resolveNewVoice, type NewVoiceResolution } from "@/lib/custom-voice"
import { errorMessage } from "@/lib/error-message"
import { sharedVoiceHeading } from "@/lib/voice-heading"
import { foldName, type SetVoice } from "@/lib/voice-similar"

export interface NewVoiceValues {
  name: string
  group: string | null
  asTyped: boolean
}

export interface NewVoiceDialogViewProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The page the voice is for, as its thumbnail names it. */
  pageName: string
  /** The page's first OCR lines, offered as the name. */
  suggestions: readonly string[]
  /** Every voice of the set as its row shows it. */
  voices: readonly SetVoice[]
  values: NewVoiceValues
  onChange: (values: NewVoiceValues) => void
  pending: boolean
  error: string | null
  onSubmit: () => void
}

/**
 * "Ny stemme" (docs/use-cases.md, UC-6): name a voice for a page Notegruva
 * could not place. The dialog says what the name will do before it is saved,
 * by the same rule the server uses (`resolveNewVoice`): the page goes to a
 * voice the set has, gets a normal instrument voice, or gets a new voice
 * named as typed, which needs a section. Presentational, so its states can be
 * storied; `NewVoiceDialog` holds the state.
 */
export function NewVoiceDialogView({
  open,
  onOpenChange,
  pageName,
  suggestions,
  voices,
  values,
  onChange,
  pending,
  error,
  onSubmit,
}: NewVoiceDialogViewProps) {
  const resolved = resolveNewVoice({ ...values, voices })
  const custom = resolved.kind === "custom" || (resolved.kind === "invalid" && resolved.reason === "group")
  const ready = resolved.kind !== "invalid"
  const typed = values.name.trim()
  const others = suggestions.filter((s) => s !== typed)

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content maxWidth="460px">
        <Dialog.Title>Ny stemme</Dialog.Title>
        <Dialog.Description size="2" color="gray" mb="3">
          Skriv navnet som står på siden. «{pageName}» legges i stemmen.
        </Dialog.Description>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (ready && !pending) onSubmit()
          }}
        >
          <Flex direction="column" gap="3">
            <label>
              <Text as="div" size="2" weight="medium" mb="1">
                Navn
              </Text>
              <TextField.Root
                value={values.name}
                maxLength={NEW_VOICE_NAME_MAX_LENGTH}
                placeholder="For eksempel Bass Line Reinforcement"
                disabled={pending}
                autoFocus
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => onChange({ ...values, name: event.target.value, asTyped: false })}
              />
            </label>

            {others.length > 0 && (
              <Flex direction="column" gap="1">
                <Text size="1" color="gray">
                  Lest fra toppen av siden:
                </Text>
                <Flex gap="2" wrap="wrap">
                  {others.map((s) => (
                    <Button
                      key={s}
                      type="button"
                      size="1"
                      variant="soft"
                      color="gray"
                      disabled={pending}
                      onClick={() => onChange({ ...values, name: s, asTyped: false })}
                      style={{ maxWidth: "100%", height: "auto", minHeight: "var(--space-5)", whiteSpace: "normal" }}
                    >
                      {s}
                    </Button>
                  ))}
                </Flex>
              </Flex>
            )}

            {custom && (
              <label>
                <Text as="div" size="2" weight="medium" mb="1">
                  Seksjon
                </Text>
                <Select.Root
                  value={values.group ?? (resolved.kind === "custom" ? resolved.instrument.group : "")}
                  onValueChange={(group) => onChange({ ...values, group })}
                  disabled={pending}
                >
                  <Select.Trigger placeholder="Velg seksjon" style={{ width: "100%" }} />
                  <Select.Content>
                    {INSTRUMENT_GROUPS.map((g) => (
                      <Select.Item key={g.key} value={g.key}>
                        {g.displayName}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
                <Text as="div" size="1" color="gray" mt="1">
                  Notegruva kjenner ikke navnet, så du velger hvor i stemmelisten den skal stå.
                </Text>
              </label>
            )}

            <Outcome
              resolved={resolved}
              typed={typed}
              asTyped={values.asTyped}
              pending={pending}
              onAsTyped={(asTyped) => onChange({ ...values, asTyped })}
            />

            {error && (
              <Text as="p" size="2" color="red">
                {error}
              </Text>
            )}
          </Flex>

          <Flex gap="3" mt="4" justify="end">
            <Dialog.Close>
              <Button type="button" variant="soft" color="gray" disabled={pending}>
                Avbryt
              </Button>
            </Dialog.Close>
            <Button type="submit" color="bronze" loading={pending} disabled={!ready}>
              {resolved.kind === "existing" ? "Legg i stemmen" : "Lag stemmen"}
            </Button>
          </Flex>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  )
}

/** What the typed name will do, said before it is saved. */
function Outcome({
  resolved,
  typed,
  asTyped,
  pending,
  onAsTyped,
}: {
  resolved: NewVoiceResolution
  typed: string
  asTyped: boolean
  pending: boolean
  onAsTyped: (asTyped: boolean) => void
}) {
  // The parser read an instrument out of the name. It can be wrong ("Bass
  // Line Reinforcement (Tuba)" is not the tuba part), so the person can keep
  // the name as a voice of its own.
  const ownVoice = (
    <Button
      type="button"
      size="1"
      variant="soft"
      color="gray"
      disabled={pending}
      onClick={() => onAsTyped(true)}
      style={{ alignSelf: "flex-start", maxWidth: "100%", height: "auto", minHeight: "var(--space-5)", whiteSpace: "normal" }}
    >
      Lag «{typed}» som egen stemme
    </Button>
  )
  if (resolved.kind === "existing") {
    const sameText = foldName(resolved.voice.heading) === foldName(typed)
    return (
      <Flex direction="column" gap="2">
        <Callout.Root size="1" color="gray">
          <Callout.Text>Notesettet har stemmen «{resolved.voice.heading}». Siden legges der.</Callout.Text>
        </Callout.Root>
        {!sameText && !asTyped && ownVoice}
      </Flex>
    )
  }
  if (resolved.kind === "known") {
    return (
      <Flex direction="column" gap="2">
        <Callout.Root size="1" color="gray">
          <Callout.Text>
            Notegruva leser dette som «{sharedVoiceHeading(resolved.instrument)}», og siden får den stemmen.
          </Callout.Text>
        </Callout.Root>
        {ownVoice}
      </Flex>
    )
  }
  if (asTyped) {
    return (
      <Text size="1" color="gray">
        Lages som egen stemme.{" "}
        <Button type="button" size="1" variant="ghost" disabled={pending} onClick={() => onAsTyped(false)}>
          Angre
        </Button>
      </Text>
    )
  }
  return null
}

/**
 * The dialog with its state. `onCreate` runs the server action and returns an
 * error text, or null when the page got its voice. Mount it with a `key` per
 * page, so each page starts from its own suggestion.
 */
export function NewVoiceDialog({
  pageName,
  suggestions,
  voices,
  onCreate,
  onClose,
}: {
  pageName: string
  suggestions: readonly string[]
  voices: readonly SetVoice[]
  onCreate: (values: NewVoiceValues) => Promise<string | null>
  onClose: () => void
}) {
  const [values, setValues] = useState<NewVoiceValues>({ name: suggestions[0] ?? "", group: null, asTyped: false })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setPending(true)
    setError(null)
    try {
      const failed = await onCreate(values)
      if (failed) setError(failed)
      else onClose()
    } catch (err) {
      setError(errorMessage(err, "Stemmen ble ikke laget. Prøv igjen."))
    } finally {
      setPending(false)
    }
  }

  return (
    <NewVoiceDialogView
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
      pageName={pageName}
      suggestions={suggestions}
      voices={voices}
      values={values}
      onChange={(next) => {
        setValues(next)
        setError(null)
      }}
      pending={pending}
      error={error}
      onSubmit={submit}
    />
  )
}
