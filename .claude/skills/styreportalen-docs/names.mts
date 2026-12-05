// Offline: the voice names proposeMissingVoices gives and the voices matchVoice picks, with no
// portal and no sign-in. Run from apps/web:
//   npx tsx ../../.claude/skills/styreportalen-docs/names.mts [band] ['<json AssignedInstrument[]>' | sweep]
// band (optional): "standard" for the default voice list a band starts with (default-voices.tsv
// beside this file, copied from the portal 2026-10-27), or a file of the band's voices, one per
// line as "name<TAB>gruppe" (gruppe optional; `portal.mts list` output works). Default: empty band,
// so every name is built from the instrument (nameFromParts).
// With a JSON list: what the sync's check would offer for exactly those parts (name | gruppe),
// e.g. the voices a director saw in the "stemmer finnes ikke" banner.
// With "sweep": every parser instrument x key ("", C, Bb, Eb, F) x voice (solo, 1-5). Prints each
// band voice with the labels that land in it (look for a key landing in another key's voice), the
// band voices nothing reaches, then each label that misses and the name it would be created under.
// With neither: every instrument, lone voice 1 and voices 1 + 2, each in its usual key.
// A name that looks like the raw label ("Trombone Bb 1") means matchVoice could not map the
// styled name back and the proposal fell back: fix the matcher or PORTAL_NAME.
import { readFileSync } from "node:fs"
import { getCanonicalInstrumentNames, getInstrumentGroup, SOLO_VOICE } from "../../../packages/parser/src/index.js"
import type { AssignedInstrument } from "@/app/_components/types"
import { proposeMissingVoices } from "@/lib/external/styreportalen/voice-plan"
import type { PortalVoice } from "@/lib/external/styreportalen/voice-plan"
import { formatVoiceLabel } from "@/lib/external/styreportalen/voice-label"
import { matchVoice, USUAL_KEY } from "@/lib/external/styreportalen/voice-match"

const [bandArg, modeArg] = process.argv.slice(2)

function readBand(arg: string | undefined): PortalVoice[] {
  if (!arg) return []
  const file = arg === "standard" ? new URL("./default-voices.tsv", import.meta.url) : arg
  return readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.split("\t").map((c) => c.trim()))
    .filter(([name]) => name)
    .map(([name, gruppe = ""]) => ({ name, gruppe, hidden: false }))
}

const band = readBand(bandArg)
const names = getCanonicalInstrumentNames().sort()
const part = (name: string, key: string, voice: number): AssignedInstrument => ({
  name,
  key,
  voice,
  group: getInstrumentGroup(name),
})

if (modeArg === "sweep") {
  const panel = band.map((v) => v.name)
  const hits = new Map<string, string[]>()
  const misses: string[] = []
  for (const name of names)
    for (const key of ["", "C", "Bb", "Eb", "F"])
      for (const voice of [SOLO_VOICE, 1, 2, 3, 4, 5]) {
        const a = part(name, key, voice)
        const label = formatVoiceLabel(a)
        const hit = matchVoice(label, panel)
        if (hit) hits.set(hit, [...(hits.get(hit) ?? []), label])
        else misses.push(`${label} -> ${proposeMissingVoices([a], band)[0]?.name ?? "(name taken)"}`)
      }
  console.log("=== band voice <= labels that land in it")
  for (const v of panel) if (hits.has(v)) console.log(`${v.padEnd(22)} <= ${hits.get(v)?.join(", ")}`)
  console.log(`=== never reached: ${panel.filter((v) => !hits.has(v)).join(", ")}`)
  console.log("=== misses: label -> created as")
  for (const m of misses) console.log(m)
} else if (modeArg) {
  const proposals = proposeMissingVoices(JSON.parse(modeArg) as AssignedInstrument[], band)
  for (const p of proposals) console.log(`${p.name} | ${p.gruppe}`)
  console.log(`(${proposals.length} to create)`)
} else {
  // Keys a part is written in that the name still spells out ("Horn in F 1").
  const KEY: Readonly<Record<string, string>> = { ...USUAL_KEY, horn: "F", "tenor horn": "Eb" }
  for (const name of names) {
    const v = (voice: number) => part(name, KEY[name] ?? "", voice)
    const one = proposeMissingVoices([v(1)], band).map((p) => p.name).join(", ") || "(exists)"
    const two = proposeMissingVoices([v(1), v(2)], band).map((p) => p.name).join(", ") || "(exists)"
    console.log(`${name.padEnd(20)} | ${one.padEnd(26)} | ${two}`)
  }
}
