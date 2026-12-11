"""Pair scores that say "these two pages are the same piece", from OMR output only.

Usage:
  python3 -I scripts/spike-omr-grouping/fingerprints.py <folder of .musicxml, one file per page> --out pairs.csv
         [--labels labels.csv] [--jobs 4] [--clues rhythm,dyn,onset,harm] [--concert-harmony]

Reads every <page>.musicxml in the folder (homr output: one part, system breaks marked),
computes one row of scores per pair of pages and writes them to --out as CSV. It prints
counts and score aggregates only. It never prints or writes pitches, rhythms or anything
else read from the notes: the CSV holds page names and similarity numbers.

--labels is optional: a CSV with a header and the column page, plus any of
  transposition   C, Bb, Eb or F (what the part is written for). Fills in the scores that
                  need concert pitch: key_concert, key_meter_concert, pc_hist_concert.
  first_bar       the number of the page's first bar (counted the same way on all pages).
                  Fills in llr_at: the aligned score at the one offset the bar numbers give.
Every other score needs no instrument label. Pitches are put on a common footing by the
key signature the page itself prints (key-normalised, below), and intervals do not depend
on transposition at all.

Scores (higher = more alike).

Aligned scores lay the bars of one page next to the bars of the other, at every possible
bar offset, and keep the best:
  llr_sw        the main one. A log-likelihood ratio (in nats) that the two pages show the
                same bars of the same piece, summed over the best run of bars. Per pair of
                bars it adds up four clues: identical rhythm (rare rhythms count more),
                shared dynamic marks, attack positions, and consonance beat by beat. Bars
                may be skipped at a cost (cheap inside a multi-bar rest, whose number OMR
                often gets wrong). Above about 15 it is strong evidence, below 5 it is none.
  llr_diag      the same with no skipped bars (one fixed offset)
  llr_at        the same at the offset given by first_bar (best of that offset and its two neighbours)
  z_rhythm      identical bar rhythms at the best offset, as a z-score
  rhythm_votes  the same as a plain weighted count
  rhythm_run    longest run of bars in a row with identical rhythm (bars)
  z_dyn         the same dynamic marks (p, f, sf ...) in the same bars, as a z-score
  z_onset       how alike the attack positions of the bars are (Jaccard), as a z-score
  z_harm        are the two lines consonant beat by beat (key-normalised pitch classes), as a z-score
  z_density     do the bars get busy and calm together (notes per bar), as a z-score
  z_joint       rhythm, onset, harmony and dynamics z-scores at one shared offset
  struct        double bars, repeats, key and time changes at the same distances (count minus 1)
Scores with no alignment:
  iv_run        longest run of identical melodic intervals found on both pages (notes)
  ivdur_run     the same with note lengths
  motif_bag     shared 4-note interval-and-length motifs, rare motifs count more (cosine)
  rhythm_bag    shared bar rhythms anywhere on the page, rare ones count more (cosine)
  dur_hist      how alike the mix of note lengths is (cosine)
  onset_hist    how alike the attack positions in the bar are, page-wide (cosine)
  pc_hist       correlation of key-normalised pitch class use
  meter         overlap of bar lengths (in quarter notes)
  page_sim      the page-wide scores added up: rhythm_bag + onset_hist + dur_hist + 4 x motif_bag
  combined      llr_sw + 10 x page_sim: one number for pages that share bars and pages that do not
  key_written   overlap of written key signatures (differs between transpositions)
  key_concert, key_meter_concert, pc_hist_concert   need transposition labels
  page_sim_concert   page_sim + key_concert (needs transposition labels)

Key-normalised: every pitch is shifted so that the key signature in force becomes "no
sharps or flats". A B-flat part and a C part of the same piece then use the same pitch
classes, whatever the instrument.
"""
import argparse
import csv
import glob
import math
import os
import sys
from collections import Counter
from fractions import Fraction

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mxl  # noqa: E402

SEMIS = {"C": 0, "Bb": 2, "Eb": 9, "F": 7}
FIFTHS = {"C": 0, "Bb": 2, "Eb": 3, "F": 1}
# how well two pitch classes sound together, by the interval between them
CONSONANCE = [1.0, -0.6, -0.2, 0.5, 0.5, 0.6, -0.4, 0.6, 0.5, 0.5, -0.2, -0.6]
RUN_LADDER = [3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 32, 48, 64]
MIN_OVERLAP = 6  # bars two pages must share at an offset for that offset to count
GRID = 12  # onset positions are kept to 1/12 of a quarter note

# What truly aligned bars of two different lines look like. Measured on a public-domain
# benchmark of string quartet parts (ground truth: 0.39, 0.81, 0.61, 0.53) and set lower here, because
# OMR errors blur every clue.
Q_RHYTHM = 0.30  # chance that the other line has exactly the same rhythm in the same bar
Q_DYN = 0.60     # chance that a dynamic mark of one line is also in the other line's bar
D_ONSET = 0.50   # how many standard deviations more alike the attack positions are
D_HARM = 0.45    # the same for consonance
GAP = 3.0        # cost of skipping a bar in the alignment
GAP_REST = 0.3   # the same inside a multi-bar rest


def page_features(path, transposition=None, concert_harmony=False):
    bars = mxl.read_bars(path)
    f = {"n": len(bars)}
    rt, rest, onset_mask, n_on, slots, lengths, keys = [], [], [], [], [], [], []
    notes = []  # (pitch, duration) in reading order
    dur_hist, onset_hist, pc_hist, pc_hist_c = Counter(), Counter(), [0.0] * 12, [0.0] * 12
    semis = SEMIS.get(transposition) if transposition else None
    for b in bars:
        key = b["key"] or 0
        keys.append(key)
        shift = (7 * key) % 12
        rt.append(mxl.rhythm_token(b))
        rest.append(b["bar_rest"])
        length = mxl.bar_length(b)
        lengths.append(length)
        mask = 0
        count = 0
        n_slots = int(math.ceil(length)) if length else 0
        best = [(-1, Fraction(0))] * n_slots
        if not b["bar_rest"]:
            for e in b["events"]:
                dur_hist[("r" if e["rest"] else "n", e["dur"])] += 1
                if e["rest"] or not e["pitches"]:
                    continue
                pitch = max(e["pitches"])
                count += 1
                pos = int(round(e["onset"] * GRID))
                if 0 <= pos < 96:
                    mask |= 1 << pos
                onset_hist[(length, e["onset"])] += 1
                pc = (pitch - shift) % 12
                pc_hist[pc] += float(e["dur"])
                if semis is not None:
                    pc_hist_c[(pitch - semis) % 12] += float(e["dur"])
                    if concert_harmony:  # the label, not the printed key signature, puts the pitch on a common footing
                        pc = (pitch - semis) % 12
                notes.append((pitch, e["dur"]))
                start, end = e["onset"], e["onset"] + e["dur"]
                s = int(start)
                while s < n_slots and s < end:
                    part = min(end, s + 1) - max(start, s)
                    if part > best[s][1]:
                        best[s] = (pc, part)
                    s += 1
        onset_mask.append(mask)
        n_on.append(count)
        slots.append(tuple(p for p, _ in best))
    f.update(rt=rt, rest=rest, onset_mask=onset_mask, n_on=n_on, slots=slots, keys=keys)
    f["dyn"] = [frozenset(b["dynamics"]) for b in bars]
    f["in_mr"] = [b["in_multirest"] for b in bars]
    playing = sum(1 for r in rest if not r) or 1
    f["rt_freq"] = {t: c / playing for t, c in Counter(t for t, r in zip(rt, rest) if not r).items()}
    f["dyn_freq"] = {k: c / playing for k, c in Counter(k for d, r in zip(f["dyn"], rest) if not r for k in d).items()}
    f["playing"] = playing
    # page-wide facts
    f["key_hist"] = _normalise(Counter(keys))
    f["len_hist"] = _normalise(Counter(x for x in lengths if x))
    if transposition in FIFTHS:
        f["key_hist_c"] = _normalise(Counter(k - FIFTHS[transposition] for k in keys))
    f["dur_hist"], f["onset_hist"] = dur_hist, onset_hist
    f["pc_hist"], f["pc_hist_c"] = pc_hist, (pc_hist_c if semis is not None else None)
    # structure marks, by the barline they sit on (barline k is the left edge of bar k)
    marks = []
    for i, b in enumerate(bars):
        for kind in b["left"]:
            marks.append((i, kind))
        for kind in b["right"]:
            marks.append((i + 1, kind))
        if i > 0 and b["key"] != bars[i - 1]["key"]:
            marks.append((i, "key"))
        if i > 0 and b["time_stated"] and b["time"] != bars[i - 1]["time"]:
            marks.append((i, "time"))
    f["marks"] = marks
    # melodic steps
    iv = [notes[i + 1][0] - notes[i][0] for i in range(len(notes) - 1)]
    ivd = [(notes[i + 1][0] - notes[i][0], notes[i + 1][1] / notes[i][1] if notes[i][1] else 0) for i in range(len(notes) - 1)]
    f["iv_sets"] = {n: {tuple(iv[i:i + n]) for i in range(len(iv) - n + 1)} for n in RUN_LADDER}
    f["ivd_sets"] = {n: {tuple(ivd[i:i + n]) for i in range(len(ivd) - n + 1)} for n in RUN_LADDER}
    f["motifs"] = {tuple(ivd[i:i + 3]) for i in range(len(ivd) - 2) if any(x[0] for x in ivd[i:i + 3])}
    f["rhythms"] = {t for t, r in zip(rt, rest) if not r}
    # standardised notes per bar
    x = [math.log1p(c) for c in n_on]
    mean = sum(x) / len(x) if x else 0.0
    sd = math.sqrt(sum((v - mean) ** 2 for v in x) / len(x)) if x else 0.0
    f["density"] = [(v - mean) / sd if sd > 0 else 0.0 for v in x]
    return f


def _normalise(counter):
    total = sum(counter.values())
    return {k: v / total for k, v in counter.items()} if total else {}


def _overlap(a, b):
    return sum(min(v, b.get(k, 0.0)) for k, v in a.items())


def _cosine(a, b):
    if not a or not b:
        return 0.0
    dot = sum(v * b[k] for k, v in a.items() if k in b)
    na = math.sqrt(sum(v * v for v in a.values()))
    nb = math.sqrt(sum(v * v for v in b.values()))
    return dot / (na * nb) if na and nb else 0.0


def _set_cosine(a, b, idf):
    if not a or not b:
        return 0.0
    dot = sum(idf.get(k, 0.0) ** 2 for k in a if k in b)
    na = math.sqrt(sum(idf.get(k, 0.0) ** 2 for k in a))
    nb = math.sqrt(sum(idf.get(k, 0.0) ** 2 for k in b))
    return dot / (na * nb) if na and nb else 0.0


def _pearson(a, b):
    n = len(a)
    ma, mb = sum(a) / n, sum(b) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    va = sum((x - ma) ** 2 for x in a)
    vb = sum((y - mb) ** 2 for y in b)
    return cov / math.sqrt(va * vb) if va > 0 and vb > 0 else 0.0


def _longest_run(a, b):
    best = 0
    for n in RUN_LADDER:
        if a[n] and b[n] and not a[n].isdisjoint(b[n]):
            best = n
        else:
            break
    return best


def _diag_z(sums, counts, mean, sd, floor=0.0):
    """z-score per offset, from per-diagonal sums and cell counts. Offsets where too few bars overlap are left out.

    `floor` is added to the variance: with it, one lucky match in an almost empty matrix stays a small number.
    """
    out = {}
    for d, n in counts.items():
        var = n * sd * sd + floor
        if n >= MIN_OVERLAP and var > 0:
            out[d] = (sums.get(d, 0.0) - n * mean) / math.sqrt(var)
    return out


def _sparse(cell, na, nb, diag_cells):
    """Per-offset sums and z-scores for a match matrix that is mostly zero (dict of cell -> value)."""
    sums = {}
    total = total_sq = 0.0
    for (i, j), v in cell.items():
        sums[i - j] = sums.get(i - j, 0.0) + v
        total += v
        total_sq += v * v
    cells = na * nb
    mean = total / cells if cells else 0.0
    sd = math.sqrt(max(total_sq / cells - mean * mean, 0.0)) if cells else 0.0
    return sums, _diag_z(sums, diag_cells, mean, sd, floor=1.0)


def pair_scores(a, b, pile, known_offset=None):
    na, nb = a["n"], b["n"]
    s = {}
    diag_cells = {d: min(na, nb + d) - max(0, d) for d in range(-(nb - 1), na)}
    idf_rhythm, idf_motif, max_idf = pile["idf_r"], pile["idf_m"], pile["max_idf"]
    clues = pile.get("clues", ("rhythm", "dyn", "onset", "harm"))
    use_r, use_d, use_o, use_h = ("rhythm" in clues), ("dyn" in clues), ("onset" in clues), ("harm" in clues)
    a_rest, b_rest = a["rest"], b["rest"]

    # --- the log-likelihood matrix V[i][j]: evidence that bar i of a and bar j of b are the same bar
    V = [[0.0] * nb for _ in range(na)]

    # rhythm: identical bars
    index = {}
    for j, t in enumerate(b["rt"]):
        if not b_rest[j]:
            index.setdefault(t, []).append(j)
    r_cell = {}
    miss_r = math.log(1 - Q_RHYTHM)
    for i, t in enumerate(a["rt"]):
        if a_rest[i] or t not in index:
            continue
        w = idf_rhythm.get(t, max_idf) / max_idf if max_idf else 1.0
        freq = max(a["rt_freq"].get(t, 0.0), b["rt_freq"].get(t, 0.0), pile["rt_freq"].get(t, 0.0))
        # with chance Q the two lines move together, else the other bar is any bar of its page
        gain = (math.log(Q_RHYTHM / freq + 1 - Q_RHYTHM) - miss_r) if use_r else 0.0  # miss_r is added to every playing cell below
        row = V[i]
        for j in index[t]:
            if w > 0:
                r_cell[(i, j)] = w
            row[j] += gain
    r_sum, z_r = _sparse(r_cell, na, nb, diag_cells)
    s["z_rhythm"] = max(z_r.values()) if z_r else 0.0
    s["rhythm_votes"] = max((v for d, v in r_sum.items() if diag_cells[d] >= MIN_OVERLAP), default=0.0)
    runs, longest = {}, 0
    for i, j in sorted(r_cell):
        n = runs.get((i - 1, j - 1), 0) + 1
        runs[(i, j)] = n
        if n > longest:
            longest = n
    s["rhythm_run"] = longest

    # dynamics: the same marks in the same bars
    index = {}
    for j, marks in enumerate(b["dyn"]):
        if not b_rest[j]:
            for k in marks:
                index.setdefault(k, []).append(j)
    d_cell = {}
    miss_d = math.log(1 - Q_DYN)
    a_dyn, b_dyn = a["dyn"], b["dyn"]
    for i, marks in enumerate(a_dyn):
        if a_rest[i]:
            continue
        for k in marks:
            if k not in index:
                continue
            freq = max(a["dyn_freq"].get(k, 0.0), b["dyn_freq"].get(k, 0.0), pile["dyn_freq"].get(k, 0.0))
            gain = (math.log(Q_DYN / freq + 1 - Q_DYN) - miss_d) if use_d else 0.0  # a shared mark is not a missing mark
            row = V[i]
            for j in index[k]:
                d_cell[(i, j)] = d_cell.get((i, j), 0.0) + 1.0
                row[j] += gain
    _, z_dyn = _sparse(d_cell, na, nb, diag_cells)
    s["z_dyn"] = max(z_dyn.values()) if z_dyn else 0.0

    # onset, harmony, density: full bar-by-bar matrices
    o_sum, o_cnt, o_tot, o_sq, o_n = {}, {}, 0.0, 0.0, 0
    h_sum, h_cnt, h_tot, h_sq, h_n = {}, {}, 0.0, 0.0, 0
    d_sum = {}
    am, asl, ad = a["onset_mask"], a["slots"], a["density"]
    bm, bsl, bd = b["onset_mask"], b["slots"], b["density"]
    cons = CONSONANCE
    O = [[None] * nb for _ in range(na)]
    H = [[None] * nb for _ in range(na)]
    for i in range(na):
        mi, si, di = am[i], asl[i], ad[i]
        Oi, Hi = O[i], H[i]
        for j in range(nb):
            d = i - j
            d_sum[d] = d_sum.get(d, 0.0) + di * bd[j]
            mj = bm[j]
            if mi and mj:
                v = (mi & mj).bit_count() / (mi | mj).bit_count()
                Oi[j] = v
                o_sum[d] = o_sum.get(d, 0.0) + v
                o_cnt[d] = o_cnt.get(d, 0) + 1
                o_tot += v
                o_sq += v * v
                o_n += 1
                acc = 0.0
                k = 0
                for p, q in zip(si, bsl[j]):
                    if p >= 0 and q >= 0:
                        acc += cons[(p - q) % 12]
                        k += 1
                if k:
                    v = acc / k
                    Hi[j] = v
                    h_sum[d] = h_sum.get(d, 0.0) + v
                    h_cnt[d] = h_cnt.get(d, 0) + 1
                    h_tot += v
                    h_sq += v * v
                    h_n += 1
    o_mean = o_tot / o_n if o_n else 0.0
    o_sd = math.sqrt(max(o_sq / o_n - o_mean ** 2, 0.0)) if o_n else 0.0
    h_mean = h_tot / h_n if h_n else 0.0
    h_sd = math.sqrt(max(h_sq / h_n - h_mean ** 2, 0.0)) if h_n else 0.0
    z_o = _diag_z(o_sum, o_cnt, o_mean, o_sd)
    z_h = _diag_z(h_sum, h_cnt, h_mean, h_sd)
    z_d = {d: v / math.sqrt(diag_cells[d]) for d, v in d_sum.items() if diag_cells[d] >= MIN_OVERLAP}
    s["z_onset"] = max(z_o.values()) if z_o else 0.0
    s["z_harm"] = max(z_h.values()) if z_h else 0.0
    s["z_density"] = max(z_d.values()) if z_d else 0.0
    offsets = [d for d, n in diag_cells.items() if n >= MIN_OVERLAP]
    joint = [(z_r.get(d, 0.0) + z_o.get(d, 0.0) + z_h.get(d, 0.0) + z_dyn.get(d, 0.0)) / 2.0 for d in offsets]
    s["z_joint"] = max(joint) if joint else 0.0

    # finish V: onset and harmony terms, the price of a different rhythm and of unshared dynamic marks
    half_o, half_h = D_ONSET * D_ONSET / 2, D_HARM * D_HARM / 2
    for i in range(na):
        if a_rest[i]:
            continue
        row, Oi, Hi = V[i], O[i], H[i]
        marks_i = len(a_dyn[i])
        for j in range(nb):
            if b_rest[j]:
                row[j] = 0.0
                continue
            v = row[j]
            if use_r:
                v += miss_r
            if use_d:
                marks = marks_i + len(b_dyn[j])
                if marks:
                    v += 0.5 * marks * miss_d
            if use_o and Oi[j] is not None and o_sd > 0:
                v += D_ONSET * (Oi[j] - o_mean) / o_sd - half_o
            if use_h and Hi[j] is not None and h_sd > 0:
                v += D_HARM * (Hi[j] - h_mean) / h_sd - half_h
            row[j] = v
    for i in range(na):
        if a_rest[i]:
            row = V[i]
            for j in range(nb):
                row[j] = 0.0
    # best run of bars along one offset (no skipped bars)
    best_diag = {}
    for d in diag_cells:
        run = best = 0.0
        i, j = (d, 0) if d >= 0 else (0, -d)
        while i < na and j < nb:
            run = max(0.0, run + V[i][j])
            if run > best:
                best = run
            i += 1
            j += 1
        best_diag[d] = best
    s["llr_diag"] = max(best_diag.values()) if best_diag else 0.0
    if known_offset is None:
        s["llr_at"] = ""
    else:
        s["llr_at"] = max(best_diag.get(known_offset + k, 0.0) for k in (-1, 0, 1))
    # best run of bars with skips allowed (local alignment)
    ga = [GAP_REST if x else GAP for x in a["in_mr"]]
    gb = [GAP_REST if x else GAP for x in b["in_mr"]]
    prev = [0.0] * (nb + 1)
    best = 0.0
    for i in range(na):
        cur = [0.0] * (nb + 1)
        row, gi = V[i], ga[i]
        for j in range(nb):
            h = prev[j] + row[j]
            up = prev[j + 1] - gi
            left = cur[j] - gb[j]
            if up > h:
                h = up
            if left > h:
                h = left
            if h > 0.0:
                cur[j + 1] = h
                if h > best:
                    best = h
        prev = cur
    s["llr_sw"] = best

    # --- structure marks at the same distances
    votes = Counter()
    for pa, ka in a["marks"]:
        for pb, kb in b["marks"]:
            if ka == kb:
                votes[pa - pb] += 1
    s["struct"] = max(max(votes.values()) - 1, 0) if votes else 0
    # --- melody
    s["iv_run"] = _longest_run(a["iv_sets"], b["iv_sets"])
    s["ivdur_run"] = _longest_run(a["ivd_sets"], b["ivd_sets"])
    s["motif_bag"] = _set_cosine(a["motifs"], b["motifs"], idf_motif)
    # --- page-wide, no alignment
    s["rhythm_bag"] = _set_cosine(a["rhythms"], b["rhythms"], idf_rhythm)
    s["dur_hist"] = _cosine(a["dur_hist"], b["dur_hist"])
    s["onset_hist"] = _cosine(a["onset_hist"], b["onset_hist"])
    s["pc_hist"] = _pearson(a["pc_hist"], b["pc_hist"])
    s["meter"] = _overlap(a["len_hist"], b["len_hist"])
    s["key_written"] = _overlap(a["key_hist"], b["key_hist"])
    s["page_sim"] = s["rhythm_bag"] + s["onset_hist"] + s["dur_hist"] + 4 * s["motif_bag"]
    s["combined"] = s["llr_sw"] + 10 * s["page_sim"]
    if "key_hist_c" in a and "key_hist_c" in b:
        s["key_concert"] = _overlap(a["key_hist_c"], b["key_hist_c"])
        s["key_meter_concert"] = s["key_concert"] * s["meter"]
        s["pc_hist_concert"] = _pearson(a["pc_hist_c"], b["pc_hist_c"])
        s["page_sim_concert"] = s["page_sim"] + s["key_concert"]
    else:
        s["key_concert"] = s["key_meter_concert"] = s["pc_hist_concert"] = s["page_sim_concert"] = ""
    return s


COLUMNS = ["llr_sw", "llr_diag", "llr_at", "z_joint", "z_rhythm", "rhythm_votes", "rhythm_run", "z_dyn", "z_onset", "z_harm", "z_density",
           "struct", "iv_run", "ivdur_run", "motif_bag", "rhythm_bag", "dur_hist", "onset_hist", "pc_hist", "meter",
           "page_sim", "combined", "key_written", "key_concert", "key_meter_concert", "pc_hist_concert", "page_sim_concert"]

_STATE = {}


def build_pile(feats):
    """What is common in this folder: used to weigh rhythms, motifs and dynamic marks by how rare they are."""
    n = len(feats)
    df_r, df_m, rt_count, dyn_count = Counter(), Counter(), Counter(), Counter()
    playing = 0
    for f in feats:
        df_r.update(f["rhythms"])
        df_m.update(f["motifs"])
        playing += f["playing"]
        for t, r in zip(f["rt"], f["rest"]):
            if not r:
                rt_count[t] += 1
        for d, r in zip(f["dyn"], f["rest"]):
            if not r:
                dyn_count.update(d)
    playing = playing or 1
    return {
        "idf_r": {k: math.log(n / v) for k, v in df_r.items()},
        "idf_m": {k: math.log(n / v) for k, v in df_m.items()},
        "max_idf": math.log(n) if n > 1 else 1.0,
        "rt_freq": {k: v / playing for k, v in rt_count.items()},
        "dyn_freq": {k: v / playing for k, v in dyn_count.items()},
    }


def _work(chunk):
    feats, pile, first = _STATE["feats"], _STATE["pile"], _STATE["first"]
    out = []
    for i, j in chunk:
        known = first[j] - first[i] if first[i] is not None and first[j] is not None else None
        try:
            sc = pair_scores(feats[i], feats[j], pile, known)
            out.append((i, j, [sc[c] for c in COLUMNS]))
        except Exception as exc:  # never print the message: it could quote what was read from a page
            out.append((i, j, [""] * len(COLUMNS)))
            _STATE.setdefault("errors", set()).add(type(exc).__name__)
    return out


def _quiet_excepthook(kind, value, tb):
    """Errors name their kind and place only. A message could quote notes read from a page."""
    while tb is not None and tb.tb_next is not None:
        tb = tb.tb_next
    where = f"{os.path.basename(tb.tb_frame.f_code.co_filename)}:{tb.tb_lineno}" if tb is not None else "?"
    print(f"error: {kind.__name__} at {where}", file=sys.stderr)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder")
    ap.add_argument("--out", required=True)
    ap.add_argument("--labels")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--clues", default="rhythm,dyn,onset,harm", help="which clues llr_sw, llr_diag and llr_at add up (default: all four)")
    ap.add_argument("--concert-harmony", action="store_true", help="use the transposition label, not the printed key signature, for the harmony clue")
    args = ap.parse_args()

    labels, first_bar = {}, {}
    if args.labels:
        with open(args.labels, newline="") as fh:
            for row in csv.DictReader(fh):
                labels[row["page"]] = (row.get("transposition") or "").strip() or None
                if (row.get("first_bar") or "").strip():
                    first_bar[row["page"]] = int(row["first_bar"])
    paths = sorted(glob.glob(os.path.join(args.folder, "*.musicxml")))
    names, feats, empty = [], [], 0
    for p in paths:
        name = os.path.basename(p)[: -len(".musicxml")]
        try:
            f = page_features(p, labels.get(name), args.concert_harmony)
        except Exception:  # an unreadable file says nothing about the notes
            f = {"n": 0}
        if f["n"] == 0:
            empty += 1
            continue
        names.append(name)
        feats.append(f)
    n = len(names)
    pile = build_pile(feats)
    pile["clues"] = tuple(x.strip() for x in args.clues.split(",") if x.strip())
    _STATE.update(feats=feats, pile=pile, first=[first_bar.get(x) for x in names])
    pairs = [(i, j) for i in range(n) for j in range(i + 1, n)]
    chunks = [pairs[k:k + 100] for k in range(0, len(pairs), 100)]
    rows = []
    if args.jobs > 1 and len(chunks) > 1:
        import multiprocessing
        with multiprocessing.get_context("fork").Pool(args.jobs) as pool:
            for part in pool.imap(_work, chunks):
                rows.extend(part)
    else:
        for c in chunks:
            rows.extend(_work(c))
    with open(args.out, "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["page_a", "page_b"] + COLUMNS)
        for i, j, vals in rows:
            w.writerow([names[i], names[j]] + [f"{v:.4f}" if isinstance(v, float) else v for v in vals])
    failed = sum(1 for r in rows if all(v == "" for v in r[2]))
    print(f"{n} pages read ({empty} empty or unreadable), {len(rows)} pairs written to {args.out}" + (f", {failed} pairs failed" if failed else ""))
    print(f"{'score':20} {'min':>8} {'median':>8} {'p90':>8} {'p99':>8} {'max':>8}")
    for c, col in enumerate(COLUMNS):
        vals = sorted(float(r[2][c]) for r in rows if r[2][c] != "")
        if not vals:
            print(f"{col:20} (needs --labels)")
            continue
        q = lambda p: vals[min(len(vals) - 1, int(p * len(vals)))]  # noqa: E731
        print(f"{col:20} {vals[0]:8.3f} {q(0.5):8.3f} {q(0.9):8.3f} {q(0.99):8.3f} {vals[-1]:8.3f}")


if __name__ == "__main__":
    sys.excepthook = _quiet_excepthook
    main()
