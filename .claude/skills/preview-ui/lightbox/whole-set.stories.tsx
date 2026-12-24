/**
 * The whole page of a set (`NoteSetDetail`), with a server the check plays by
 * hand: `window.__set` steps an analysis and stores its result,
 * `router.refresh()` serves what is stored, and the page's poll reads it. For
 * what no single part shows: the last result stays while the set is analyzed
 * again (docs/use-cases.md, *Guiding principle*). `whole-set-check.mjs` drives it.
 */
import { useEffect, useState } from "react";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { NoteSetDetail } from "../../../../apps/web/src/app/notesett/[id]/_components/note-set-detail";

export default { title: "Whole set" };

type Props = Parameters<typeof NoteSetDetail>[0];
type SetFile = Props["initialFiles"][number];
type Stored = { noteSet: Props["noteSet"]; files: SetFile[] };

const file = (id: string, sortOrder: number, voice: string | null): SetFile => ({
  id,
  originalName: `${id}.png`,
  status: "done",
  cleanedBlobUrl: `blob:${id}`,
  cleanAnalysis: null,
  duplicateOfId: null,
  ignoredAt: null,
  rescanRequestedAt: null,
  pageApprovedAt: null,
  sortOrder,
  fileSize: 1000,
  activeStage: null,
  extract: null,
  pageCategory: voice ? "instrument" : "cover",
  pageCategorySource: "auto",
  assignedInstrument: voice ? { name: voice, key: "C", voice: 1 } : null,
  assignedInstrumentSource: voice ? "auto" : null,
  updatedAt: 1,
  isNew: false,
  sinceResult: false,
});

const seed = (analyzed: boolean): Stored => ({
  noteSet: {
    id: "loch",
    title: "Loch Lomond",
    composer: null,
    lyricist: null,
    arranger: ["Jonathan Bates"],
    recordingArtist: null,
    metadata: null,
    coverFileId: "cover",
    expectedInstruments: null,
    voiceNames: {},
    pipelineStatus: analyzed ? "done" : "analyzing",
    analyzed,
    externalIngestStatus: "idle",
    externalSyncCheck: null,
    externalUrl: null,
    externalIngestedAt: null,
    externalIngestError: null,
    externalIngestWarnings: [],
    externalIngestProgress: null,
    pagesAddedAt: null,
    latestPageAt: null,
    pendingImageEdits: 0,
  },
  files: [
    file("cover", 0, null),
    file("flute-1", 1, "flute"),
    file("flute-2", 2, "flute"),
    file("horn-1", 3, "horn"),
    file("stray", 4, "trumpet"),
    file("tuba-1", 5, "tuba"),
  ],
});

function App({ analyzed }: { analyzed: boolean }) {
  const [stored] = useState<{ now: Stored }>(() => ({ now: seed(analyzed) }));
  const [served, setServed] = useState(stored.now);
  const [refreshes, setRefreshes] = useState(0);
  useEffect(() => {
    const setStatus = (pipelineStatus: string) => {
      stored.now = { ...stored.now, noteSet: { ...stored.now.noteSet, pipelineStatus } };
    };
    const onMove = (e: Event) => {
      const { fileIds } = (e as CustomEvent<{ fileIds: string[] }>).detail;
      stored.now = { ...stored.now, files: stored.now.files.filter((f) => !fileIds.includes(f.id)) };
      setStatus("file_processing");
    };
    window.addEventListener("stub-move", onMove);
    (window as unknown as { __set: unknown }).__set = {
      status: setStatus,
      /** Another tab, or the printer, put a page in the set. */
      add: (id: string) => {
        stored.now = {
          ...stored.now,
          files: [
            ...stored.now.files,
            { ...file(id, 9, null), status: "pending", cleanedBlobUrl: null, pageCategory: null, sinceResult: true },
          ],
        };
        setStatus("file_processing");
      },
      read: (status: SetFile["status"]) => {
        stored.now = { ...stored.now, files: stored.now.files.map((f) => ({ ...f, status })) };
      },
      /** The new result: every page read and on a voice, the voices in another order. */
      finish: (voices: Record<string, string>) => {
        const files = stored.now.files.map((f, i) => ({
          ...file(f.id, stored.now.files.length - i, voices[f.id] ?? f.assignedInstrument?.name ?? null),
          pageApprovedAt: f.pageApprovedAt,
        }));
        stored.now = { noteSet: { ...stored.now.noteSet, analyzed: true }, files };
        setStatus("done");
      },
    };
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/api/ingest/reextract")) return Response.json({ queued: 1 });
      if (!url.includes("/api/ingest/progress")) return url.includes("/api/") ? Response.json(null) : realFetch(input, init);
      const { ids } = JSON.parse(String(init?.body)) as { ids: string[] };
      const { noteSet, files } = stored.now;
      return Response.json({
        ...noteSet,
        pageCount: files.length,
        pages: files
          .filter((f) => ids.includes(f.id))
          .map((f) => (f.status === "done" ? { ...f, errorMessage: null } : { id: f.id, status: f.status, activeStage: null })),
      });
    };
    getRouter().refresh.mockImplementation(() => {
      setRefreshes((n) => n + 1);
      setTimeout(() => setServed(stored.now), 300);
    });
    return () => {
      window.removeEventListener("stub-move", onMove);
      window.fetch = realFetch;
    };
  }, [stored]);

  return (
    <div className="page-shell">
      <output id="refreshes" style={{ position: "fixed", top: 0, left: 0, zIndex: 99999, background: "#fff", fontSize: 12 }}>
        {refreshes}
      </output>
      <main className="main-content">
        <NoteSetDetail
          noteSet={served.noteSet}
          initialFiles={served.files}
          sessionCapturedAt={null}
          review={null}
          pickableSets={[
            { id: "goddess", title: "Goddess of Fire", arranger: null },
            { id: "home-alone", title: "A Home Alone Christmas", arranger: ["John Williams"] },
          ]}
          usualVoices={[]}
          newPagesAfterSync={0}
          splitSuggestion={null}
        />
      </main>
    </div>
  );
}

export const Analyzed = () => <App analyzed />;
export const FirstTime = () => <App analyzed={false} />;
