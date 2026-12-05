"use client"

import { useState, useTransition } from "react"
import { Button, Code, Flex, Text } from "@radix-ui/themes"
import { issueSftpLogin } from "../actions"

/**
 * The org's SFTP login for the printer: server, port, username and password.
 * Only a hash of the password is stored, so it is shown once, right after it
 * is made; making a new one replaces the old at once, which is also the
 * answer to a leaked password.
 */
export function SftpAccess({
  host,
  username,
}: {
  host: string
  username: string | null
}) {
  const [current, setCurrent] = useState(username)
  const [password, setPassword] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function issue() {
    if (
      current &&
      !confirm("Lag nytt passord? Det gamle slutter å virke med en gang, og skriveren må få det nye.")
    ) {
      return
    }
    startTransition(async () => {
      try {
        const login = await issueSftpLogin()
        setCurrent(login.username)
        setPassword(login.password)
        setError(null)
      } catch {
        setError("Klarte ikke å lage passord. Kontoen har kanskje ikke tilgang.")
      }
    })
  }

  const rows: Array<[string, string]> = [
    ["Server", host],
    ["Port", "22"],
    ["Protokoll", "SFTP"],
    ["Mappe", "/"],
    ...(current ? ([["Brukernavn", current]] as Array<[string, string]>) : []),
  ]

  return (
    <Flex direction="column" gap="3">
      <Flex direction="column" gap="1">
        {rows.map(([label, value]) => (
          <Flex key={label} align="center" gap="3">
            <Text size="2" color="gray" style={{ width: 110 }}>
              {label}
            </Text>
            <Code size="3" variant="soft">
              {value}
            </Code>
          </Flex>
        ))}
        {password && (
          <Flex align="center" gap="3">
            <Text size="2" color="gray" style={{ width: 110 }}>
              Passord
            </Text>
            <Code size="3" variant="soft" color="orange">
              {password}
            </Code>
          </Flex>
        )}
      </Flex>
      {password && (
        <Text size="2" weight="medium">
          Skriv passordet inn i skriveren nå. Det vises bare denne ene gangen.
        </Text>
      )}
      <Flex>
        <Button size="2" variant={current ? "ghost" : "solid"} color={current ? "gray" : undefined} onClick={issue} loading={pending}>
          {current ? "Lag nytt passord" : "Lag SFTP-tilgang"}
        </Button>
      </Flex>
      {error && (
        <Text size="2" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}
