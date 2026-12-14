import { notFound } from "next/navigation"
import { getOrgId, isDirector } from "@/lib/auth"
import { library } from "@/lib/studio/library"
import { Flex, Link } from "@radix-ui/themes"
import Client from "./Client"

export const dynamic = "force-dynamic"
export default async function Page({ searchParams }: { searchParams: Promise<{ sett?: string }> }) {
  if (process.env.NOTESTUDIO_ENABLED !== "true") notFound()
  const org = await getOrgId()
  const { sett } = await searchParams
  const data = sett ? await library(sett, org, await isDirector()) : null
  if (sett && !data) notFound()
  return (
    <Flex direction="column" gap="3" py="3">
      <Link size="2" href={sett ? "/notesett/" + encodeURIComponent(sett) : "/notesett"}>
        ← {data?.title || "Alle notesett"}
      </Link>
      <Client key={sett} initial={data} />
    </Flex>
  )
}
