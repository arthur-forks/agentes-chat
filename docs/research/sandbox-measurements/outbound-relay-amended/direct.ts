// One way of holding the service's side against the hostile service, with nothing else in the process, so that the
// memory read is that way's alone:  bun direct.ts <global|ws|own> <attack> <bytes> <sockets> [hold seconds]
// It prints one line of JSON. direct.sh runs it once per row, each time in a fresh process.
import { readFileSync, writeFileSync } from "node:fs";
import { dial, type Up, type UpClose, type Way } from "./ups.ts";

const [way, attack, bytesArg, countArg, holdArg] = process.argv.slice(2) as [Way, string, string, string, string?];
const bytes = Number(bytesArg), count = Number(countArg), hold = Number(holdArg ?? 0);
const MiB = 1024 * 1024, LIMIT = 8 * MiB;
const ca = readFileSync("/certs/ca.pem", "utf8");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const status = (k: string) => Number(readFileSync("/proc/self/status", "utf8").match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0) * 1024;
const svc = (path: string) => fetch("https://chat.relay.example:5222" + path, { tls: { ca } } as never).then((r) => r.text(), () => "{}").then((t) => { try { return JSON.parse(t); } catch { return {}; } });
const run = `d${process.pid}${Date.now().toString(36)}`;

await svc("/reset");
// warm the way up on one well-behaved socket first, so that what is counted is the sockets' cost and not the first use's
{ const w = await dial(way, { address: "44.67.67.10", port: 5222, host: "chat.relay.example", path: "/echo", headers: {}, protocols: [], tls: { ca }, maxMessage: LIMIT }); w.send("warm"); await sleep(150); w.close(1000); await sleep(150); w.cut(); }
Bun.gc(true); await sleep(100);
try { writeFileSync("/proc/self/clear_refs", "5"); } catch { /* the peak then counts from the start */ }
const before = status("VmRSS"); const cpu0 = process.cpuUsage(); const t0 = performance.now();
let sampled = before; const sampler = setInterval(() => { const r = process.memoryUsage.rss(); if (r > sampled) sampled = r; }, 5);

if (attack === "polite") {
  // A well-behaved service in awkward shapes: a text in three fragments with a ping in the middle, then echoes of a
  // text, 70,000 bytes, exactly 8 MiB and an empty message, then this side's close(1000, "done").
  const { createHash, randomBytes } = await import("node:crypto"); const sha = (d: any) => createHash("sha256").update(d).digest("hex").slice(0, 12);
  const up = await dial(way, { address: "44.67.67.10", port: 5230, host: "hostile.relay.example", path: `/?attack=polite&id=${run}`, headers: {}, protocols: [], tls: { ca }, maxMessage: LIMIT });
  const got: string[] = []; let end: UpClose | null = null; up.onclose = (e) => { end = e; };
  up.onmessage = (d) => got.push(typeof d === "string" ? `text:${d.length > 20 ? sha(d) : d}` : `binary:${d.byteLength}:${sha(Buffer.from(d as Uint8Array))}`);
  for (const d of (up as any).early) up.onmessage(d);
  const text = "olá, serviço ✓"; const small = randomBytes(70_000); const big = randomBytes(8 * MiB);
  const want = ["text:fragments", `text:${text}`, `binary:70000:${sha(small)}`, `binary:${8 * MiB}:${sha(big)}`, "binary:0:" + sha(Buffer.alloc(0))];
  await sleep(200); up.send(text); up.send(small); const t = performance.now(); up.send(big); const sendMs = performance.now() - t; up.send(new Uint8Array(0));
  for (let i = 0; i < 400 && got.length < want.length; i++) await sleep(25);
  up.close(1000, "done"); for (let i = 0; i < 80 && !end; i++) await sleep(25);
  const s = ((await svc("/stats")).hostile ?? {})[run] ?? {};
  console.log(JSON.stringify({ bun: Bun.version, way, attack, allBackWhole: JSON.stringify(got) === JSON.stringify(want), got: got.length, of: want.length, firstMessage: got[0], sending8MiBTookMs: +sendMs.toFixed(1), maskMs: (up as any).own ? +(up as any).own.stats.maskMs.toFixed(1) : null, pingsSeen: (up as any).own?.stats.pings ?? null, pongsAtService: s.pongs, closeRead: end ? `${(end as UpClose).code} "${(end as UpClose).reason}", ${(end as UpClose).clean ? "clean" : "not clean"}` : "none", serviceRead: s.closeFrame ? `close frame ${s.closeFrame.code} "${s.closeFrame.reason}"` : "no close frame", peakMB: +(Math.max(status("VmHWM"), sampled) / 1e6).toFixed(1), rssBeforeMB: +(before / 1e6).toFixed(1) }));
  process.exit(0);
}
const ends: (UpClose & { ms: number; got: number })[] = []; const ups: Up[] = []; const failed: string[] = []; let gotBytes = 0, gotMessages = 0;
await Promise.all(Array.from({ length: count }, async (_, i) => {
  try {
    const up = await dial(way, { address: "44.67.67.10", port: 5230, host: "hostile.relay.example", path: `/?attack=${attack}&bytes=${bytes}&id=${run}-${i}`, headers: {}, protocols: [], tls: { ca }, maxMessage: LIMIT });
    ups.push(up); let got = 0; let over = false;
    const end = (e: UpClose) => { if (over) return; over = true; ends.push({ ...e, ms: Math.round(performance.now() - t0), got }); setTimeout(() => up.cut(), 1000); };
    up.onclose = end;
    // The global client has no limit of its own below 128 MiB: the relay's check comes after the whole message arrived.
    up.onmessage = (d) => { const n = typeof d === "string" ? Buffer.byteLength(d) : d.byteLength; got += n; gotBytes += n; gotMessages++; if (n > LIMIT) { up.close(1009); end({ code: 1009, reason: "", clean: false, refused: "message_too_big", detail: "the relay's check, after the whole message" }); } };
    for (const d of (up as any).early) up.onmessage(d);
    const c = (up as any).closedEarly(); if (c) end(c);
  } catch (e) { failed.push(String((e as Error).message).slice(0, 120)); }
}));
const until = performance.now() + (hold ? hold * 1000 : 120_000);
while (performance.now() < until && (hold || ends.length + failed.length < count)) await sleep(20);
await sleep(hold ? 0 : 300);
clearInterval(sampler);
const tookMs = Math.round(Math.max(0, ...ends.map((e) => e.ms)));
const peak = Math.max(status("VmHWM"), sampled); const now = status("VmRSS"); const cpu = process.cpuUsage(cpu0);
const seen = (await svc("/stats")).hostile ?? {}; const mine = Object.entries(seen).filter(([k]) => k.startsWith(run)).map(([, v]) => v as any);
const tally = (xs: string[]) => Object.entries(xs.reduce((a, x) => ((a[x] = (a[x] ?? 0) + 1), a), {} as Record<string, number>)).map(([k, v]) => `${v} x ${k}`).join("; ");
const taken = ups.reduce((a, u) => a + (u.taken() ?? 0), 0);
console.log(JSON.stringify({
  bun: Bun.version, way, attack, declaredMiB: +(bytes / MiB).toFixed(2), sockets: count, holdS: hold,
  rssBeforeMB: +(before / 1e6).toFixed(1), peakMB: +(peak / 1e6).toFixed(1), costMB: +((peak - before) / 1e6).toFixed(1), eachMB: +((peak - before) / 1e6 / count).toFixed(2), rssAtEndMB: +(now / 1e6).toFixed(1),
  refusedAfterMs: hold ? null : tookMs, cpuMs: Math.round((cpu.user + cpu.system) / 1000),
  ends: tally(ends.map((e) => `${e.refused ?? (e.clean ? "close" : "cut")} ${e.code}${e.detail ? ` (${e.detail.replace(/\d{5,}/g, "N")})` : ""}`)) || (hold ? "none: still open" : "none"), failed: tally(failed) || undefined,
  messagesHandedUp: gotMessages, handedUpMiB: +(gotBytes / MiB).toFixed(1),
  takenByThisSideMiB: way === "own" ? +(taken / MiB).toFixed(2) : null,
  serviceWroteMiB: +(mine.reduce((a, s) => a + s.wrote, 0) / MiB).toFixed(1), serviceWroteAtItsEndMiB: +(mine.reduce((a, s) => a + Math.max(0, s.wroteAtClose), 0) / MiB).toFixed(1),
  serviceRead: tally(mine.map((s) => (s.closeFrame ? `close frame ${s.closeFrame.code}` : s.how ? `no close frame, ${s.how}` : "nothing yet"))), pongsAtService: mine.reduce((a, s) => a + s.pongs, 0),
}));
for (const u of ups) u.cut();
process.exit(0);
