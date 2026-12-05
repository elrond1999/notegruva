#!/usr/bin/env python3
"""Read one ingest batch top to bottom, the way it was scanned. Read-only.

  python3 -I .claude/skills/diagnose/batch-review.py <batchId>              every page, scan order
  python3 -I .claude/skills/diagnose/batch-review.py <batchId> --doubtful   only what needs a look
  ... --save pages.csv / --load pages.csv                                   one prod read, many looks

Each line: scan position, file, page, note set, category, state (DUP of which
page, AUTO = ignored blank back), CUT, voice, then the first OCR lines.
--doubtful prints live pages with no voice, slices the splitter made, and
duplicates whose own printed part label differs from the label of the page they
are hidden behind. The labels are read with a small regex list on purpose: it
does not share the parser's mistakes, so it can show them. It is a hint, not
proof. A duplicate behind a page whose own label is unread is reported when that
page's duplicates name two or more parts between them. Joined by page id:
`files.sort_order` is not unique in a batch (22 values shared on 2026-11-22).
Text only, no page image is opened.
"""
import csv, io, os, re, subprocess, sys

args = sys.argv[1:]
def opt(name):
    return args[args.index(name) + 1] if name in args else None

SQL = """select f.id, f.sort_order so, right(d.name, 14) doc, f.source_page_number p, left(n.title, 12) note_set,
 f.page_category cat, f.ignored_source ign, f.duplicate_of_id dup, (f.scan_cut is not null) cut,
 f.assigned_instrument->>'name' inst, f.assigned_instrument->>'voice' v,
 g.assigned_instrument->>'name' dup_inst, g.assigned_instrument->>'voice' dup_v, g.sort_order dup_so,
 {head} head, {ghead} dup_head
 from files f join ingest_batch_documents d on d.id = f.batch_document_id
 join note_sets n on n.id = f.note_set_id left join files g on g.id = f.duplicate_of_id
 where d.batch_id = '{batch}' order by d.sort_start, f.sort_order"""
HEAD = """(select left(string_agg(l->>'text', ' | '), 260) from (select l from stage_runs sr,
 jsonb_array_elements(sr.result->'rawLines') l where sr.file_id = {t}.id and sr.stage = 'extract' limit 14) q)"""

if opt("--load"):
    text = open(opt("--load")).read()
else:
    batch = args[0] if args else ""
    if not re.fullmatch(r"[\w-]+", batch):
        sys.exit(__doc__)
    sql = SQL.format(batch=batch, head=HEAD.format(t="f"), ghead=HEAD.format(t="g"))
    here = os.path.dirname(os.path.abspath(__file__))
    text = subprocess.run([here + "/prod-sql.sh", "--csv", sql], check=True, capture_output=True, text=True).stdout
    if opt("--save"):
        open(opt("--save"), "w").write(text)
rows = list(csv.DictReader(io.StringIO(text)))

NAMES = ["alto clar", "bass clar", "clar", "alto sax", "tenor sax", "bari\\w* sax", "sax", "flute", "piccolo", "oboe",
         "bassoon", "horn", "trumpet", "cornet", "trombone", "baritone t", "baritone b", "euphonium", "tuba",
         "string bass", "mallet", "percussion", "timpani"]
def label(head):
    """(family, number) of the first short header line that names a part."""
    for line in (head or "").split(" | "):
        s = re.sub(r"[^a-z0-9 ]", "", line.lower()).strip()
        if len(s) > 45 or "instrumentation" in s:
            continue
        for name in NAMES:
            if re.search(r"\b" + name, s):
                n = re.search(r"\b([1-4])(?:st|nd|rd|th)\b|\b([1-4])$", s)
                return name, (n.group(1) or n.group(2)) if n else None
    return None
def differ(a, b):
    return bool(a and b and (a[0] != b[0] or (a[1] and b[1] and a[1] != b[1])))

# A page whose own label is unread cannot "differ" from its duplicates, but when
# they name two or more parts between them, it hides pages it should not.
behind = {}
for r in rows:
    if r["dup"] and label(r["head"]):
        behind.setdefault(r["dup"], []).append(label(r["head"]))
def mixed(labels):
    return any(differ(a, b) for a in labels for b in labels)

shown = 0
for i, r in enumerate(rows):
    mine, other = label(r["head"]), label(r["dup_head"])
    why = None
    if r["dup"] and differ(mine, other):
        why = f"HIDDEN behind another part: {mine} -> {other}, stored {r['dup_inst']} {r['dup_v']}"
    elif r["dup"] and mixed(behind.get(r["dup"], [])):
        why = f"page {r['dup_so']} (stored {r['dup_inst']} {r['dup_v']}) hides several parts, this one reads {mine}"
    elif not r["dup"] and not r["ign"] and not r["inst"] and r["cat"] not in ("overview", "cover", "score"):
        why = "no voice"
    elif not r["p"]:
        why = "slice made by the splitter"
    if "--doubtful" in args and not why:
        continue
    shown += 1
    state = f"DUP of {r['dup_so']}" if r["dup"] else ("AUTO" if r["ign"] else "")
    print(i, r["so"], r["doc"], "p" + r["p"], "[" + r["note_set"] + "]", r["cat"], state, "CUT" if r["cut"] == "t" else "",
          r["inst"], r["v"], "|", r["head"][:150].replace("\n", " "), f"  << {why}" if why else "")
print(f"{shown} of {len(rows)} pages", file=sys.stderr)
