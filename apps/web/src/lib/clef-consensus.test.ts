import { describe, expect, it } from "vitest";
import { hasVariableClef } from "@notegruva/parser";
import { reconcileClefsWithinVoice, type ClefConsensusInput } from "./clef-consensus";

const page = (fileId: string, name: string, clef?: string, extra: Partial<ClefConsensusInput> = {}): ClefConsensusInput => ({
  fileId,
  name,
  key: "",
  voice: 1,
  ...(clef ? { clef } : {}),
  isManual: false,
  ...extra,
});

describe("reconcileClefsWithinVoice", () => {
  it("gives page 2 of a euphonium part the bass clef of page 1 (Cirque Du Soleil)", () => {
    const out = reconcileClefsWithinVoice([page("p1", "euphonium", "bass"), page("p2", "euphonium")], hasVariableClef);
    expect(out).toEqual([{ fileId: "p2", newClef: "bass" }]);
  });

  it("treats a C clef as no clef", () => {
    const out = reconcileClefsWithinVoice([page("p1", "euphonium", "bass"), page("p2", "euphonium", "c")], hasVariableClef);
    expect(out).toEqual([{ fileId: "p2", newClef: "bass" }]);
  });

  it("leaves a clef-less page alone when the voice has both editions", () => {
    const out = reconcileClefsWithinVoice(
      [page("tc", "baritone", "treble"), page("bc", "baritone", "bass"), page("p2", "baritone")],
      hasVariableClef,
    );
    expect(out).toEqual([]);
  });

  it("keeps baritone and euphonium apart, and other voices and keys apart", () => {
    const out = reconcileClefsWithinVoice(
      [
        page("b1", "baritone", "treble"),
        page("e2", "euphonium"),
        page("b2", "baritone", undefined, { voice: 2 }),
        page("bb", "baritone", undefined, { key: "Bb" }),
      ],
      hasVariableClef,
    );
    expect(out).toEqual([]);
  });

  it("skips fixed-clef instruments and manual pages", () => {
    const out = reconcileClefsWithinVoice(
      [
        page("t1", "trombone", "treble"),
        page("t2", "trombone"),
        page("e1", "euphonium", "bass"),
        page("e2", "euphonium", undefined, { isManual: true }),
      ],
      hasVariableClef,
    );
    expect(out).toEqual([]);
  });
});
