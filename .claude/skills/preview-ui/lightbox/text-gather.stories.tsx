/**
 * Tapping a line of text in the real Lightbox (docs/use-cases.md, UC-6c), with a
 * host that answers from this file. The line top left says what the host was asked
 * to move. `text-gather-check.mjs` drives these.
 */
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Lightbox } from "../../../../apps/web/src/app/_components/lightbox";
import type { PageEntry } from "../../../../apps/web/src/app/_components/types";
import { TextGatherContext, type TextGatherHost } from "../../../../apps/web/src/app/_components/use-text-gather";
import type { GatherAnswer, GatherLine } from "../../../../apps/web/src/lib/text-gather-types";

export default { title: "Text gather" };

const ids = ["Mambo--Trumpet 1--Ordrenummer 000049457", "Mambo--Trumpet 2--Ordrenummer 000049457"];
const pages = ids.map((id) => ({
  id,
  name: id,
  duplicateOfId: null,
  cleanStatus: "done",
  updatedAt: 1,
  pageCategory: "instrument",
  assignedInstrument: { name: id.split("--")[1], key: null, voice: null, clef: null },
})) as unknown as PageEntry[];

const ok = (over: Partial<GatherAnswer>): GatherAnswer => ({
  verdict: "ok",
  songs: 2,
  otherSets: 2,
  own: 12,
  unsorted: { count: 9, key: "u" },
  sets: [],
  ...over,
});
const pagesOf = (title: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `${title}--Trumpet ${i + 1}--`, version: 1 }));
const sets: GatherAnswer["sets"] = [
  { id: "polar", title: "West Side Story", count: 14, key: "p", blocked: null, pages: pagesOf("America", 14) },
  { id: "jul", title: "Latin Favourites", count: 2, key: "j", blocked: "approved", pages: [] },
];
const none: Partial<GatherAnswer> = { unsorted: { count: 0, key: "0" }, sets: [] };

/** Where the fake sheet prints its three texts (.storybook/main.ts). */
const linesOf = (id: string, staging: boolean): GatherLine[] => {
  const [title, part, order] = id.split("--");
  return [
    {
      text: title,
      box: { left: 0.365, top: 0.045, width: 0.27, height: 0.055 },
      answer: staging ? ok({ own: 0, sets: [{ ...sets[0], title: "Mambo", count: 8, pages: [] }] }) : ok({ sets }),
    },
    {
      text: part,
      box: { left: 0.073, top: 0.14, width: 0.15, height: 0.034 },
      answer: ok({ ...none, verdict: "weak", songs: 43, otherSets: 43 }),
    },
    {
      text: order,
      box: { left: 0.012, top: 0.39, width: 0.035, height: 0.22 },
      answer: ok({ own: 20, unsorted: { count: 5, key: "o" } }),
    },
  ];
};

function Host({ staging = false }: { staging?: boolean }) {
  const [index, setIndex] = useState(0);
  const [closed, setClosed] = useState(false);
  const [said, setSaid] = useState("nothing");
  const host = useMemo<TextGatherHost>(
    () => ({
      onSet: staging ? null : "story",
      loadLines: async (id) => linesOf(id, staging),
      count: async (_id, texts) =>
        texts.length > 1 ? ok({ own: 1, unsorted: { count: 2, key: "two" } }) : ok({ ...none, own: 0, songs: 0, otherSets: 0 }),
      gather: async (request) => {
        await new Promise((r) => setTimeout(r, 300));
        const unsorted = request.unsortedKey === null ? 0 : 9;
        const moved = unsorted + (request.sets.length > 0 ? 14 : 0);
        if (moved > 20 && !request.confirmed) return { needsConfirmation: true };
        setSaid(`moved ${moved} into ${request.into ?? "new"}`);
        return { ok: true, noteSetId: request.into ?? "new", moved, isNew: request.into === null };
      },
      onGathered: () => undefined,
    }),
    [staging],
  );
  return (
    <TextGatherContext.Provider value={host}>
      {!closed && (
        <Lightbox
          pages={pages}
          index={index}
          onClose={() => setClosed(true)}
          onNavigate={setIndex}
          noteSetId={staging ? undefined : "story"}
        />
      )}
      {createPortal(
        <output id="said" style={{ position: "fixed", top: 0, left: 0, zIndex: 99999, color: closed ? "#000" : "#fff", fontSize: 10 }}>
          {closed ? "closed | " : ""}
          {index} | {said}
        </output>,
        document.body,
      )}
    </TextGatherContext.Provider>
  );
}

export const OnSet = () => <Host />;
export const InStaging = () => <Host staging />;
