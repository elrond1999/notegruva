import { describe, expect, it } from "vitest";
import { JUNIOR_VOICE, SOLO_VOICE } from "@notegruva/parser";
import { formatVoiceHeading, splitVoiceHeading } from "./voice-heading";

describe("formatVoiceHeading", () => {
  it("shows the voice number only above 1", () => {
    expect(formatVoiceHeading("clarinet", "Bb", 1)).toBe("clarinet (Bb)");
    expect(formatVoiceHeading("clarinet", "Bb", 2)).toBe("clarinet 2 (Bb)");
  });

  it("names the solo voice", () => {
    expect(formatVoiceHeading("clarinet", "Bb", SOLO_VOICE)).toBe("clarinet solo (Bb)");
    expect(formatVoiceHeading("vocal", "", SOLO_VOICE)).toBe("vocal solo");
  });

  it("names a junior part", () => {
    expect(formatVoiceHeading("clarinet", "Bb", JUNIOR_VOICE)).toBe("clarinet junior (Bb)");
  });

  it("adds the clef after the key when asked", () => {
    expect(formatVoiceHeading("euphonium", "", SOLO_VOICE, "bass")).toBe("euphonium solo (BC)");
    expect(formatVoiceHeading("baritone", "Bb", 1, "treble")).toBe("baritone (Bb, TC)");
  });
});

describe("splitVoiceHeading", () => {
  it("moves a percussion part's equipment list under its name", () => {
    expect(splitVoiceHeading("Percussion I (Snare Drum, Bass Drum, Hi-Hat Cymbal)", "slagverk")).toEqual({
      name: "Percussion I",
      detail: "(Snare Drum, Bass Drum, Hi-Hat Cymbal)",
    });
    expect(
      splitVoiceHeading("Mallet Percussion (Marimba, Optional Xylophone, Chimes, Optional Bells)", "slagverk"),
    ).toEqual({ name: "Mallet Percussion", detail: "(Marimba, Optional Xylophone, Chimes, Optional Bells)" });
  });

  it("reads any bracket on a percussion voice as equipment, even names the parser lacks", () => {
    expect(splitVoiceHeading("Percussion 2 (Bongos, Congas)", "slagverk")).toEqual({
      name: "Percussion 2",
      detail: "(Bongos, Congas)",
    });
  });

  it("splits an instrument list on any voice", () => {
    expect(splitVoiceHeading("Keyboard (Piano, Synth)", "annet")).toEqual({
      name: "Keyboard",
      detail: "(Piano, Synth)",
    });
  });

  it("keeps brackets that are not an instrument list in the name", () => {
    for (const [heading, group] of [
      ["Baritone (T.C.)", "baryton-euphonium"],
      ["Trombone (Bass Clef)", "trombone"],
      ["clarinet 2 (Bb)", "klarinett"],
      ["Percussion (Opt.)", "slagverk"],
      ["Timpani", "slagverk"],
    ]) {
      expect(splitVoiceHeading(heading, group)).toEqual({ name: heading, detail: null });
    }
  });
});
