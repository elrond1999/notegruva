"use client"

import { useState, type FormEvent } from "react"
import { Button, Checkbox, Flex, Text, TextField } from "@radix-ui/themes"
import { SyncFlowCard } from "./sync-flow-card"

interface PortalLoginViewProps {
  /** The login is running on the server. */
  pending: boolean
  /** Why the last login failed; the form stays up for another try. */
  error: string | null
  /** `remember`: save the password (WorkOS Vault) so the server can sign in again. */
  onSubmit: (email: string, password: string, remember: boolean) => void
  onCancel: () => void
}

/**
 * The Styreportalen login, presentational so every state can be storied.
 * Email + password; the server signs in headless. "Husk passordet" (on by
 * default) saves the password so a later expired session does not need this
 * form. The portal's other logins (mobile, Tutti) are not supported. The
 * first step of the sync card (`SyncFlowCard`).
 */
export function PortalLoginView({ pending, error, onSubmit, onCancel }: PortalLoginViewProps) {
  const [remember, setRemember] = useState(true)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    onSubmit(String(data.get("email") ?? ""), String(data.get("password") ?? ""), remember)
  }

  return (
    <SyncFlowCard step="login">
      <form onSubmit={submit}>
        <Flex direction="column" gap="3">
          <Text size="2" color="gray">
            Notegruva logger inn på Styreportalen for deg. Bruk e-post og passord, ikke mobil eller
            Tutti.
          </Text>
          <Flex gap="2" wrap="wrap" style={{ maxWidth: 720 }}>
            <TextField.Root
              name="email"
              type="email"
              autoComplete="username"
              placeholder="E-post"
              aria-label="E-post"
              required
              disabled={pending}
              style={{ flex: "1 1 200px" }}
            />
            <TextField.Root
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Passord"
              aria-label="Passord"
              required
              disabled={pending}
              style={{ flex: "1 1 200px" }}
            />
            <Button type="submit" size="2" color="bronze" loading={pending}>
              Logg inn
            </Button>
          </Flex>
          {error && (
            <Text size="2" color="red">
              {error}
            </Text>
          )}
          <Flex justify="between" align="center" gap="3" wrap="wrap">
            <Text as="label" size="2" color="gray">
              <Flex gap="2" align="center">
                <Checkbox
                  checked={remember}
                  onCheckedChange={(checked) => setRemember(checked === true)}
                  disabled={pending}
                />
                Husk passordet, så logger Notegruva inn igjen selv. Det lagres kryptert.
              </Flex>
            </Text>
            <Button type="button" variant="soft" size="1" color="gray" onClick={onCancel}>
              Avbryt
            </Button>
          </Flex>
        </Flex>
      </form>
    </SyncFlowCard>
  )
}
