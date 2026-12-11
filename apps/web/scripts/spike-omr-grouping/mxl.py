"""Shared MusicXML reader for the benchmark (ground truth files and homr output).

read_bars(path) -> list of bars, one per <measure> of the first part:
  number      the measure's number attribute
  new_system  True when the bar starts a system (the first bar always does)
  key, time, clef   what is in force at the start of the bar (None when never stated)
  key_stated, time_stated, clef_stated   True when the bar itself writes that fact
  left, right  sets of barline kinds: "double", "final", "repeat-start", "repeat-end"
  dynamics    the dynamic marks written in the bar, in order ("p", "f", "sf", ...)
  multirest   N when the bar opens a multi-bar rest of N bars, else 0
  in_multirest  True for every bar a multi-bar rest covers
  events      notes and rests in time order: dict(onset, dur, rest, pitches, voice)
              onset and dur are Fractions of a quarter note, pitches are MIDI numbers
              (as written on the page), grace notes are left out
  bar_rest    True when the bar holds nothing but one rest

Nothing here prints. Callers decide what may be shown.
"""
from fractions import Fraction
import xml.etree.ElementTree as ET

STEP = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def _pitch(note):
    p = note.find("pitch")
    if p is None:
        return None
    step = p.findtext("step")
    octave = int(p.findtext("octave"))
    alter = int(float(p.findtext("alter") or 0))
    return 12 * (octave + 1) + STEP[step] + alter


def read_bars(path, drop_empty=True):
    """Bars of the first part. With drop_empty, a measure that holds no note and no rest is not a bar:
    homr writes one before a repeat sign that follows a barline or opens a system. Its system break,
    key, clef, time and barline marks move to the next bar."""
    bars = _read_bars(path)
    if not drop_empty:
        return bars
    out = []
    carry = None
    for b in bars:
        if not b["events"] and not b["in_multirest"]:
            if carry is None:
                carry = b
            else:
                carry["new_system"] = carry["new_system"] or b["new_system"]
                carry["left"] |= b["left"] | b["right"]
                for k in ("key_stated", "time_stated", "clef_stated"):
                    carry[k] = carry[k] or b[k]
            continue
        if carry is not None:
            b["new_system"] = b["new_system"] or carry["new_system"]
            b["left"] |= carry["left"] | carry["right"]
            for k in ("key_stated", "time_stated", "clef_stated"):
                b[k] = b[k] or carry[k]
            carry = None
        out.append(b)
    if out:
        out[0]["new_system"] = True
    return out


def _read_bars(path):
    root = ET.parse(path).getroot()
    part = root.find("part")
    if part is None:
        return []
    divisions = 1
    key = time = clef = None
    bars = []
    rest_left = 0
    for m in part.findall("measure"):
        bar = {
            "number": m.get("number"),
            "new_system": not bars,
            "key": key, "time": time, "clef": clef,
            "key_stated": False, "time_stated": False, "clef_stated": False,
            "left": set(), "right": set(),
            "multirest": 0, "in_multirest": rest_left > 0,
            "events": [], "dynamics": [],
        }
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
                    bar["key_stated"] = True
                t = el.find("time")
                if t is not None and t.findtext("beats"):
                    time = f"{t.findtext('beats')}/{t.findtext('beat-type')}"
                    if not seen_note:
                        bar["time"] = time
                    bar["time_stated"] = True
                c = el.find("clef")
                if c is not None:
                    clef = f"{c.findtext('sign')}{c.findtext('line') or ''}"
                    if not seen_note:
                        bar["clef"] = clef
                    bar["clef_stated"] = True
                mr = el.findtext("measure-style/multiple-rest")
                if mr:
                    bar["multirest"] = int(mr)
                    bar["in_multirest"] = True
                    rest_left = int(mr) - 1
            elif tag == "direction":
                for dyn in el.findall("direction-type/dynamics"):
                    for child in dyn:
                        name = child.tag if child.tag != "other-dynamics" else (child.text or "").strip()
                        if name:
                            bar["dynamics"].append(name)
            elif tag == "barline":
                loc = el.get("location", "right")
                style = el.findtext("bar-style")
                rep = el.find("repeat")
                if rep is not None:
                    if rep.get("direction") == "forward":
                        bar["left"].add("repeat-start")
                    else:
                        bar["right"].add("repeat-end")
                elif style == "light-light":
                    (bar["left"] if loc == "left" else bar["right"]).add("double")
                elif style in ("light-heavy", "heavy-heavy"):
                    bar["right"].add("final")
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
                is_rest = el.find("rest") is not None
                ev = {
                    "onset": pos, "dur": dur, "rest": is_rest,
                    "pitches": [] if is_rest else [_pitch(el)],
                    "voice": voice,
                    "whole_rest": is_rest and (el.find("rest").get("measure") == "yes" or el.findtext("type") == "whole"),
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


def systems(bars):
    """Split a page's bars into systems."""
    out = []
    for b in bars:
        if b["new_system"] or not out:
            out.append([])
        out[-1].append(b)
    return out


def rhythm_token(bar):
    """The bar's rhythm as a tuple: 'R' for a bar of rest, else (is_rest, duration) per event."""
    if bar["bar_rest"]:
        return ("R",)
    return tuple(("r" if e["rest"] else "n", e["dur"]) for e in bar["events"])


def top_pitches(bar):
    return [max(e["pitches"]) for e in bar["events"] if not e["rest"] and e["pitches"]]


def bar_length(bar):
    """Length of what the bar holds, in quarter notes (None for a bar of rest)."""
    if bar["bar_rest"] or not bar["events"]:
        return None
    return max(e["onset"] + e["dur"] for e in bar["events"])
