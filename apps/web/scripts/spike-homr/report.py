"""Totals per part from homr's MusicXML, for run.sh. Prints no pitches or rhythms.

Usage: python3 -I report.py <dir> [expected bar count]

Per page: the first key, clef and time signature, the bars on each line next to
what our pixel detector counted, and the bar total. homr writes a multi-bar rest
of N as N measures, so the total is the number of measures. Short staves are
taken from their own crops (crop-short-staves.mts). One page per part is assumed:
for a part over several pages, add the rows up.
"""
import glob
import os
import sys
import xml.etree.ElementTree as ET


def read(path):
    """Lines of one MusicXML file, plus the key, clef and time signature it starts with."""
    part = ET.parse(path).getroot().find("part")
    lines, first = [], {}
    for measure in part.findall("measure"):
        mark = measure.find("print")
        if not lines or (mark is not None and mark.get("new-system") == "yes"):
            lines.append({"bars": 0, "rests": []})
        lines[-1]["bars"] += 1
        for attrs in measure.findall("attributes"):
            key = attrs.find("key/fifths")
            clef = attrs.find("clef")
            time = attrs.find("time")
            rest = attrs.find("measure-style/multiple-rest")
            if key is not None:
                first.setdefault("key", key.text)
            if clef is not None:
                first.setdefault("clef", f"{clef.findtext('sign')}{clef.findtext('line') or ''}")
            if time is not None:
                first.setdefault("time", f"{time.findtext('beats')}/{time.findtext('beat-type')}")
            if rest is not None:
                lines[-1]["rests"].append(int(rest.text))
    return lines, first


def main():
    root = sys.argv[1]
    truth = int(sys.argv[2]) if len(sys.argv) > 2 else None

    pixel = {}  # page -> printed bars per staff, as the pixel detector sees them
    for row in open(os.path.join(root, "pixel-bars.txt")):
        name, *staves = row.split()
        pixel[name[:-4]] = staves
    crops = {}  # page -> [(crop name, staff index, pixel bars)]
    for row in open(os.path.join(root, "crops.txt")):
        name, index, _size, bars = row.split()
        crops.setdefault(name.rsplit("__", 1)[0], []).append((name, int(index), bars.split("=")[1]))

    exact = complete = lines_same = lines_total = 0
    print(f"{'part':28} {'key':>3} {'clef':>4} {'time':>4} {'bars':>4} {'diff':>4}  bars per line: homr(pixel), R = multi-bar rest")
    for path in sorted(glob.glob(os.path.join(root, "pages", "*.musicxml"))):
        name = os.path.basename(path)[: -len(".musicxml")]
        lines, first = read(path)
        px = pixel.get(name, [])
        short = {index: (crop, bars) for crop, index, bars in crops.get(name, [])}
        aligned = len(lines) == len(px)  # same staves as the pixel detector, so crops map to lines
        cells, total, ok = [], 0, aligned
        for i, line in enumerate(lines):
            if aligned and i in short:
                crop_path = os.path.join(root, "crops", short[i][0] + ".musicxml")
                if os.path.exists(crop_path):
                    crop_lines, _ = read(crop_path)
                    line = {"bars": sum(c["bars"] for c in crop_lines), "rests": [r for c in crop_lines for r in c["rests"]]}
                else:
                    cells.append(f"fail({short[i][1]})")
                    ok = False
                    continue
            total += line["bars"]
            printed = line["bars"] - sum(r - 1 for r in line["rests"])
            rests = "R" + "+".join(map(str, line["rests"])) if line["rests"] else ""
            if i < len(px):
                lines_total += 1
                lines_same += px[i].rstrip("R") == str(printed)
            cells.append(f"{printed}{rests}({px[i] if i < len(px) else '?'})")
        diff = ""
        if ok:
            complete += 1
            if truth is not None:
                exact += total == truth
                diff = f"{total - truth:+d}"
        print(f"{name:28} {first.get('key', '?'):>3} {first.get('clef', '?'):>4} {first.get('time', '?'):>4} {total if ok else '-':>4} {diff:>4}  {' '.join(cells)}")
    print(f"\nlines where homr and the pixel detector count the same printed bars: {lines_same}/{lines_total}")
    if truth is not None:
        print(f"parts with exactly {truth} bars: {exact} of {complete} read in full")


main()
