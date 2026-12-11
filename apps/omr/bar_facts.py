"""MusicXML (homr's output for one page) to bar facts.

Bar facts are what the web app compares pages by (`@notegruva/core`,
`music/bar-facts.ts` is the other end of this shape): for each bar its rhythm
as one token, where notes start, the pitch class sounding longest on each
beat, the dynamic marks, whether a multi-bar rest covers it, whether it
starts a system, and the key.

It is a reduced copy of the notes on a licensed page. Nothing here prints or
logs, and callers must not either.

The reading rules are the ones the levels were picked with (the study of
2026-12-10, `apps/web/scripts/spike-omr-grouping/mxl.py` and `page_features`
in `fingerprints.py`). Change them and the levels in `music/pass.ts` no
longer hold.
"""
import math
import xml.etree.ElementTree as ET
from fractions import Fraction

VERSION = 1
# Attack positions are kept to 1/12 of a quarter note, 8 quarter notes a bar at most.
GRID = 12
POSITIONS = 96
STEP = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def _pitch(note):
    p = note.find("pitch")
    if p is None:
        return None
    step = p.findtext("step")
    octave = int(p.findtext("octave"))
    alter = int(float(p.findtext("alter") or 0))
    return 12 * (octave + 1) + STEP[step] + alter


def _measures(root):
    """The measures of the first part, with what is in force at each."""
    part = root.find("part")
    if part is None:
        return []
    divisions = 1
    key = None
    bars = []
    rest_left = 0
    for m in part.findall("measure"):
        bar = {"new_system": not bars, "key": key, "in_multirest": rest_left > 0, "events": [], "dynamics": []}
        if rest_left > 0:
            rest_left -= 1
        pos = Fraction(0)
        last = None
        seen_note = False
        for el in m:
            tag = el.tag
            if tag == "print":
                if el.get("new-system") == "yes" or el.get("new-page") == "yes":
                    bar["new_system"] = True
            elif tag == "attributes":
                d = el.findtext("divisions")
                if d:
                    divisions = int(d)
                k = el.findtext("key/fifths")
                if k is not None:
                    key = int(k)
                    if not seen_note:
                        bar["key"] = key
                mr = el.findtext("measure-style/multiple-rest")
                if mr:
                    bar["in_multirest"] = True
                    rest_left = int(mr) - 1
            elif tag == "direction":
                for dyn in el.findall("direction-type/dynamics"):
                    for child in dyn:
                        name = child.tag if child.tag != "other-dynamics" else (child.text or "").strip()
                        if name:
                            bar["dynamics"].append(name)
            elif tag == "note":
                if el.find("grace") is not None:
                    continue
                seen_note = True
                dur = Fraction(int(el.findtext("duration") or 0), divisions)
                voice = el.findtext("voice") or "1"
                if el.find("chord") is not None and last is not None:
                    p = _pitch(el)
                    if p is not None:
                        last["pitches"].append(p)
                    continue
                rest = el.find("rest")
                is_rest = rest is not None
                ev = {
                    "onset": pos,
                    "dur": dur,
                    "rest": is_rest,
                    "pitches": [] if is_rest else [_pitch(el)],
                    "voice": voice,
                    "whole_rest": is_rest and (rest.get("measure") == "yes" or el.findtext("type") == "whole"),
                }
                bar["events"].append(ev)
                last = ev
                pos += dur
            elif tag == "backup":
                pos -= Fraction(int(el.findtext("duration") or 0), divisions)
            elif tag == "forward":
                pos += Fraction(int(el.findtext("duration") or 0), divisions)
        bar["events"].sort(key=lambda e: (e["onset"], e["voice"]))
        ev = bar["events"]
        bar["bar_rest"] = len(ev) == 0 or (len(ev) == 1 and ev[0]["rest"]) or all(e["rest"] and e["whole_rest"] for e in ev)
        bars.append(bar)
    return bars


def _bars(root):
    """A measure with no note and no rest is not a bar: homr writes one before a repeat sign
    that follows a barline or opens a system. Its system break moves to the next bar."""
    out = []
    carry = False
    pending = False
    for b in _measures(root):
        if not b["events"] and not b["in_multirest"]:
            carry = carry or b["new_system"]
            pending = True
            continue
        if pending:
            b["new_system"] = b["new_system"] or carry
            carry = pending = False
        out.append(b)
    if out:
        out[0]["new_system"] = True
    return out


def _token(bar):
    if bar["bar_rest"]:
        return "R"
    return " ".join(("r" if e["rest"] else "n") + str(e["dur"]) for e in bar["events"])


def _facts(bar):
    key = bar["key"] or 0
    shift = (7 * key) % 12
    rest = bar["bar_rest"]
    length = None if rest or not bar["events"] else max(e["onset"] + e["dur"] for e in bar["events"])
    slots = int(math.ceil(length)) if length else 0
    best = [(-1, Fraction(0))] * slots
    onsets = set()
    if not rest:
        for e in bar["events"]:
            pitches = [p for p in e["pitches"] if p is not None]
            if e["rest"] or not pitches:
                continue
            pitch = max(pitches)
            pos = int(round(e["onset"] * GRID))
            if 0 <= pos < POSITIONS:
                onsets.add(pos)
            pc = (pitch - shift) % 12
            start, end = e["onset"], e["onset"] + e["dur"]
            s = int(start)
            while s < slots and s < end:
                part = min(end, s + 1) - max(start, s)
                if part > best[s][1]:
                    best[s] = (pc, part)
                s += 1
    return {
        "rhythm": _token(bar),
        "rest": bool(rest),
        "onsets": sorted(onsets),
        "beats": [pc for pc, _ in best],
        "dynamics": sorted(set(bar["dynamics"])),
        "inMultiRest": bool(bar["in_multirest"]),
        "newSystem": bool(bar["new_system"]),
        "key": key,
    }


def bar_facts(path):
    """The bar facts of one page, from the MusicXML file homr wrote for it."""
    root = ET.parse(path).getroot()
    return {"version": VERSION, "bars": [_facts(b) for b in _bars(root)]}
