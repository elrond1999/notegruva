"""Tests for bar_facts.py on invented tunes. Run: python3 -m unittest discover apps/omr

The expected bar facts are the fixture the TypeScript scoring is tested with
(`packages/core/src/music/fixtures/made-up-tunes.json`), so the two ends of
the shape cannot drift apart unseen.
"""
import json
import os
import tempfile
import unittest

from bar_facts import bar_facts

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURE = os.path.join(HERE, "..", "..", "packages", "core", "src", "music", "fixtures", "made-up-tunes.json")

HEAD = '<score-partwise><part-list><score-part id="P1"/></part-list><part id="P1">'
TAIL = "</part></score-partwise>"
FIRST = "<attributes><divisions>2</divisions><key><fifths>{key}</fifths></key></attributes>"


def note(step, octave, dur, extra="", alter=0):
    accidental = f"<alter>{alter}</alter>" if alter else ""
    return f"<note>{extra}<pitch><step>{step}</step>{accidental}<octave>{octave}</octave></pitch><duration>{dur}</duration><voice>1</voice></note>"


def rest(dur, whole=False):
    tag = '<rest measure="yes"/>' if whole else "<rest/>"
    return f"<note>{tag}<duration>{dur}</duration><voice>1</voice></note>"


def read(measures, key=0):
    body = "".join(f'<measure number="{i + 1}">{FIRST.format(key=key) if i == 0 else ""}{m}</measure>' for i, m in enumerate(measures))
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "page.musicxml")
        with open(path, "w") as f:
            f.write(HEAD + body + TAIL)
        return bar_facts(path)["bars"]


class BarFactsTest(unittest.TestCase):
    def test_invented_tunes_read_as_the_shared_fixture(self):
        with open(FIXTURE) as f:
            pages = json.load(f)["pages"]
        for name, want in pages.items():
            self.assertEqual(bar_facts(os.path.join(HERE, "fixtures", name + ".musicxml")), want, name)

    def test_rhythm_token_and_attack_positions(self):
        (bar,) = read([note("C", 4, 2) + note("D", 4, 1) + rest(1) + note("E", 4, 4)])
        self.assertEqual(bar["rhythm"], "n1 n1/2 r1/2 n2")
        self.assertEqual(bar["onsets"], [0, 12, 24])
        self.assertFalse(bar["rest"])

    def test_a_bar_of_rest(self):
        (bar,) = read([rest(8, whole=True)])
        self.assertEqual((bar["rhythm"], bar["rest"], bar["onsets"], bar["beats"]), ("R", True, [], []))

    def test_beats_hold_the_longest_pitch_class_with_the_key_taken_out(self):
        # Two flats: the shift is 7 * -2 mod 12 = 10, so B flat (10) reads as 0.
        (bar,) = read([note("B", 4, 2, alter=-1) + note("D", 5, 2) + note("F", 5, 1) + rest(3)], key=-2)
        self.assertEqual(bar["beats"], [0, 4, 7, -1])
        self.assertEqual(bar["key"], -2)

    def test_a_chord_counts_its_top_note_and_a_grace_note_is_left_out(self):
        chord = note("C", 4, 2) + note("G", 4, 2, "<chord/>")
        grace = "<note><grace/><pitch><step>A</step><octave>4</octave></pitch><voice>1</voice></note>"
        (bar,) = read([grace + chord + note("C", 4, 2)])
        self.assertEqual(bar["rhythm"], "n1 n1")
        self.assertEqual(bar["beats"], [7, 0])

    def test_dynamic_marks_once_each(self):
        marks = "<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>"
        (bar,) = read([marks + note("C", 4, 4) + marks + "<direction><direction-type><dynamics><p/></dynamics></direction-type></direction>" + note("C", 4, 4)])
        self.assertEqual(bar["dynamics"], ["f", "p"])

    def test_a_multi_bar_rest_covers_its_bars(self):
        style = "<attributes><measure-style><multiple-rest>2</multiple-rest></measure-style></attributes>"
        bars = read([note("C", 4, 8), style + rest(8, whole=True), rest(8, whole=True), note("C", 4, 8)])
        self.assertEqual([b["inMultiRest"] for b in bars], [False, True, True, False])

    def test_an_empty_measure_is_no_bar_and_hands_its_system_break_on(self):
        bars = read([note("C", 4, 8), '<print new-system="yes"/>', note("D", 4, 8)])
        self.assertEqual(len(bars), 2)
        self.assertEqual([b["newSystem"] for b in bars], [True, True])

    def test_a_page_with_no_part_has_no_bars(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "page.musicxml")
            with open(path, "w") as f:
                f.write("<score-partwise><part-list/></score-partwise>")
            self.assertEqual(bar_facts(path), {"version": 1, "bars": []})


if __name__ == "__main__":
    unittest.main()
