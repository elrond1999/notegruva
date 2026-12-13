import { orgHasFeature } from "@/lib/org-features"
export async function readerBlock(orgId: string) {
  if (!(await orgHasFeature(orgId, "ai"))) return "AI-lesing er ikke aktivert for organisasjonen."
  return process.env.OPENAI_API_KEY?.trim() ? "" : "OpenAI-nøkkel mangler på serveren."
}
