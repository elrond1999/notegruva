import type { ParseResult, InstrumentEntry, InstrumentGroupKey } from "@notegruva/parser"
import { getInstrumentGroup, getInstrumentGroupDefinition } from "@notegruva/parser"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ValidateFileInput {
  fileId: string
  parseResult: ParseResult
  isDuplicate: boolean
}

export interface ValidateStageInput {
  files: ValidateFileInput[]
}

export interface ScoreCheck {
  passed: boolean
  /** File identified as the conductor's score, if any. */
  fileId: string | null
  /** Number of distinct instruments detected on the score page. */
  instrumentCount: number
  /** Confidence 0–1 for the score identification. */
  confidence: number
}

export interface PartsCompletenessCheck {
  passed: boolean
  /** Instruments expected from the score. */
  expected: InstrumentEntry[]
  /** Instruments found across non-score, non-duplicate part pages. */
  found: InstrumentEntry[]
  /** Instruments listed on the score but not found in any part page. */
  missing: InstrumentEntry[]
}

export interface ValidationChecklist {
  scoreIdentified: ScoreCheck
  partsComplete: PartsCompletenessCheck
}

export interface InstrumentSummary {
  name: string
  key: string
  voice: number
  fileIds: string[]
  group: InstrumentGroupKey
}

export interface ValidateStageOutput {
  checklist: ValidationChecklist
  /** Deduplicated instruments found across all non-duplicate files. */
  instruments: InstrumentSummary[]
}

// ---------------------------------------------------------------------------
// Score-detection heuristics
// ---------------------------------------------------------------------------

/** Words that, when found in OCR text, suggest a conductor's score. */
const SCORE_KEYWORDS = [
  "full score",
  "conductor's score",
  "conductor score",
  "conductors score",
  "partitur",
  "score",
  "dirigent",
]

/**
 * Score a single file on how likely it is to be the conductor's score.
 *
 * Heuristics (each contributes to a 0–1 confidence):
 *  1. Instrument count — the score lists far more instruments than a part page.
 *  2. Keyword presence — "Score", "Full Score", "Partitur", etc.
 *  3. Low instrument confidence — score pages often *list* instruments without
 *     being *for* a single instrument, so the per-page instrument confidence
 *     can be lower while the count is high.
 */
function scoreFileConfidence(
  file: ValidateFileInput,
  maxInstrumentCount: number,
): number {
  const { parseResult } = file

  // Distinct instruments on this page (name + key)
  const distinctInstruments = new Set(parseResult.instruments.map(instrumentId))
  const count = distinctInstruments.size

  // 1. Instrument density: ratio of this page's instruments to the max seen
  const densityScore = maxInstrumentCount > 0 ? count / maxInstrumentCount : 0

  // 2. Keyword match in the raw OCR text
  const lowerRaw = parseResult.raw.toLowerCase()
  const lines = lowerRaw.split("\n")

  let keywordScore = 0
  for (const kw of SCORE_KEYWORDS) {
    if (!lowerRaw.includes(kw)) continue
    // Bonus: keyword appears in one of the first 5 lines (prominent placement)
    const prominent = lines.slice(0, 5).some((l) => l.includes(kw))
    keywordScore = prominent ? 0.4 : 0.2
    // "full score" / "partitur" are stronger signals than bare "score"
    if (kw !== "score") {
      keywordScore += 0.1
    }
    break
  }

  // 3. Must have at least 3 distinct instruments to even be considered
  if (count < 3) return 0

  // Weighted combination
  const combined = densityScore * 0.6 + keywordScore * 0.4
  return Math.min(combined, 1)
}

// ---------------------------------------------------------------------------
// Completeness check
// ---------------------------------------------------------------------------

/** Canonical identity: "name:key:voice" (key may be empty) */
function instrumentId(entry: InstrumentEntry): string {
  return `${entry.name}:${entry.key}:${entry.voice}`
}

function buildCompletenessCheck(
  scoreInstruments: InstrumentEntry[],
  partFiles: ValidateFileInput[],
): PartsCompletenessCheck {
  const expectedKeys = new Set(scoreInstruments.map(instrumentId))

  const found: InstrumentEntry[] = []
  const foundKeys = new Set<string>()

  for (const f of partFiles) {
    for (const inst of f.parseResult.instruments) {
      const key = instrumentId(inst)
      if (!foundKeys.has(key)) {
        foundKeys.add(key)
        found.push(inst)
      }
    }
  }

  const missing = scoreInstruments.filter((i) => !foundKeys.has(instrumentId(i)))

  return {
    passed: missing.length === 0,
    expected: scoreInstruments,
    found,
    missing,
  }
}

// ---------------------------------------------------------------------------
// Stage executor
// ---------------------------------------------------------------------------

/**
 * Validate stage: identify the conductor's score and check part completeness.
 *
 * Pure function — no I/O. Operates on already-extracted parse results.
 */
export function executeValidateStage(
  input: ValidateStageInput,
): ValidateStageOutput {
  // Only consider non-duplicate files
  const active = input.files.filter((f) => !f.isDuplicate)

  if (active.length === 0) {
    return {
      checklist: {
        scoreIdentified: { passed: false, fileId: null, instrumentCount: 0, confidence: 0 },
        partsComplete: { passed: false, expected: [], found: [], missing: [] },
      },
      instruments: [],
    }
  }

  // Find max instrument count across all pages (needed for density scoring)
  const maxInstrumentCount = Math.max(
    ...active.map((f) => new Set(f.parseResult.instruments.map(instrumentId)).size),
  )

  // Score each file
  const scored = active.map((f) => ({
    file: f,
    confidence: scoreFileConfidence(f, maxInstrumentCount),
  }))

  // Pick the best candidate
  scored.sort((a, b) => b.confidence - a.confidence)
  const best = scored[0]

  // Threshold: need reasonable confidence to call it a score
  const SCORE_THRESHOLD = 0.3
  const scoreIdentified = best.confidence >= SCORE_THRESHOLD

  const scoreCheck: ScoreCheck = {
    passed: scoreIdentified,
    fileId: scoreIdentified ? best.file.fileId : null,
    instrumentCount: scoreIdentified
      ? new Set(best.file.parseResult.instruments.map(instrumentId)).size
      : 0,
    confidence: best.confidence,
  }

  // Completeness: compare score's instruments against all other (non-score) part pages
  let partsComplete: PartsCompletenessCheck

  if (scoreIdentified) {
    const scoreFileId = best.file.fileId
    const partFiles = active.filter((f) => f.fileId !== scoreFileId)
    partsComplete = buildCompletenessCheck(best.file.parseResult.instruments, partFiles)
  } else {
    // Can't check completeness without a score
    partsComplete = { passed: false, expected: [], found: [], missing: [] }
  }

  // Aggregate all instruments across non-duplicate files
  const instrumentFileMap = new Map<string, InstrumentSummary>()
  for (const f of active) {
    for (const inst of f.parseResult.instruments) {
      const id = instrumentId(inst)
      const existing = instrumentFileMap.get(id)
      if (existing) {
        if (!existing.fileIds.includes(f.fileId)) {
          existing.fileIds.push(f.fileId)
        }
      } else {
        instrumentFileMap.set(id, {
          name: inst.name,
          key: inst.key,
          voice: inst.voice,
          fileIds: [f.fileId],
          group: getInstrumentGroup(inst.name),
        })
      }
    }
  }

  const instruments = [...instrumentFileMap.values()]
  instruments.sort((a, b) => {
    const ga = getInstrumentGroupDefinition(a.group)
    const gb = getInstrumentGroupDefinition(b.group)
    return ga.sortOrder - gb.sortOrder || a.name.localeCompare(b.name) || a.voice - b.voice
  })

  return {
    checklist: {
      scoreIdentified: scoreCheck,
      partsComplete,
    },
    instruments,
  }
}
