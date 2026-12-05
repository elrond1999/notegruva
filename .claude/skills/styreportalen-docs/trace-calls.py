#!/usr/bin/env python3
"""List the browser calls in a sync debug bundle's trace.zip with timings.

  python3 .claude/skills/styreportalen-docs/trace-calls.py <dir or trace.zip> [last N, default 40]

Columns: seconds since the first call, how long the call took, ERR when it
failed, the call and its params. Then the portal's own console timings
(`auth`, `setPersonsThunk...`). Plain click/fill calls that take seconds mean
our machine was slow (see debugging.md), not the portal.
"""
import json, os, sys, zipfile

path = sys.argv[1]
last = int(sys.argv[2]) if len(sys.argv) > 2 else 40
if os.path.isdir(path):
    path = os.path.join(path, "trace.zip")

calls, console = {}, []
with zipfile.ZipFile(path) as z:
    for name in z.namelist():
        if not name.endswith(".trace"):
            continue
        for line in z.read(name).decode("utf-8", "replace").splitlines():
            try:
                e = json.loads(line)
            except ValueError:
                continue
            kind = e.get("type")
            if kind == "before":
                calls[e["callId"]] = {
                    "start": e["startTime"],
                    "name": f"{e.get('class', '')}.{e.get('method', '')}",
                    "params": json.dumps(e.get("params"))[:110],
                }
            elif kind == "after" and e["callId"] in calls:
                calls[e["callId"]]["end"] = e["endTime"]
                calls[e["callId"]]["err"] = bool(e.get("error"))
            elif kind == "console" and e.get("messageType") == "timeEnd":
                console.append((e.get("time", 0), e.get("text", "")[:90]))

ordered = sorted(calls.values(), key=lambda c: c["start"])
if not ordered:
    sys.exit("no calls in the trace")
t0 = ordered[0]["start"]
for c in ordered[-last:]:
    took = (c.get("end", c["start"]) - c["start"]) / 1000
    print(f"{(c['start'] - t0) / 1000:8.1f} {took:6.1f}s {'ERR' if c.get('err') else '   '} {c['name']} {c['params']}")
print("\nportal console timings:")
for t, text in console[-12:]:
    print(f"{(t - t0) / 1000:8.1f} {text}")
