"use client";

import { useState, useTransition } from "react";
import { Button, Checkbox, Dialog, Flex, ScrollArea, Text } from "@radix-ui/themes";
import type { VoiceSuggestion } from "@/lib/classify-voices";
import { applyVoiceSuggestions, previewVoiceSuggestions } from "../voice-suggestion-actions";

export function VoiceSuggestionDialog({ noteSetId }: { noteSetId: string }) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<VoiceSuggestion[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ saved: number; skipped: number } | null>(null);
  const [pending, start] = useTransition();

  function changeOpen(next: boolean) {
    if (pending) return;
    setOpen(next);
    if (!next) return;
    setSuggestions([]);
    setSelected(new Set());
    setError("");
    setResult(null);
    start(async () => {
      try {
        const rows = await previewVoiceSuggestions(noteSetId);
        if (rows) setSuggestions(rows);
        else setError("Notesettet er under behandling. Prøv igjen når det er klart.");
      } catch {
        setError("Kunne ikke hente stemmeforslag. Lukk og prøv igjen.");
      }
    });
  }

  function save() {
    const choices = suggestions
      .filter((row) => selected.has(row.fileId))
      .map(({ fileId, token }) => ({ fileId, token }));
    setError("");
    start(async () => {
      try {
        const saved = await applyVoiceSuggestions(noteSetId, choices);
        if (saved) setResult(saved);
        else setError("Notesettet er under behandling. Prøv igjen når det er klart.");
      } catch {
        setError("Kunne ikke lagre stemmeforslag. Prøv igjen.");
      }
    });
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger>
        <Button variant="soft" size="2">Foreslå stemmer fra OCR</Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="520px">
        <Dialog.Title>Stemmeforslag fra OCR</Dialog.Title>
        <Dialog.Description size="2" color="gray">
          Velg hvilke forslag du vil bruke. Vi bruker teksten som allerede er lest fra sidene.
        </Dialog.Description>
        {error && <Text as="p" role="alert" size="2" color="red">{error}</Text>}
        {pending && <Text as="p" role="status" size="2">{suggestions.length ? "Lagrer …" : "Finner forslag …"}</Text>}
        {!pending && !error && !result && suggestions.length === 0 && (
          <Text as="p" size="2">Ingen nye stemmeforslag.</Text>
        )}
        {result ? (
          <Text as="p" role="status" size="2">
            {result.saved === 1 ? "1 side plassert." : `${result.saved} sider plassert.`}
            {result.skipped > 0 && " Noen sider er endret siden forhåndsvisningen. Åpne forslagene på nytt for å se hva som gjenstår."}
          </Text>
        ) : suggestions.length > 0 && (
          <ScrollArea type="auto" style={{ maxHeight: "50dvh" }} my="3">
            <Flex direction="column" gap="3" p="1">
              {suggestions.map((row) => (
                <Flex key={row.fileId} asChild gap="3" align="start">
                  <label>
                    <Checkbox
                      checked={selected.has(row.fileId)}
                      disabled={pending}
                      onCheckedChange={(checked) => setSelected((prev) => {
                        const next = new Set(prev);
                        if (checked) next.add(row.fileId);
                        else next.delete(row.fileId);
                        return next;
                      })}
                    />
                    <Flex direction="column" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      <Text size="2" color="gray">{row.name}</Text>
                      <Text size="2" weight="medium">{row.voice}</Text>
                    </Flex>
                  </label>
                </Flex>
              ))}
            </Flex>
          </ScrollArea>
        )}
        <Flex wrap="wrap" gap="2" justify="end" mt="4">
          <Dialog.Close><Button variant="soft" color="gray" disabled={pending}>Lukk</Button></Dialog.Close>
          {!result && suggestions.length > 0 && (
            <Button disabled={pending || selected.size === 0} onClick={save}>
              Bruk valgte forslag ({selected.size})
            </Button>
          )}
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
