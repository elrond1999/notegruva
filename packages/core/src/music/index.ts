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
  MUSIC_SUGGEST,
  REFERENCE_PAGES,
  STAFF_WIDTH_TOLERANCE,
  judgeMusic,
  namedPages,
  pagesToRead,
  planMusicPass,
  scoreMusicPlan,
  suggestedSets,
} from "./pass.js"
export type { MusicCandidateSet, MusicPage, MusicPlanEntry, MusicVerdict, NamedPageEvidence } from "./pass.js"

// The staff detector, for scripts in the web app: clients import from core,
// never from the leaf packages.
export { STAFF_ANALYSIS_WIDTH, detectStaves, measureStaffWidth, staffLineRow, staffWidth } from "@notegruva/image"
export type { DetectedStaff } from "@notegruva/image"
