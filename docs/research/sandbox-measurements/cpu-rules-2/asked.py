#!/usr/bin/env python3
"""asked.py out/line-*.txt   Reads the RAW lines of b3-sharing.ts line and sorts every honest app of every run by what it
really asked for, as a part of the fair share, since the label says only what it was meant to ask for."""
import json, re, sys, statistics as st
BINS = [(0, 40), (40, 60), (60, 80), (80, 95), (95, 1000)]
for path in sys.argv[1:]:
    rows = [json.loads(l[4:]) for l in open(path) if l.startswith("RAW ")]
    print("##", path)
    for case in dict.fromkeys(r["case"] for r in rows):
        if "no sharing" in case: continue
        cells = []
        for lo, hi in BINS:
            b = [x for r in rows if r["case"] == case for x in r["busy"] if lo <= 100 * x["asked"] / r["level"] < hi]
            if b: cells.append(f"{lo}-{hi if hi < 1000 else ''}%: stopped in {sum(x['capped'] for x in b)} of {sum(x['periods'] for x in b)} periods, in {sum(x['capped'] > 0 for x in b)} of {len(b)} runs, median of the p99s {st.median(x['p99'] for x in b):.0f} ms")
        print(f"{case}\n    " + "\n    ".join(cells))
