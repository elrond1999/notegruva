import { describe, it, expect } from "vitest";
import {
  computeSetLetterConsensus,
  computeStaffShortThreshold,
  deriveMissingRehearsalLetters,
  isVoiceStructurallyShort,
  missingLettersIndicateMissingPages,
  missingSongs,
  songRangeText,
} from "./voice-completeness";

const v = (
  totalStaves: number,
  opts: {
    hasStaffData?: boolean;
    hasFinalBarline?: boolean;
    hasSequenceGap?: boolean;
    missingPagesLikely?: boolean;
  } = {},
) => ({
  totalStaves,
  hasStaffData: opts.hasStaffData ?? true,
  hasFinalBarline: opts.hasFinalBarline ?? false,
  hasSequenceGap: opts.hasSequenceGap ?? false,
  missingPagesLikely: opts.missingPagesLikely ?? false,
});

describe("computeStaffShortThreshold", () => {
  it("returns null when fewer than three voices have staff data", () => {
    expect(computeStaffShortThreshold([])).toBeNull();
    expect(computeStaffShortThreshold([v(10), v(12)])).toBeNull();
  });

  it("ignores voices without staff data when counting eligible voices", () => {
    expect(
      computeStaffShortThreshold([
        v(10),
        v(12),
        v(0, { hasStaffData: false }),
        v(0, { hasStaffData: false }),
      ]),
    ).toBeNull();
  });

  it("returns 0.45 × median of voices with staff data", () => {
    expect(computeStaffShortThreshold([v(10), v(12), v(14)])).toBeCloseTo(5.4);
  });

  it("uses median, not mean — resists outlier voices", () => {
    // Median of [5, 12, 14, 14, 100] = 14.
    expect(
      computeStaffShortThreshold([v(5), v(12), v(14), v(14), v(100)]),
    ).toBeCloseTo(6.3);
  });
});

describe("isVoiceStructurallyShort", () => {
  it("never flags when threshold is null", () => {
    expect(isVoiceStructurallyShort(v(0), null)).toBe(false);
  });

  it("never flags voices without staff data", () => {
    expect(isVoiceStructurallyShort(v(0, { hasStaffData: false }), 5)).toBe(
      false,
    );
  });

  it("flags voices whose total is strictly below the threshold", () => {
    expect(isVoiceStructurallyShort(v(4), 6)).toBe(true);
    expect(isVoiceStructurallyShort(v(6), 6)).toBe(false);
    expect(isVoiceStructurallyShort(v(7), 6)).toBe(false);
  });

  it("does not flag a single-page voice with many staves (piccolo case)", () => {
    // Loch Lomond scenario: piccolo crams the whole part onto one page with
    // 10 staves; median across the set is ~13.
    const voices = [v(10), v(12), v(13), v(15), v(17), v(20)];
    const threshold = computeStaffShortThreshold(voices)!;
    expect(threshold).toBeCloseTo(6.75);
    expect(isVoiceStructurallyShort(v(10), threshold)).toBe(false);
  });

  it("flags a voice that is genuinely missing pages", () => {
    // Loch Lomond scenario: alto sax v1 has only 3 staves on its single page.
    const voices = [v(3), v(12), v(13), v(15), v(17), v(20)];
    const threshold = computeStaffShortThreshold(voices)!;
    expect(isVoiceStructurallyShort(v(3), threshold)).toBe(true);
  });

  it("flags a voice that has page 2 but no page 1 (Loch Lomond regression)", () => {
    // Real-world bug: dedupe collapsed page 1 onto page 2 of the treble-clef
    // baritone. The remaining single page had a final barline AND a healthy
    // staff count, so neither existing signal caught it. The explicit pageIndex
    // sequence is ground truth: a voice that owns a "page 2" marker without a
    // sibling page 1 is missing pages.
    const voices = [v(10), v(12), v(13), v(15), v(17), v(20)];
    const threshold = computeStaffShortThreshold(voices)!;
    expect(
      isVoiceStructurallyShort(
        v(10, { hasFinalBarline: true, hasSequenceGap: true }),
        threshold,
      ),
    ).toBe(true);
  });

  it("flags a sequence gap even when the threshold cannot be computed", () => {
    // A tiny set (no threshold) shouldn't silence a clear "page 2 of N, no
    // page 1" signal. Sequence gap is independent of the per-set staff median.
    expect(
      isVoiceStructurallyShort(
        v(10, { hasFinalBarline: true, hasSequenceGap: true }),
        null,
      ),
    ).toBe(true);
  });

  it("does not flag a short voice that has a confirmed final barline", () => {
    // The detector saw the ending on this voice — the part is complete
    // regardless of how few staves it has. Catches the percussion II case
    // where a 6-stave single-page part is below the median but is in fact
    // the entire piece for that voice.
    const voices = [v(6), v(12), v(13), v(15), v(17), v(20)];
    const threshold = computeStaffShortThreshold(voices)!;
    expect(
      isVoiceStructurallyShort(v(6, { hasFinalBarline: true }), threshold),
    ).toBe(false);
    // Sanity check: same total without the barline still flags.
    expect(isVoiceStructurallyShort(v(6), threshold)).toBe(true);
  });

  it("flags a voice whose missing-letter pattern indicates a missing page, even with final barline", () => {
    // Missing-page detection via rehearsal-mark coverage overrides
    // hasFinalBarline. A voice can end on the last page (final barline
    // present) and still be missing an interior page.
    const voices = [v(15), v(15), v(15)];
    const threshold = computeStaffShortThreshold(voices)!;
    expect(
      isVoiceStructurallyShort(
        v(15, { hasFinalBarline: true, missingPagesLikely: true }),
        threshold,
      ),
    ).toBe(true);
  });

  it("does not flag when missingPagesLikely is false", () => {
    expect(
      isVoiceStructurallyShort(v(15, { missingPagesLikely: false }), 5),
    ).toBe(false);
  });
});

describe("computeSetLetterConsensus", () => {
  it("returns null when fewer than the absolute floor of voices are in the set", () => {
    expect(computeSetLetterConsensus([])).toBeNull();
    expect(
      computeSetLetterConsensus([
        { voiceLetters: ["A", "B"] },
        { voiceLetters: ["A", "B"] },
      ]),
    ).toBeNull();
  });

  it("excludes a letter that appears on only one voice (OCR misread)", () => {
    // The stray "X" on voice #4 is most likely an OCR misread. Only letters
    // shared by a majority enter the consensus — X (1/4) doesn't.
    expect(
      computeSetLetterConsensus([
        { voiceLetters: ["A", "B", "C"] },
        { voiceLetters: ["A", "B", "C"] },
        { voiceLetters: ["A", "B", "C"] },
        { voiceLetters: ["A", "B", "C", "X"] },
      ]),
    ).toEqual(["A", "B", "C"]);
  });

  it("rejects a low-recall set where only a minority of voices register the letter", () => {
    // Real-world false positive (A Starlit Fantasy): the detector picked up
    // letter C on 3 of 30 voices and the consensus then flagged the other
    // 27 voices as missing-pages, including voices whose scans were
    // complete. The majority-fraction guard zeroes the consensus when the
    // detector's recall is too low to claim a set-wide signal.
    const voices = Array.from({ length: 30 }, (_, i) => ({
      voiceLetters: i < 3 ? ["C"] : [],
    }));
    expect(computeSetLetterConsensus(voices)).toEqual([]);
  });

  it("includes a letter once the majority share it", () => {
    // 5 of 8 voices share A (≥ ceil(8 * 0.5) = 4). B only on 2/8 → drops.
    const voices = [
      { voiceLetters: ["A", "B"] },
      { voiceLetters: ["A", "B"] },
      { voiceLetters: ["A"] },
      { voiceLetters: ["A"] },
      { voiceLetters: ["A"] },
      { voiceLetters: [] },
      { voiceLetters: [] },
      { voiceLetters: [] },
    ];
    expect(computeSetLetterConsensus(voices)).toEqual(["A"]);
  });

  it("uses the absolute floor in tiny sets where 50% rounds below three", () => {
    // 4 voices, 50% = 2, but the absolute floor of 3 still applies, so
    // a letter shared by 2 of 4 voices does NOT enter the consensus.
    expect(
      computeSetLetterConsensus([
        { voiceLetters: ["A"] },
        { voiceLetters: ["A"] },
        { voiceLetters: [] },
        { voiceLetters: [] },
      ]),
    ).toEqual([]);
  });

  it("counts duplicate letters within a voice only once toward the consensus", () => {
    expect(
      computeSetLetterConsensus([
        { voiceLetters: ["A", "A", "A"] },
        { voiceLetters: ["A"] },
        { voiceLetters: ["B"] },
      ]),
    ).toEqual([]);
  });
});

describe("missingLettersIndicateMissingPages", () => {
  const consensus = ["A", "B", "C", "D", "E", "F", "G"];

  it("returns false when there are no missing letters", () => {
    expect(missingLettersIndicateMissingPages(consensus, consensus)).toBe(false);
  });

  it("returns false when consensus is null or empty", () => {
    expect(missingLettersIndicateMissingPages(["A"], null)).toBe(false);
    expect(missingLettersIndicateMissingPages(["A"], [])).toBe(false);
  });

  it("tolerates a single mid-sequence miss (likely OCR slip)", () => {
    // Voice has A, B, D, E, F, G — missing only C, and there are letters
    // after the gap, so the page that *would* contain C is almost certainly
    // present and Vision just didn't pick the glyph up.
    expect(
      missingLettersIndicateMissingPages(["A", "B", "D", "E", "F", "G"], consensus),
    ).toBe(false);
  });

  it("tolerates a single missing first letter (also likely OCR slip)", () => {
    // Voice still has letters after the gap → not a "missing first page"
    // signal we trust on this evidence alone.
    expect(
      missingLettersIndicateMissingPages(["B", "C", "D", "E", "F", "G"], consensus),
    ).toBe(false);
  });

  it("flags a missing terminal letter (likely missing last page)", () => {
    expect(
      missingLettersIndicateMissingPages(["A", "B", "C", "D", "E", "F"], consensus),
    ).toBe(true);
  });

  it("flags any missing pattern with 2+ gaps", () => {
    expect(
      missingLettersIndicateMissingPages(["A", "B", "C"], consensus),
    ).toBe(true);
    expect(
      missingLettersIndicateMissingPages(["A", "C", "E", "G"], consensus),
    ).toBe(true);
  });
});

describe("deriveMissingRehearsalLetters", () => {
  it("returns null when consensus is null", () => {
    expect(deriveMissingRehearsalLetters(["A"], null)).toBeNull();
  });

  it("returns letters in consensus but not in voice", () => {
    expect(
      deriveMissingRehearsalLetters(["A", "C"], ["A", "B", "C", "D"]),
    ).toEqual(["B", "D"]);
  });

  it("returns empty array when the voice covers the consensus", () => {
    expect(
      deriveMissingRehearsalLetters(["A", "B", "C"], ["A", "B", "C"]),
    ).toEqual([]);
  });
});

describe("missingSongs", () => {
  // "18 Christmas Songs": every voice holds songs 1 to 18 on 11 pages.
  const book = [[1, 2], [3, 4], [5], [6, 7], [8], [9, 10], [11], [12, 13], [14, 15], [16], [17, 18]];
  const voice = (key: string, pageSongs: number[][]) => ({ key, pageSongs });

  it("flags a voice with 1 page where the others have 11", () => {
    const voices = [voice("flute", [[17, 18]]), voice("clarinet", book), voice("trumpet", book), voice("horn", book)];
    const flagged = missingSongs(voices, true);
    expect(flagged.get("flute")).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect([...flagged.keys()]).toEqual(["flute"]);
  });

  it("flags a voice whose first page was never scanned, in a set of two voices", () => {
    // "12 Easy Christmas Songs": three songs on each page.
    const flagged = missingSongs(
      [
        voice("flute", [[4, 5, 6], [7, 8, 9], [10, 11, 12]]),
        voice("clarinet", [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]]),
      ],
      true,
    );
    expect(flagged.get("flute")).toEqual([1, 2, 3]);
    expect(flagged.has("clarinet")).toBe(false);
  });

  it("takes one number gone from the middle of a page as a heading OCR missed", () => {
    const missedHeading = book.map((songs) => songs.filter((n) => n !== 7));
    expect(missingSongs([voice("flute", missedHeading), voice("clarinet", book), voice("trumpet", book)], true).size).toBe(0);
  });

  it("flags one song that starts a page in the other voices: a lost page that held one song", () => {
    const lostPage = book.filter((songs) => songs[0] !== 5);
    expect(missingSongs([voice("flute", lostPage), voice("clarinet", book), voice("trumpet", book)], true).get("flute")).toEqual([5]);
  });

  it("does not judge a voice with a page where no number was read", () => {
    const flute = [[17, 18], []];
    expect(missingSongs([voice("flute", flute), voice("clarinet", book), voice("trumpet", book)], true).size).toBe(0);
  });

  it("lets no number that only one voice reads make the others short", () => {
    const misread = [...book, [40, 41]];
    const voices = [voice("flute", misread), voice("clarinet", book), voice("trumpet", book), voice("horn", book)];
    expect(missingSongs(voices, true).size).toBe(0);
  });

  it("says nothing in a set that is no song book, or for a voice that reads no numbers", () => {
    expect(missingSongs([voice("flute", [[17, 18]]), voice("clarinet", book)], false).size).toBe(0);
    expect(missingSongs([voice("tuba", [[], []]), voice("clarinet", book), voice("trumpet", book)], true).size).toBe(0);
  });
});

describe("songRangeText", () => {
  it("writes runs as a range and single songs as they are", () => {
    expect(songRangeText([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])).toBe("1 til 16");
    expect(songRangeText([5])).toBe("5");
    expect(songRangeText([9, 1, 2, 3])).toBe("1 til 3, 9");
  });
});
