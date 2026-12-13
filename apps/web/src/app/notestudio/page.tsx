import { and, eq, isNotNull } from "drizzle-orm"
import { notFound } from "next/navigation"
import { db } from "@/db"
import { files, noteSets } from "@/db/schema"
import { getOrgId, isDirector } from "@/lib/auth"
import { readerBlock } from "./access"
import Client from "./Client"

export const dynamic = "force-dynamic"

export default async function Page({ searchParams }: { searchParams: Promise<{ sett?: string }> }) {
  if (process.env.NOTESTUDIO_ENABLED !== "true") notFound()
  const orgId = await getOrgId()
  const { sett } = await searchParams
  if (
    sett &&
    !(await db.query.noteSets.findFirst({
      columns: { id: true },
      where: and(eq(noteSets.id, sett), eq(noteSets.orgId, orgId)),
    }))
  )
    notFound()
  const rows = !sett
    ? []
    : await db
        .select({ id: files.id, name: files.originalName, page: files.sourcePageNumber })
        .from(files)
        .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
        .where(
          and(
            eq(noteSets.orgId, orgId),
            eq(files.status, "done"),
            isNotNull(files.cleanedBlobUrl),
            eq(files.noteSetId, sett),
          ),
        )
        .orderBy(files.originalName, files.sourcePageNumber, files.sortOrder, files.createdAt)
  const pages = rows.map((r, i) => ({
    id: r.id,
    name: i + 1 + ". " + r.name + (r.page ? " · side " + r.page : ""),
  }))
  const blocked = !(await isDirector()) ? "Kun administratorer kan bestille AI-lesing." : await readerBlock(orgId)
  return (
    <>
      <a href={sett ? "/notesett/" + encodeURIComponent(sett) : "/notesett"}>← Tilbake til notesett</a>
      <Client key={sett} pages={pages} blocked={blocked} />
    </>
  )
}
