export interface FileStageDefinition {
  name: string
  /** Stages that must complete before this one runs. Empty = starts immediately. */
  dependsOn: string[]
}

export interface NoteSetStageDefinition {
  name: string
  dependsOn: string[]
}

export interface PipelineDefinition {
  fileStages: FileStageDefinition[]
  noteSetStages: NoteSetStageDefinition[]
}
