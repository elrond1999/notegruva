import type { PipelineDefinition } from "./types.js"

export const pipeline: PipelineDefinition = {
  fileStages: [
    { name: "orient", dependsOn: [] },
    { name: "clean", dependsOn: ["orient"] },
    { name: "extract", dependsOn: ["clean"] },
  ],
  noteSetStages: [
    { name: "dedupe", dependsOn: [] },
    { name: "analyze", dependsOn: ["dedupe"] },
    { name: "store", dependsOn: ["analyze"] },
  ],
}
