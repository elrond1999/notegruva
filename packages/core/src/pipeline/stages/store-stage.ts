import type { MergedMetadata } from "./merge-stage.js"

export interface FileInfo {
  fileId: string
  cleanedBlobUrl: string
}

export interface ExternalStorageAdapter {
  store(data: {
    noteSetId: string
    metadata: MergedMetadata
    files: FileInfo[]
  }): Promise<void>
}

export interface StoreStageInput {
  noteSetId: string
  metadata: MergedMetadata
  files: FileInfo[]
  adapter: ExternalStorageAdapter
}

export interface StoreStageOutput {
  stored: boolean
}

/**
 * Store stage: persist merged metadata to an external system.
 * Uses the provided adapter (no-op by default).
 */
export async function executeStoreStage(
  input: StoreStageInput,
): Promise<StoreStageOutput> {
  await input.adapter.store({
    noteSetId: input.noteSetId,
    metadata: input.metadata,
    files: input.files,
  })
  return { stored: true }
}

/** No-op adapter for initial implementation. */
export const noopStorageAdapter: ExternalStorageAdapter = {
  async store() {
    // No-op — external storage not configured yet
  },
}
