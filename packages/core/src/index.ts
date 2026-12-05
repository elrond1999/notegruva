export type {
  SongMetadata,
  PageFiling,
  LibraryEntry,
} from "./types.js"

export { scan, ocr } from "./ocr/index.js"

// Provider registries re-exported so clients configure providers through core
// (the facade) rather than depending on the leaf packages directly.
export { getImageOps, registerImageOps } from "@notegruva/image"
export type { ImageOps } from "@notegruva/image"
export { getOcrProvider, registerOcrProvider } from "@notegruva/ocr"
export type { OcrProvider, OcrLineRaw } from "@notegruva/ocr"
export { getVlmProvider, registerVlmProvider } from "@notegruva/vlm"
export type { VlmProvider, VlmRequest } from "@notegruva/vlm"

// Sheet-music vision tasks (prompts + parsing live here; the model that
// answers comes from the VLM registry above).
export { detectWithVision, detectRehearsalMarksWithVision } from "./vlm-tasks/index.js"

export { organize, buildTargetPath, toPageFilingFromAnalysis } from "./organizer/index.js"
export type { OrganizeResult } from "./organizer/index.js"

export { listLibrary, search } from "./library/index.js"
export type { SearchOptions } from "./library/index.js"

export { splitPdf } from "./pdf/index.js"

export { detectVerticalSplits } from "./split/index.js"
export type { VerticalSplitResult, VerticalSplitPart } from "./split/index.js"
export { trimSliceVerticalWhitespace } from "./split/trim.js"

export { clean } from "./clean/index.js"
export type { CropBox, Orientation, CleanAnalysis, CleanOptions, CleanResult, ImageType } from "./clean/index.js"

export { orient } from "./orient/index.js"
export type { OrientResult, OrientAnalysis, OrientSignal } from "./orient/types.js"

// Pipeline (definition + types only; import stage executors from subpaths)
export { pipeline } from "./pipeline/index.js"
export type {
  PipelineDefinition,
  FileStageDefinition,
  NoteSetStageDefinition,
  CleanStageInput,
  CleanStageOutput,
  OrientStageInput,
  OrientStageOutput,
  ExtractStageInput,
  ExtractStageOutput,
  MergeStageInput,
  MergeStageOutput,
  MergedMetadata,
  StoreStageInput,
  StoreStageOutput,
  ExternalStorageAdapter,
  FileInfo,
} from "./pipeline/index.js"
