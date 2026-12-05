"use server"

import { getOrgId } from "@/lib/auth"
import { readHeaderStats } from "@/lib/note-set-count"
import type { HeaderStats } from "@/app/_components/header-stats-model"

/** The numbers behind the top bar's rotating fact, refreshed by the client on navigation. */
export async function loadHeaderStats(): Promise<HeaderStats> {
  return readHeaderStats(await getOrgId())
}
