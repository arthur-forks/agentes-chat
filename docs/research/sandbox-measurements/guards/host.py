# host.py <container>   Reads a container's memory from the host until it is gone: the most it held and the kernel's kills.
import glob, subprocess, sys, time, json
cid = ""
for _ in range(200):
    r = subprocess.run(["docker", "inspect", "-f", "{{.Id}}", sys.argv[1]], capture_output=True, text=True)
    if r.returncode == 0: cid = r.stdout.strip(); break
    time.sleep(0.02)
found = []
for _ in range(100):
    found = glob.glob(f"/sys/fs/cgroup/**/*{cid}*", recursive=True) if cid else []
    found = [f for f in found if glob.glob(f + "/memory.peak")]
    if found: break
    time.sleep(0.02)
peak = kills = 0
try:
    while found:
        peak = int(open(found[0] + "/memory.peak").read()) / 2**20
        kills = int([l for l in open(found[0] + "/memory.events") if l.startswith("oom_kill ")][0].split()[1])
        time.sleep(0.02)
except (OSError, IndexError): pass
print("HOST " + json.dumps({"peak": round(peak), "oom_kill": kills}))
