"use client"

import { useDownload } from "@/lib/use-download"
import { useEffect, useState } from "react"
import { Button, Dialog, Flex, Text } from "@radix-ui/themes"

interface Manifest {
  omitted: number
  parts: { id: string; name: string; count: number }[]
}

export function DownloadButton({ noteSetId }: { noteSetId: string }) {
  const path = `/api/notesett/${encodeURIComponent(noteSetId)}/download`
  const { start, progress, href } = useDownload(path)
  return (
    <Dialog.Root>
      <Dialog.Trigger>
        <Button variant="soft">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <path d="M8 1v9m-4-4 4 4 4-4M2 10v4h12v-4" />
          </svg>
          {progress === "ready" ? "Fil klar" : progress === "pending" ? "Lager fil …" : "Last ned"}
        </Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="430px">
        <Dialog.Title>Last ned notesett</Dialog.Title>
        <Dialog.Description size="2" color="gray">
          Alle ferdige sider tas med, også de som ikke er godkjent. Duplikater og ignorerte sider utelates.
        </Dialog.Description>
        {progress === "pending" ? (
          <p role="status">Lager fil … Du kan lukke vinduet og fortsette. Velg «Fil klar» når filen er ferdig.</p>
        ) : (
          <>
            {progress === "ready" && (
              <Flex direction="column" gap="2" mt="4">
                <Button asChild size="3"><a href={href} download>Last ned ferdig fil</a></Button>
                <Text size="2" color="gray">Filen er tilgjengelig i inntil 15 minutter.</Text>
              </Flex>
            )}
            {progress === "changed" && <p role="alert">Sidene er endret. Velg på nytt.</p>}
            {progress === "failed" && <p role="alert">Kunne ikke lage filen. Prøv igjen.</p>}
            <DownloadOptions key={path} path={path} start={start} />
          </>
        )}
        <Flex justify="end" mt="4">
          <Dialog.Close><Button variant="soft" color="gray">Lukk</Button></Dialog.Close>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  )
}

function DownloadOptions({ path, start }: { path: string; start: (format: string) => void }) {
  const [manifest, setManifest] = useState<Manifest>()
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    fetch(path + "?format=list", { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error()
        return response.json() as Promise<Manifest>
      })
      .then(setManifest)
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [path])

  if (failed) return <p role="alert">Kunne ikke hente stemmene. Lukk og prøv igjen.</p>
  if (!manifest) return <p role="status">Henter stemmer …</p>
  const { parts, omitted } = manifest
  if (!parts.length) return <p>Ingen ferdige sider å laste ned ennå.</p>
  const pages = parts.reduce((sum, part) => sum + part.count, 0)
  return (
    <Flex direction="column" gap="3" mt="4">
      {omitted > 0 && (
        <Text size="2" color="orange" role="status">
          {omitted === 1 ? "Én side er ikke klar og utelates." : `${omitted} sider er ikke klare og utelates.`}
        </Text>
      )}
      <Button size="3" onClick={() => start("pdf")}>
        Samlet PDF · {pages} {pages === 1 ? "side" : "sider"}
      </Button>
      <Button size="3" variant="soft" onClick={() => start("zip")}>
        ZIP · én PDF per stemme
      </Button>
      <Text as="label" size="2" weight="medium" mt="2" htmlFor="download-part">Enkeltstemme eller del</Text>
      <select
        id="download-part"
        style={{ width: "100%", fontSize: 16, padding: 10, border: "1px solid var(--gray-7)", borderRadius: "var(--radius-2)", background: "var(--color-panel-solid)", color: "var(--gray-12)" }}
        value={selected || parts[0].id}
        onChange={event => setSelected(event.target.value)}
      >
        {parts.map(part => (
          <option key={part.id} value={part.id}>{part.name} · {part.count} {part.count === 1 ? "side" : "sider"}</option>
        ))}
      </select>
      <Button size="3" variant="outline" onClick={() => start("part&part=" + encodeURIComponent(selected || parts[0].id))}>
        Lag PDF av valgt del
      </Button>
    </Flex>
  )
}
