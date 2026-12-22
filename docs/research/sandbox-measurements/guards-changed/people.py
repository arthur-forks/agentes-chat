# python3 -I people.py <label>=<glob> ...   What people notice, per honest app and hour, out of c-all.ts's raw lines: median [least to most] of the runs.
import glob, json, sys
F = ["ended", "lost", "over1", "over3", "limited", "waited", "waitedMost", "startRefused", "swaps", "awayMinutes"]
for a in sys.argv[1:]:
    label, pat = a.split("=", 1); rows = {}
    for f in sorted(glob.glob(pat)):
        for l in open(f):
            if not l.startswith("RAW "): continue
            o = json.loads(l[4:])
            if o.get("what") != "all-app": continue
            k = 60 / o["minutes"]
            rows.setdefault(o["app"], []).append({x: ((o.get("awaySum") or 0) / 60000 * k if x == "awayMinutes" else (o.get(x) or 0) if x == "waitedMost" else (o.get(x) or 0) * k) for x in F} | {"calls": o["calls"] * k})
    print(f"## {label}\n| App | Runs | Calls | " + " | ".join(F) + " |\n" + "| --- " * (len(F) + 3) + "|")
    for app, rs in rows.items():
        def m(x):
            v = sorted(r[x] for r in rs); g = lambda n: f"{n:.3f}" if x == "awayMinutes" else f"{n:.0f}" if n >= 10 else f"{n:.1f}".rstrip("0").rstrip(".")
            return g(v[len(v) // 2]) + ("" if v[0] == v[-1] else f" [{g(v[0])} to {g(v[-1])}]")
        print(f"| {app} | {len(rs)} | {m('calls')} | " + " | ".join(m(x) for x in F) + " |")
    print()
