/**
 * Matching pages by the music printed on them. Pure rules and scoring; the
 * reading itself is the OMR service's (`apps/omr`), and the web app runs the
 * pass (`lib/music-pass.ts`).
 */
export { ONSET_GRID, ONSET_POSITIONS, parseBarFacts } from "./bar-facts.js"
export type { BarFacts, PageBarFacts } from "./bar-facts.js"
export { barScore, musicFeatures, musicMatch, musicPile } from "./match.js"
export type { MusicFeatures, MusicPile } from "./match.js"
export {
  MUSIC_CLOSE,
  MUSIC_PLACE,
  MUSIC_SHARED,
  MUSIC_SUGGEST,
  MUSIC_SUGGEST_OTHER,
  OTHER_REFERENCE_PAGES,
  REFERENCE_PAGES,
  STAFF_WIDTH_TOLERANCE,
  judgeMusic,
  namedPages,
  otherSetReads,
  pagesToRead,
  pagesToScore,
  pairKey,
  planMusicPass,
  scoreMusicPlan,
  sharedMusic,
  suggestedSets,
} from "./pass.js"
export type {
  MusicCandidate,
  MusicCandidateSet,
  MusicJudgeContext,
  MusicPage,
  MusicPassPage,
  MusicPlanEntry,
  MusicSetKind,
  MusicVerdict,
  NamedPageEvidence,
} from "./pass.js"
export { REFERENCE_VOICES, matchVoices, nextReferenceStep, referenceVoices } from "./reference.js"
export type { ReferencePage, ReferenceStep } from "./reference.js"

// The staff detector, for scripts in the web app: clients import from core,
// never from the leaf packages.
export { STAFF_ANALYSIS_WIDTH, detectStaves, measureStaffWidth, staffLineRow, staffWidth } from "@notegruva/image"
export type { DetectedStaff } from "@notegruva/image"
