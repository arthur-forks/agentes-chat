// N app processes started and left idle for HOLD ms, so the host can be asked from outside what the whole sandbox costs it.
import { start, stop, out, sleep, kb, med, type App } from "./sbx";
const N = +(process.env.N ?? 100), PROFILE = process.env.PROFILE ?? "best", HOLD = +(process.env.HOLD ?? 20000);
const apps: App[] = [];
for (let i = 0; i < N; i++) { const a = await start("a" + i, { profile: PROFILE }); if (a.up < 0) { out("did not start", a.err()); process.exit(1); } apps.push(a); }
await sleep(3000);
out(`${N} idle: RSS each as seen inside, MB`, N ? med(apps.map((a) => kb(a.pid, "VmRSS") / 1024)).toFixed(1) : "-");
console.log("IDLE");
await sleep(HOLD);
for (const a of apps) await stop(a); process.exit(0);
