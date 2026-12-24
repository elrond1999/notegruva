export type {
  PipelineDefinition,
  FileStageDefinition,
  NoteSetStageDefinition,
} from "./types.js"

export { pipeline } from "./definition.js"
export {
  groupPages,
  pagesNamedBy,
  unattendedMergeTarget,
  splitSegments,
  matchExistingSet,
  separateEditions,
  arrangersAgree,
  arrangersConflict,
  hasAnyCredit,
  isCatalogCreditTitle,
  normalizeNames,
  normalizeTitle,
  sameTitle,
  titlesMatch,
  titlesSimilar,
  usableTitle,
} from "./group-pages.js"
export { clusterStagedPages, groupSuggestions, suggestSetsForStagedPages } from "./staging-match.js"
export { CLIPPED_MARGIN, clippedLetters, edgeLines, lettersGained, preferWholeCopies, replaceInUse } from "./clipped-copy.js"
export { PENCIL_MARGIN, preferCleanCopies } from "./pencil-copy.js"
export type { PreferCleanOptions } from "./pencil-copy.js"
export type { CopyText, DuplicateLink, PreferWholeOptions, PreferWholeResult } from "./clipped-copy.js"
export { detectEditions, setsOfEdition } from "./editions.js"
export type { EditionOptions, EditionPage, Editions, EditionSet } from "./editions.js"
export { HEADER_BAND, runningTitles } from "./running-titles.js"
export {
  countGatherSongs,
  GATHER_CONFIRM_PAGES,
  GATHER_CONFIRM_SETS,
  GATHER_MAX_SONGS,
  GATHER_TOP_BAND,
  gatherFits,
  gatherTextOf,
  gatherVerdict,
  indexGatherPage,
  needsGatherConfirmation,
  readGatherPick,
} from "./text-gather.js"
export type { GatherIndex, GatherPick, GatherText, GatherVerdict } from "./text-gather.js"
export type {
  PageSuggestion,
  StagedCluster,
  StagedPageEvidence,
  SuggestableSet,
  SuggestionGroup,
  SuggestionReason,
} from "./staging-match.js"
export type {
  DocumentEvidence,
  ExistingSet,
  PageEvidence,
  PageGroup,
  SetMatch,
  UnsureReason,
} from "./group-pages.js"

// Stage executors are intentionally NOT re-exported here to avoid
// pulling heavy dependencies (paddle OCR, sharp) into bundles that
// only need the pipeline definition. Import stages directly:
//   import { executeCleanStage } from "@notegruva/core/pipeline/stages/clean-stage"

export type { CleanStageInput, CleanStageOutput } from "./stages/clean-stage.js"
export type { OrientStageInput, OrientStageOutput } from "./stages/orient-stage.js"
export type { ExtractStageInput, ExtractStageOutput, OcrLine, MusicRegion } from "./stages/extract-stage.js"
export type {
  ParseFileInput,
  ParseFileResult,
  ParseStageInput,
  ParseStageOutput,
} from "./stages/parse-stage.js"
export type {
  DedupeFileInput,
  DedupeStageInput,
  DedupeStageOutput,
  DuplicatePair,
} from "./stages/dedupe-stage.js"
export type { PageBox } from "./stages/score-page-match.js"
export type { MergeStageInput, MergeStageOutput, MergedMetadata } from "./stages/merge-stage.js"
export type {
  ValidateFileInput,
  ValidateStageInput,
  ValidateStageOutput,
  ValidationChecklist,
  ScoreCheck,
  PartsCompletenessCheck,
} from "./stages/validate-stage.js"
export type {
  AnalyzeFileInput,
  AnalyzeStageInput,
  AnalyzeStageOutput,
  AnalyzePageResult,
  OverviewInstrument,
} from "./stages/analyze-stage.js"
export type {
  PieceCluster,
  PieceClusterOptions,
  PieceClusterPageInput,
  PieceClusterStageInput,
  PieceClusterStageOutput,
  PieceBoundary,
  PieceBoundaryEvidence,
} from "./stages/piece-cluster-stage.js"
export type {
  StoreStageInput,
  StoreStageOutput,
  ExternalStorageAdapter,
  FileInfo,
} from "./stages/store-stage.js"
