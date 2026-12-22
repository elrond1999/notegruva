// Stands in for `@/app/notesett/[id]/actions` in the lightbox harness. Saves nothing.
const noop = async () => {};
// How the "server" answers a verdict (save-queue-check.mjs sets it on the
// window): how long it takes, and whether it refuses or never answers. An
// answer that never comes is what a browser with no network gets.
interface StubServer {
  answerMs?: number;
  verdict?: "refuse" | "no-answer";
}
const answer = async () => {
  const { answerMs = 0, verdict } = (window as { __stubServer?: StubServer }).__stubServer ?? {};
  if (answerMs) await new Promise((r) => setTimeout(r, answerMs));
  if (verdict === "refuse") throw new Error("Notesettet finnes ikke");
  if (verdict === "no-answer") throw new TypeError("Failed to fetch");
};
// Tells the story, like setPageVerdict below (version-pick-check.mjs). With
// `window.__failSwaps` set, the save fails.
export const swapDuplicatePrimary = async (keep: string, demote: string) => {
  window.dispatchEvent(new CustomEvent("stub-swap", { detail: { keep, demote } }));
  if ((window as { __failSwaps?: boolean }).__failSwaps) throw new Error("Lagringen feilet");
};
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
  await answer();
  window.dispatchEvent(new CustomEvent("stub-verdict-saved", { detail: { fileId, verdict } }));
};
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
export const updateNoteSetMetadata = noop;
export const sendFeedback = noop;
export const abortPipeline = noop;
export const deleteNoteSetAndLeave = noop;
export const moveNoteSetToStaging = noop;
