// Stands in for `@/app/notesett/[id]/actions` in the lightbox harness. Saves nothing.
const noop = async () => {};
export const swapDuplicatePrimary = noop;
export const unlinkDuplicate = noop;
export const ignoreFile = noop;
export const unignoreFile = noop;
// Tells the story, so it can play the server's answer back (lightbox.stories.tsx).
export const setPageVerdict = async (
  _noteSetId: string,
  fileId: string,
  verdict: string | null,
  useInstead?: string,
) => {
  window.dispatchEvent(
    new CustomEvent("stub-verdict", { detail: { fileId, verdict, useInstead } }),
  );
};
export const rerunVisionOcr = noop;
export const rerunAnalysis = noop;
export const updatePageCategory = noop;
export const updateCoverFile = noop;
// Image edits tell the story what reached the server (image-edit-check.mjs).
export const applyImageEdit = async (fileId: string, edit: unknown, fallbackReason?: string) => {
  window.dispatchEvent(
    new CustomEvent("stub-image-edit", { detail: { path: "server", fileId, edit, fallbackReason } }),
  );
};
export const storeImageEdit = async (form: FormData) => {
  const cleaned = form.get("cleaned") as Blob;
  const preview = form.get("preview") as Blob;
  const size = await new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = URL.createObjectURL(cleaned);
  });
  window.dispatchEvent(
    new CustomEvent("stub-image-edit", {
      detail: {
        path: "browser",
        fileId: form.get("fileId"),
        edit: JSON.parse(String(form.get("edit"))),
        cleaned: { type: cleaned.type, bytes: cleaned.size, ...size },
        preview: { type: preview.type, bytes: preview.size },
      },
    }),
  );
  return { stored: true as const };
};

// The set page's header (set-page.stories.tsx).
export const approveNoteSet = async () => ({ approvedAt: "2026-11-19T12:00:00Z", approvedBy: "Test" });
export const unapproveNoteSet = noop;
export const updateNoteSetMetadata = noop;
export const sendFeedback = noop;
export const abortPipeline = noop;
export const deleteNoteSetAndLeave = noop;
export const moveNoteSetToStaging = noop;
