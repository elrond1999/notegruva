/**
 * The tab's save queue with the real parts around it: a page with a set's
 * pages, the real lightbox over it, "Lagrer …" by the title, and the top bar
 * every other page has. Two sets, so a save can fail after its page is left.
 * The "server" is `stored` below: `router.refresh()` serves it again after a
 * moment. `save-queue-check.mjs` drives it.
 */
import { useEffect, useState } from "react";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { Lightbox } from "../../../../apps/web/src/app/_components/lightbox";
import { LightboxSavesContext } from "../../../../apps/web/src/app/_components/lightbox-saves";
import { BackgroundSavesIndicator } from "../../../../apps/web/src/app/_components/background-saves-indicator";
import { SaveQueueHost } from "../../../../apps/web/src/app/_components/save-queue-host";
import { applyPatches } from "../../../../apps/web/src/app/_components/save-queue";
import { saveQueue, useSaveStatus, useSaveView } from "../../../../apps/web/src/app/_components/use-save-queue";
import {
  setViewKey,
  useLightboxSavesOnSet,
  type SetView,
} from "../../../../apps/web/src/app/notesett/[id]/_components/use-background-saves";
import { pageVerdict, withPageVerdict, type PageVerdict } from "../../../../apps/web/src/lib/page-verdict";
import type { PageEntry } from "../../../../apps/web/src/app/_components/types";

export default { title: "Save queue" };

type Sets = Record<string, PageEntry[]>;

const TITLES: Record<string, string> = { loch: "Loch Lomond", goddess: "Goddess of Fire" };
const seed = (set: string): PageEntry[] =>
  ["flute", "horn", "tuba"].map(
    (name) =>
      ({
        id: `${set}-${name}`,
        name,
        cleanStatus: "done",
        updatedAt: 1,
        pageCategory: "instrument",
        assignedInstrument: { name, key: "C", voice: 1 },
      }) as unknown as PageEntry,
  );

function SetPage({ id, pages: served }: { id: string; pages: PageEntry[] }) {
  const { saves, patches } = useSaveView<SetView>(
    setViewKey(id),
    { label: TITLES[id], href: `#${id}` },
    served,
  );
  const status = useSaveStatus();
  const lightboxSaves = useLightboxSavesOnSet(saves);
  const { pages } = applyPatches<SetView>(
    { pages: served, coverFileId: null, expectedInstruments: null },
    patches,
  );
  const [open, setOpen] = useState<number | null>(null);
  return (
    <LightboxSavesContext.Provider value={lightboxSaves}>
      <div className="set-hero-saves" id="by-title">
        <BackgroundSavesIndicator status={status} view={setViewKey(id)} onDismiss={saveQueue.dismissError} />
      </div>
      <h2>{TITLES[id]}</h2>
      <ul id="pages">
        {pages.map((page, i) => (
          <li key={page.id}>
            <button type="button" onClick={() => setOpen(i)}>
              {page.name}
            </button>{" "}
            <output>{pageVerdict(page) ?? "none"}</output>
          </li>
        ))}
      </ul>
      {open !== null && (
        <Lightbox pages={pages} index={open} onClose={() => setOpen(null)} onNavigate={setOpen} noteSetId={id} />
      )}
    </LightboxSavesContext.Provider>
  );
}

function App() {
  const [stored] = useState<{ sets: Sets }>(() => ({ sets: { loch: seed("loch"), goddess: seed("goddess") } }));
  const [served, setServed] = useState<Sets>(stored.sets);
  const [route, setRoute] = useState("loch");
  const [refreshes, setRefreshes] = useState(0);

  useEffect(() => {
    const save = (e: Event) => {
      const { fileId, verdict } = (e as CustomEvent<{ fileId: string; verdict: PageVerdict | null }>).detail;
      stored.sets = Object.fromEntries(
        Object.entries(stored.sets).map(([set, pages]) => [
          set,
          pages.map((p) => (p.id === fileId ? withPageVerdict(p, verdict) : p)),
        ]),
      );
    };
    window.addEventListener("stub-verdict-saved", save);
    getRouter().refresh.mockImplementation(() => {
      setRefreshes((n) => n + 1);
      setTimeout(() => setServed({ ...stored.sets }), 300);
    });
    return () => window.removeEventListener("stub-verdict-saved", save);
  }, [stored]);

  const go = (to: string) => {
    // A new visit is served what is stored by then.
    setServed({ ...stored.sets });
    setRoute(to);
  };
  return (
    <div className="page-shell">
      <header className="top-bar">
        <span className="brand-mark">Notegruva</span>
        <div style={{ marginLeft: "auto" }} id="top-bar">
          <SaveQueueHost />
        </div>
      </header>
      <nav>
        {["loch", "goddess", "list"].map((to) => (
          <button key={to} type="button" id={`go-${to}`} onClick={() => go(to)}>
            {to}
          </button>
        ))}
        <output id="refreshes">{refreshes}</output>
      </nav>
      {route === "list" ? <h2>Notesett</h2> : <SetPage key={route} id={route} pages={served[route]} />}
    </div>
  );
}

export const TwoSets = () => <App />;
