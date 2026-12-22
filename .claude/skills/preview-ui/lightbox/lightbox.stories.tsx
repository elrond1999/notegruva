/**
 * The real Lightbox over a test list shaped like the all-files gallery: every
 * scan is its own entry, and the second scans sit at the end. Prints the focused
 * page id top left, so a screenshot proves where a key landed. Only this harness
 * can load it (see ../SKILL.md); it is outside the app's story glob on purpose.
 */
import { StrictMode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Lightbox } from "../../../../apps/web/src/app/_components/lightbox";
import { orderSetPages } from "../../../../apps/web/src/app/_components/lightbox-strip-model";
import { useLightboxFocus } from "../../../../apps/web/src/app/_components/use-lightbox-focus";
import type { PageEntry } from "../../../../apps/web/src/app/_components/types";
import { NewVoiceDialog } from "../../../../apps/web/src/app/notesett/[id]/_components/new-voice-dialog";
import { NoteSetPicker } from "../../../../apps/web/src/app/notesett/_components/note-set-picker";
import { VoicePickerPanel } from "../../../../apps/web/src/app/notesett/[id]/_components/voice-picker-panel";
import type { PickerGroup } from "../../../../apps/web/src/app/notesett/[id]/_components/voice-picker-model";
import { StagingAreaView, type PlaceTarget } from "../../../../apps/web/src/app/filer/_components/staging-area-view";
import type { StagingArea as StagingAreaData } from "../../../../apps/web/src/lib/staging-area";

export default { title: "Lightbox" };

const voice = (name: string) => ({
  pageCategory: "instrument",
  assignedInstrument: { name, key: null, voice: null, clef: null },
});

const rows: [string, string | null, Record<string, unknown>][] = [
  ["perc-a", null, voice("percussion")],
  ["perc-b", null, voice("percussion")],
  ["trombone", null, voice("trombone")],
  ["alto", null, voice("alto sax")],
  ["trumpet", null, voice("trumpet")],
  ["cover", null, { pageCategory: "cover" }],
  ["overview", null, { pageCategory: "overview" }],
  ["trombone-scan2", "trombone", voice("trombone")],
  ["alto-scan2", "alto", voice("alto sax")],
];

const flat = rows.map(([id, duplicateOfId, extra]) => ({
  id,
  name: id,
  duplicateOfId,
  cleanStatus: "done",
  updatedAt: "2026-01-01",
  ...extra,
})) as unknown as PageEntry[];

const pages: PageEntry[] = flat.map((p) => {
  const group = p.duplicateOfId ?? p.id;
  const others = flat.filter(
    (o) => o.id !== p.id && (o.duplicateOfId ?? o.id) === group,
  );
  return { ...p, duplicates: others.length > 0 ? others : undefined };
});

function Host({ start }: { start: string }) {
  const [index, setIndex] = useState(pages.findIndex((p) => p.id === start));
  const [closed, setClosed] = useState(false);
  if (closed) return <output id="focused">closed</output>;
  return (
    <>
      <Lightbox
        pages={pages}
        index={index}
        onClose={() => setClosed(true)}
        onNavigate={setIndex}
        noteSetId="story"
      />
      {createPortal(
        <output
          id="focused"
          style={{ position: "fixed", top: 0, left: 0, zIndex: 99999, color: "#fff" }}
        >
          {pages[index].id}
        </output>,
        document.body,
      )}
    </>
  );
}

export const Gallery = () => <Host start="alto" />;
/** Effects run twice, as in `next dev`: the back gesture's history copy must survive it. */
export const GalleryStrict = () => (
  <StrictMode>
    <Host start="alto" />
  </StrictMode>
);
export const GalleryOnSecondScan = () => <Host start="alto-scan2" />;

/**
 * A set's page: the strip holds every page (`orderSetPages`), the host holds the
 * open page by id, and a save comes back the way the server would answer it,
 * with the next version taking an ignored version's place (lib/page-review.ts).
 */
/**
 * What OCR would have stored for a fake sheet (the image route in
 * apps/web/.storybook/main.ts prints the file id on it): one line with the
 * part's name where the sheet prints its id, and one from the music. The
 * lightbox reads it to point at the printed name (lib/printed-name.ts).
 * `named` is what the line says, since an id like "tuba-landscape" names no
 * instrument.
 */
const FAKE_NAME_Y = 29 / 240;
const printed = (id: string, named: string) => {
  const [width, height] = id.includes("landscape") ? [2400, 1800] : [1800, 2400];
  const centerX = id.includes("nameright") ? width - 400 : 400;
  const lines = [
    { text: named, height: 140, centerY: FAKE_NAME_Y * height, centerX },
    { text: "mf cresc.", height: 60, centerY: 0.5 * height, centerX: width / 2 },
  ];
  return { ocrText: named, lines, rawLines: lines, pageHeight: height, pageWidth: width };
};

const setScans = (approved: string[] = [], landscape = false): PageEntry[] => {
  const base = { cleanStatus: "done", updatedAt: "2026-01-01" };
  const scan = (id: string, extra: Record<string, unknown> = {}) => {
    const name = (extra.assignedInstrument as { name?: string } | undefined)?.name;
    return {
      id,
      name: id,
      duplicateOfId: null,
      pageApprovedAt: approved.includes(id) ? "2026-11-01T10:00:00Z" : null,
      ...base,
      // A page on a voice prints that voice's name; the others print none.
      ...(name ? { extract: printed(id, name) } : {}),
      ...extra,
    } as unknown as PageEntry;
  };
  const trumpet = voice("trumpet");
  return [
    scan("cover", { pageCategory: "cover" }),
    scan("overview", { pageCategory: "overview" }),
    scan("horn", voice("horn")),
    scan("trumpet-new", { ...trumpet, sortOrder: 5 }),
    scan("trumpet-old", { duplicateOfId: "trumpet-new", extract: printed("trumpet-old", "trumpet") }),
    scan("trombone", voice("trombone")),
    // A sheet on its side (the fake image route reads "landscape" in the id),
    // and one that prints its name top right ("nameright").
    ...(landscape ? [scan("tuba-landscape", voice("tuba")), scan("tuba-2-nameright", voice("tuba"))] : []),
    scan("loose"),
  ];
};

const withGroups = (scans: PageEntry[]): PageEntry[] =>
  scans.map((p) => {
    const group = p.duplicateOfId ?? p.id;
    const others = scans.filter(
      (o) => o.id !== p.id && (o.duplicateOfId ?? o.id) === group,
    );
    return { ...p, duplicates: others.length > 0 ? others : undefined };
  });

function answer(scans: PageEntry[], d: { fileId: string; verdict: string | null; useInstead?: string }) {
  const now = "2026-11-06T10:00:00Z";
  const target = scans.find((p) => p.id === d.fileId);
  const page = target ? (target.duplicateOfId ?? target.id) : null;
  const next = scans.map((p) => {
    if (p.id === d.fileId) {
      return {
        ...p,
        ignoredAt: d.verdict === "ignored" ? now : null,
        pageApprovedAt: d.verdict === "approved" ? now : null,
        rescanRequestedAt: d.verdict === "rescan" ? now : null,
      };
    }
    // One approved version per page (clearOtherVersions in lib/page-review.ts).
    if ((p.duplicateOfId ?? p.id) !== page) return p;
    if (d.verdict === "approved") return { ...p, pageApprovedAt: null, rescanRequestedAt: null };
    if (d.verdict === "rescan") return { ...p, pageApprovedAt: null };
    return p;
  });
  const me = next.find((p) => p.id === d.fileId);
  if (!me) return next;
  const primaryId = me.duplicateOfId ?? me.id;
  const primary = next.find((p) => p.id === primaryId);
  const group = next.filter((p) => p.id === primaryId || p.duplicateOfId === primaryId);
  const live = group.filter((p) => !p.ignoredAt);
  if (!primary?.ignoredAt || live.length === 0) return next;
  const keep = live.find((p) => p.id === d.useInstead) ?? live[0];
  return next.map((p) => {
    if (p.id === keep.id) {
      return {
        ...p,
        duplicateOfId: null,
        pageCategory: primary.pageCategory,
        assignedInstrument: primary.assignedInstrument,
      };
    }
    return p.id === primaryId || p.duplicateOfId === primaryId
      ? { ...p, duplicateOfId: keep.id }
      : p;
  });
}

/** The server's answer to "Bruk denne" (`promoteVersion` in lib/page-review.ts, copied by hand). */
function answerSwap(scans: PageEntry[], d: { keep: string; demote: string }): PageEntry[] {
  const at = scans.find((p) => p.id === d.demote);
  const root = scans.find((p) => p.id === (at?.duplicateOfId ?? at?.id));
  if (!root || root.id === d.keep) return scans;
  return scans.map((p) => {
    if (p.id === d.keep) {
      return {
        ...p,
        duplicateOfId: null,
        pageCategory: root.pageCategory,
        assignedInstrument: root.assignedInstrument,
      };
    }
    return p.id === root.id || p.duplicateOfId === root.id
      ? { ...p, duplicateOfId: d.keep, pageApprovedAt: null, rescanRequestedAt: null }
      : p;
  });
}

/** The set's voices as "Velg stemme" lists them (the real page builds this
 *  with `pickerGroups` from the voice table's rows). */
function voiceGroups(scans: PageEntry[]): PickerGroup[] {
  const names = ["horn", "trumpet", "trombone", "tuba"];
  // Voices with no scan in this story, so the list is as long as a real set's
  // and has to scroll. A pick of one still lands: `voice(rowKey)`.
  const filler = (key: string, displayName: string, voices: string[]): PickerGroup => ({
    key,
    displayName,
    voices: voices.map((heading) => ({ rowKey: heading, heading, pageCount: 2, empty: null, aliases: "", other: null })),
  });
  return [
    filler("floyte", "Fløyte", ["Flute", "Piccolo"]),
    filler("klarinett", "Klarinett", ["Eb Alto Clarinet", "1st Bb Clarinet", "2nd Bb Clarinet", "3rd Bb Clarinet"]),
    filler("saksofon", "Saksofon", ["1st Eb Alto Sax", "2nd Eb Alto Sax", "Bb Tenor Sax", "Eb Baritone Sax"]),
    {
      key: "messing",
      displayName: "Messing",
      voices: names.map((name) => {
        const pageCount = scans.filter(
          (p) => !p.duplicateOfId && p.assignedInstrument?.name === name,
        ).length;
        return { rowKey: name, heading: name, pageCount, empty: pageCount === 0 ? ("missing" as const) : null, aliases: "", other: null };
      }),
    },
    filler("slagverk", "Slagverk", ["Timpani", "Percussion I", "Percussion II", "Mallets"]),
  ];
}

/** Headings as a real set's voice table gives them: a name, and for some
 *  voices the part's instrument list as a second line. */
const HEADINGS: Record<string, { name: string; detail: string | null }> = {
  horn: { name: "F Horn 1", detail: null },
  // Longer than its row: the name must be cut, never wrap (title-edge-check.mjs).
  trumpet: {
    name: "Solo Bb Cornet / Bb Trumpet / Flugelhorn (optional) with the Concert Band and Organ ad libitum",
    detail: null,
  },
  trombone: { name: "Mallet Percussion", detail: "(Marimba, Chimes, Glockenspiel)" },
  tuba: { name: "Tuba", detail: null },
};

/** Other sets of the org, as "Flytt til annet notesett…" lists them. */
const OTHER_SETS = [
  { id: "goddess", title: "Goddess of Fire", arranger: null },
  { id: "home-alone", title: "A Home Alone Christmas", arranger: ["John Williams"] },
];

function SetHost({
  start,
  approved,
  picker,
  named,
  landscape,
  move,
}: {
  start: string;
  approved?: string[];
  /** Wire "Flytt til annet notesett…" and "Flytt til usorterte" as the set's
   *  page does (note-set-detail.tsx): the real set picker opens over the
   *  lightbox, or the page goes straight to the staging area. Either takes
   *  the page (and its versions) out of the set and leaves the lightbox open
   *  on the next one. The line top left says where it went when it is closed. */
  move?: boolean;
  /** Give the voices real headings and the ✎ (a rename is kept by the story). */
  named?: boolean;
  /** Add two tuba pages after the trombone page: one that lies on its side,
   *  then an upright one that prints its name in the top right corner. */
  landscape?: boolean;
  /** Wire "Velg stemme" to the real voice list; a pick is saved in the story.
   *  "open" starts with the list open, as the button under a page in
   *  "Ukategorisert" does. */
  picker?: boolean | "open";
}) {
  const [scans, setScans_] = useState(() => setScans(approved, landscape));
  const [renamed, setRenamed] = useState<Record<string, string>>({});
  const headingOf = (page: PageEntry) => {
    const key = page.assignedInstrument?.name;
    const heading = key ? HEADINGS[key] : undefined;
    if (!key || !heading) return null;
    return { ...heading, name: renamed[key] ?? heading.name };
  };
  const [pickerOpen, setPickerOpen] = useState(picker === "open");
  // "Ny stemme", reached from the picker, with what was typed in its search.
  const [newVoiceName, setNewVoiceName] = useState<string | null>(null);
  const [moveFor, setMoveFor] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setTimeout(() => setScans_((s) => answer(s, detail)), 600);
    };
    const onSwap = (e: Event) => {
      if ((window as { __failSwaps?: boolean }).__failSwaps) return;
      const detail = (e as CustomEvent).detail as Parameters<typeof answerSwap>[1];
      setTimeout(
        () => setScans_((s) => answerSwap(s, detail)),
        (window as { __swapAnswerMs?: number }).__swapAnswerMs ?? 600,
      );
    };
    // A new analysis that puts the pages in another order.
    const onAnalysis = () => setScans_((s) => s.map((p, i) => ({ ...p, sortOrder: s.length - i })));
    window.addEventListener("stub-verdict", on);
    window.addEventListener("stub-swap", onSwap);
    window.addEventListener("stub-analysis", onAnalysis);
    return () => {
      window.removeEventListener("stub-verdict", on);
      window.removeEventListener("stub-swap", onSwap);
      window.removeEventListener("stub-analysis", onAnalysis);
    };
  }, []);
  const stripPages = orderSetPages(withGroups(scans), []);
  const focus = useLightboxFocus(stripPages);
  useEffect(() => focus.open(start), [start]); // eslint-disable-line react-hooks/exhaustive-deps
  const moveDialog = move ? (
    <NoteSetPicker
      open={moveFor !== null}
      onOpenChange={(open) => {
        if (!open) setMoveFor(null);
      }}
      title="Hvor hører siden til?"
      description="Sidene flyttes dit, og begge notesettene blir analysert på nytt."
      sets={OTHER_SETS}
      excludeId="story"
      onPick={async (set) => {
        setScans_((all) => all.filter((p) => p.id !== moveFor && p.duplicateOfId !== moveFor));
        setMoved(`${moveFor} to ${set.id}`);
        setMoveFor(null);
      }}
      onPickNew={async () => {
        setScans_((all) => all.filter((p) => p.id !== moveFor && p.duplicateOfId !== moveFor));
        setMoved(`${moveFor} to a new set`);
        setMoveFor(null);
      }}
    />
  ) : null;
  if (!focus.isOpen) {
    return (
      <>
        {moveDialog}
        <output id="focused" style={{ fontSize: 12 }}>
          closed{moved ? ` | moved ${moved}` : ""} | set:{" "}
          {stripPages.map((p) => p.id).join(", ")}
        </output>
      </>
    );
  }
  return (
    <>
      <Lightbox
        pages={stripPages}
        index={focus.index}
        onClose={move ? focus.close : () => {}}
        onNavigate={focus.navigate}
        noteSetId="story"
        coverFileId={move ? "cover" : undefined}
        onMovePage={move ? setMoveFor : undefined}
        onMovePageToStaging={
          move
            ? (id) => {
                setScans_((all) => all.filter((p) => p.id !== id && p.duplicateOfId !== id));
                setMoved(`${id} to usorterte`);
              }
            : undefined
        }
        getVoiceHeading={named ? headingOf : undefined}
        getVoiceRename={
          named
            ? (page) => {
                const key = page.assignedInstrument?.name;
                const heading = headingOf(page);
                if (!key || !heading) return null;
                return {
                  value: heading.name,
                  renamed: key in renamed,
                  pageCount: 1,
                  onSave: async (name) => {
                    setRenamed(({ [key]: _old, ...rest }) => (name.trim() ? { ...rest, [key]: name.trim() } : rest));
                    return { saved: true };
                  },
                  onMerge: async () => {},
                };
              }
            : undefined
        }
        voicePicker={
          picker
            ? {
                open: pickerOpen,
                onOpenChange: setPickerOpen,
                hasVoice: (page) => page.assignedInstrument != null,
                render: (page) => (
                  <VoicePickerPanel
                    pageId={page.id}
                    groups={voiceGroups(scans)}
                    currentRowKey={page.assignedInstrument?.name ?? null}
                    onPick={async (rowKey) =>
                      setScans_((all) =>
                        // As the server does: a hidden version placed on a
                        // voice is a page of its own (updateAssignedInstrument).
                        all.map((p) =>
                          p.id === page.id ? ({ ...p, ...voice(rowKey), duplicateOfId: null } as PageEntry) : p,
                        ),
                      )
                    }
                    onUnassign={
                      page.assignedInstrument
                        ? async () =>
                            setScans_((all) =>
                              all.map((p) =>
                                p.id === page.id ? { ...p, pageCategory: null, assignedInstrument: null } : p,
                              ),
                            )
                        : undefined
                    }
                    onNewVoice={(name) => {
                      setNewVoiceName(name);
                      setPickerOpen(false);
                    }}
                    onClose={() => setPickerOpen(false)}
                  />
                ),
              }
            : undefined
        }
      />
      {moveDialog}
      {newVoiceName !== null && (
        <NewVoiceDialog
          pageName="loose"
          suggestions={newVoiceName ? [newVoiceName] : []}
          voices={[]}
          onCreate={async () => null}
          onClose={() => setNewVoiceName(null)}
        />
      )}
      {createPortal(
        <output
          id="focused"
          style={{ position: "fixed", top: 0, left: 0, zIndex: 99999, color: "#fff", fontSize: 12 }}
        >
          on {stripPages[focus.index]?.id} | used:{" "}
          {stripPages.filter((p) => !p.duplicateOfId && !p.ignoredAt).map((p) => p.id).join(", ")}
          {" | approved: "}
          {scans.filter((p) => p.pageApprovedAt).map((p) => p.id).join(", ") || "none"}
        </output>,
        document.body,
      )}
    </>
  );
}

export const SetFromLoosePage = () => <SetHost start="loose" />;
/**
 * "Velg stemme" from the page view: a page with no voice has the button above
 * the verdicts, and every page has "Flytt til annen stemme…" in the menu. The
 * real voice list opens beside the page (a panel on the right; a sheet at the
 * bottom with `--device "iPhone 13"`), and a pick is kept by the story, so the
 * title and the strip show the page on its new voice. Proves the list's keys
 * do not reach the lightbox (Enter on a voice must not approve the page), and
 * that Escape and the back gesture close the list before the lightbox.
 */
export const SetPickVoiceForLoosePage = () => <SetHost start="loose" picker />;
/** As the button under a page in "Ukategorisert" opens it: list already open. */
export const SetPickVoiceListOpen = () => <SetHost start="loose" picker="open" />;
export const SetMovePageToAnotherVoice = () => <SetHost start="horn" picker />;
export const SetOnPageWithVersions = () => <SetHost start="trumpet-new" />;
/**
 * A hidden version that is another part (page 1 of Trombone 2 hidden behind
 * page 1 of Trombone 1): the menu says "Flytt denne versjonen til en
 * stemme…", and a pick moves that version on its own, not the page in use.
 * `--act 'wait:1500' 'click:text=Flere handlinger' 'wait:400' 'click:text=Flytt denne versjonen' 'wait:700' 'click:text=horn >> nth=-1' 'wait:700'`
 * then reads "used: …, trumpet-new, trumpet-old" top left.
 */
export const SetMoveHiddenVersionToVoice = () => <SetHost start="trumpet-old" picker />;
/**
 * The cover opened full size from the set's header ("Forside"), with
 * "Flytt til annet notesett…" and "Flytt til usorterte" in "Flere
 * handlinger". Every lightbox on the set's page gets both (docs/use-cases.md,
 * UC-6b); on 2026-11-17 the cover's and the overview's had neither. Drive it
 * with `--act 'wait:1500' 'click:text=Flere handlinger' 'wait:300' 'click:text=Flytt til annet notesett' 'wait:500'`,
 * or `'click:text=Flytt til usorterte'` for the staging area.
 */
export const SetMoveCoverToAnotherSet = () => <SetHost start="cover" move />;
/**
 * Voices with real headings and the ✎: the name stands above the page's top
 * left corner with the verdict beside it. `start="trombone"` has a second
 * title line. Shoot the name field with `--act 'wait:1500' 'click:[aria-label="Endre stemmenavn"]' 'wait:300'`.
 */
export const SetOnNamedVoice = () => <SetHost start="horn" named />;
export const SetOnNamedVoiceWithDetail = () => <SetHost start="trombone" named />;
/** A name longer than its row: cut with "…", on one line. */
export const SetOnLongNamedVoice = () => <SetHost start="trumpet-new" named />;
/** A page on its side after an upright one: the title must follow the page's
 *  left edge across the turn (title-edge-check.mjs). */
export const SetWithLandscapePage = () => <SetHost start="trombone" named landscape picker />;
/** The version in use is approved; Enter on the older one must move the approval. */
export const SetOnOlderVersionOfApprovedPage = () => (
  <SetHost start="trumpet-old" approved={["trumpet-new"]} />
);
/** Rows from before the one-approved-version rule: both versions approved. */
export const SetOnOlderVersionBothApproved = () => (
  <SetHost start="trumpet-old" approved={["trumpet-new", "trumpet-old"]} />
);

/**
 * The staging area with the real lightbox (docs/use-cases.md, UC-7): open a
 * page, tick pages with X, Space or "Velg" while stepping through them, and
 * "Legg i notesett…" opens the picker over the lightbox. A place removes the
 * pages from the list, as the server's refresh would, and the lightbox goes on
 * to the next page left. Top left: what is ticked and what was placed.
 */
function StagingHost() {
  const all = Array.from({ length: 8 }, (_, i) => ({
    id: `loose-${i + 1}`,
    name: `loose-${i + 1}.png`,
    status: "done" as const,
    updatedAt: "2026-01-01",
    hasOriginal: false,
    duplicateIds: [],
  }));
  const [left, setLeft] = useState(all);
  const [log, setLog] = useState("none");
  const area: StagingAreaData = {
    suggestions: [],
    ignored: [],
    sections: [
      {
        batchId: "b1",
        channel: "sftp",
        label: "Skanning fra skriveren",
        createdAt: new Date("2026-11-17T13:02:00Z"),
        movedFrom: null,
        pages: left,
        clusters: [{ kind: "loose", label: null, pages: left }],
        scanCutPages: 0,
      },
    ],
  };
  const place = (fileIds: string[], target: PlaceTarget) => {
    setLeft((pages) => pages.filter((p) => !fileIds.includes(p.id)));
    const to = target.kind === "new" ? "new" : target.noteSetId;
    setLog(`${fileIds.join(",")} -> ${to}`);
    return to;
  };
  return (
    <>
      <StagingAreaView
        area={area}
        pickable={[
          { id: "ha", title: "A Home Alone Christmas", arranger: ["Paul Lavender"] },
          { id: "hf", title: "Home for Christmas", arranger: ["John Philip Hannevik"] },
          { id: "gf", title: "Goddess of Fire", arranger: null },
        ]}
        onPlace={place}
        onAccept={() => undefined}
        onDismiss={() => undefined}
        lightbox={(props) => <Lightbox {...props} />}
      />
      {createPortal(
        <output
          id="placed"
          style={{ position: "fixed", top: 0, left: 0, zIndex: 99999, color: "#fff", background: "#000" }}
        >
          placed: {log}
        </output>,
        document.body,
      )}
    </>
  );
}

export const StagingWithTicks = () => <StagingHost />;
