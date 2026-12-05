import { Callout, Link } from "@radix-ui/themes"

/**
 * The demo org's room, above the note sets and the files view: how many of
 * its note sets are used, and who to ask for full access once they are gone.
 * See lib/org-plan.ts.
 */
export function DemoNotice({
  used,
  limit,
  supportEmail,
}: {
  used: number
  limit: number
  supportEmail: string
}) {
  const mail = <Link href={`mailto:${supportEmail}`}>{supportEmail}</Link>
  if (used >= limit) {
    return (
      <Callout.Root color="amber">
        <Callout.Text>
          <strong>Demoen er brukt opp.</strong> Den har plass til {limit}{" "}
          notesett, og du har laget {used}. Kontakt {mail} for full tilgang.
        </Callout.Text>
      </Callout.Root>
    )
  }
  return (
    <Callout.Root color="bronze">
      <Callout.Text>
        <strong>Demo:</strong> {used} av {limit} notesett brukt. En opplasting
        med flere sanger blir sortert i sin helhet. Kontakt {mail} for full
        tilgang.
      </Callout.Text>
    </Callout.Root>
  )
}
