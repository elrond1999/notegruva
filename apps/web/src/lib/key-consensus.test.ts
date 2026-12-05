import { describe, it, expect } from "vitest";
import { reconcileKeysWithinVoice } from "./key-consensus";

describe("reconcileKeysWithinVoice", () => {
  it("inherits the key from a sibling page when one page lost it", () => {
    const result = reconcileKeysWithinVoice([
      { fileId: "p1", name: "alto sax", key: "Eb", voice: 1, isManual: false },
      { fileId: "p2", name: "alto sax", key: "", voice: 1, isManual: false },
    ]);
    expect(result).toEqual([{ fileId: "p2", newKey: "Eb" }]);
  });

  it("does not change files that already have a key", () => {
    const result = reconcileKeysWithinVoice([
      { fileId: "p1", name: "alto sax", key: "Eb", voice: 1, isManual: false },
      { fileId: "p2", name: "alto sax", key: "Eb", voice: 1, isManual: false },
    ]);
    expect(result).toEqual([]);
  });

  it("does not touch voices where every page is keyless", () => {
    // No source of truth — leave them alone rather than guess.
    const result = reconcileKeysWithinVoice([
      { fileId: "p1", name: "trombone", key: "", voice: 1, isManual: false },
      { fileId: "p2", name: "trombone", key: "", voice: 1, isManual: false },
    ]);
    expect(result).toEqual([]);
  });

  it("skips files marked manual", () => {
    const result = reconcileKeysWithinVoice([
      { fileId: "p1", name: "alto sax", key: "Eb", voice: 1, isManual: false },
      { fileId: "p2", name: "alto sax", key: "", voice: 1, isManual: true },
    ]);
    expect(result).toEqual([]);
  });

  it("treats different voices as independent buckets", () => {
    const result = reconcileKeysWithinVoice([
      { fileId: "alto-1-p1", name: "alto sax", key: "Eb", voice: 1, isManual: false },
      { fileId: "alto-1-p2", name: "alto sax", key: "", voice: 1, isManual: false },
      { fileId: "alto-2-p1", name: "alto sax", key: "Eb", voice: 2, isManual: false },
      { fileId: "alto-2-p2", name: "alto sax", key: "", voice: 2, isManual: false },
    ]);
    expect(result).toContainEqual({ fileId: "alto-1-p2", newKey: "Eb" });
    expect(result).toContainEqual({ fileId: "alto-2-p2", newKey: "Eb" });
    expect(result).toHaveLength(2);
  });

  it("treats different clefs as independent buckets", () => {
    // Bass-clef baritone and treble-clef baritone are distinct slots even
    // though they share name+voice; key consensus should not cross over.
    const result = reconcileKeysWithinVoice([
      { fileId: "bc", name: "baritone", key: "Bb", voice: 1, clef: "bass", isManual: false },
      { fileId: "tc", name: "baritone", key: "", voice: 1, clef: "treble", isManual: false },
    ]);
    expect(result).toEqual([]);
  });

  it("picks the most frequent key when sources disagree", () => {
    const result = reconcileKeysWithinVoice([
      { fileId: "p1", name: "clarinet", key: "Bb", voice: 1, isManual: false },
      { fileId: "p2", name: "clarinet", key: "Bb", voice: 1, isManual: false },
      // One scan misread the key designator
      { fileId: "p3", name: "clarinet", key: "B", voice: 1, isManual: false },
      { fileId: "p4", name: "clarinet", key: "", voice: 1, isManual: false },
    ]);
    expect(result).toEqual([{ fileId: "p4", newKey: "Bb" }]);
  });

  it("abstains when a voice genuinely spans two transpositions (flex parts)", () => {
    // Eb and Bb are both valid transpositions of the same instrument-voice
    // (e.g. Eb Bass + Bb Bass, both "tuba, voice 1"). A keyless sibling is
    // genuinely ambiguous — guessing would mis-file it onto one transposition
    // and the dedupe stages would then drop it as a false duplicate. Leave it.
    const result = reconcileKeysWithinVoice([
      { fileId: "p1", name: "clarinet", key: "Eb", voice: 1, isManual: false },
      { fileId: "p2", name: "clarinet", key: "Bb", voice: 1, isManual: false },
      { fileId: "p3", name: "clarinet", key: "", voice: 1, isManual: false },
    ]);
    expect(result).toEqual([]);
  });

  it("does nothing when there are no files to fix", () => {
    expect(reconcileKeysWithinVoice([])).toEqual([]);
  });
});
