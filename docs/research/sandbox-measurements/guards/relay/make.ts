// make.ts <the folder outbound-relay-amended of the branch research/outbound-guard-certificate-websocket> <a new folder>
// Copies that relay and adds what nothing had tried: a sum of the bytes it holds for one workspace. Each change is a
// replacement that must match exactly once. `sum` is off | services (as decided: past 128 MiB it stops reading that
// workspace's services) | both (the change: it stops reading that workspace's apps too). The decision gives no number
// to start again at; a quarter is used here, 32 MiB, the proportion of the 2 MiB and 512 KiB of one socket.
import { cpSync, readFileSync, writeFileSync } from "node:fs";
const [from, to] = process.argv.slice(2); cpSync(from, to, { recursive: true, filter: (f) => !/\/(out|node_modules|bin|certs|bun-newest)(\/|$)/.test(f.slice(from.length)) });
function change(file: string, pairs: [string, string][]) { let s = readFileSync(`${to}/${file}`, "utf8"); for (const [a, b] of pairs) { if (s.split(a).length !== 2) throw new Error(`${file}: not exactly once: ${a.slice(0, 70)}`); s = s.replace(a, () => b); } writeFileSync(`${to}/${file}`, s); }
change("server.ts", [
  ["maxSockets: 100_000, paused: false };", `maxSockets: 100_000, paused: false, sum: "off" as "off" | "services" | "both" };
const SUM = { at: 128 * MiB, release: 32 * MiB }, held = new Map<string, { bytes: number; max: number; stopped: boolean; stops: number; since: number; ms: number }>();
const spaceOf = (r: any) => r.ticket.split(":")[0] as string;
/** What the relay holds for one workspace, and the stop when that passes the sum. */
function weigh(space: string) {
  const all = [...recs].filter((r) => spaceOf(r) === space); let bytes = 0; for (const r of all) bytes += waitingForApp(r) + r.up.buffered();
  let h = held.get(space); if (!h) held.set(space, (h = { bytes: 0, max: 0, stopped: false, stops: 0, since: 0, ms: 0 })); h.bytes = bytes; h.max = Math.max(h.max, bytes);
  if (set.sum !== "off" && !h.stopped && bytes > SUM.at) { h.stopped = true; h.stops++; h.since = performance.now(); for (const r of all) halt(r); }
  else if (h.stopped && bytes <= SUM.release) { h.stopped = false; h.ms += performance.now() - h.since; for (const r of all) { (r as any).sum = false; if (r.stop || r.upClose || r.appClose) continue; if (!r.paused) r.up.resume(); if (set.sum === "both" && !r.held) try { r.ws.resume(); } catch { /* gone */ } } }
}
function halt(r: any) { r.sum = true; if (r.stop) return; r.up.pause(); if (set.sum === "both") try { r.ws.pause(); } catch { /* gone */ } }
setInterval(() => { for (const s of held.keys()) weigh(s); }, 10);`],
  ["r.paused = false; r.pausedMs += performance.now() - at; if (!r.stop) r.up.resume();", "r.paused = false; r.pausedMs += performance.now() - at; if (!r.stop && !(r as any).sum) r.up.resume();"],
  ["{ over(); try { r.ws.resume(); }", "{ over(); if (!((r as any).sum && set.sum === \"both\")) try { r.ws.resume(); }"],
  ["if (waiting > r.maxWaitingForApp) r.maxWaitingForApp = waiting;", "if (waiting > r.maxWaitingForApp) r.maxWaitingForApp = waiting; weigh(spaceOf(r));"],
  ["if (waiting > r.maxWaitingForService) r.maxWaitingForService = waiting;", "if (waiting > r.maxWaitingForService) r.maxWaitingForService = waiting; weigh(spaceOf(r));"],
  ["r.up.onmessage = (d) => down(r, d);", "if (held.get(spaceOf(r))?.stopped) halt(r); r.up.onmessage = (d) => down(r, d);"],
  ["if (q.has(\"tooSlowRule\"))", "if (q.has(\"sumAt\")) { SUM.at = Number(q.get(\"sumAt\")) * MiB; SUM.release = SUM.at / 4; } if (q.has(\"sum\")) set.sum = q.get(\"sum\") as never; if (q.has(\"tooSlowRule\"))"],
  ["  switch (u.pathname) {\n    case \"/stats\"", "  switch (u.pathname) {\n    case \"/sum\": { if (q.has(\"reset\")) held.clear(); return Response.json({ rss: vm(\"VmRSS\"), open: recs.size, held: Object.fromEntries(held), closed: closedLog.length }); }\n    case \"/stats\""],
]);
change("supervisor.ts", [
  ['[["g", 7700], ["w", 7702], ["o", 7704], ["p", 7704]]', '[["a1", 7702], ["a2", 7702], ["a3", 7702], ["a4", 7702], ["b", 7702]]'],
  ["--max-old-space-size=512", "--max-old-space-size=192"],
]);
for (const f of ["up.sh", "down.sh", "supervisor.ts"]) writeFileSync(`${to}/${f}`, readFileSync(`${to}/${f}`, "utf8").replaceAll("wf67-", "guards-"));
change("up.sh", [["-e NODE_EXTRA_CA_CERTS=", "-e PATH=/usr/local/bin:/usr/bin:/bin -e NODE_EXTRA_CA_CERTS="], ["--tmpfs /tmp --memory 512m --memory-swap 512m", "--tmpfs /tmp --memory 4g --memory-swap 4g"]]);
change("app.js", [["export default {", `Object.assign(calls, {
  // a steady app: \`what\` and back, every \`every\` ms for \`ms\`, and how long each took
  async steady(q) {
    const { ws } = await open(q.to, { via: "fetch", ticket: q.ticket }); const c = watchClose(ws), lat = [], end = Date.now() + +q.ms;
    while (Date.now() < end && !c.closed) { const t = performance.now(); const back = new Promise((ok) => ws.addEventListener("message", ok, { once: true })); ws.send(q.what ?? "m"); await Promise.race([back, sleep(20000)]); lat.push(+(performance.now() - t).toFixed(2)); await sleep(+(q.every ?? 20)); }
    const closed = c.closed; try { ws.close(1000); } catch {} return { lat, closed };
  },
  // opens \`k\` sockets on which the service floods numbered messages, and counts them
  async sink(q) {
    const all = await Promise.all(Array.from({ length: +q.k }, async (_, i) => { const { ws } = await open(q.to.replace("ID", q.ticket.replace(":", "-") + i), { via: "fetch", ticket: q.ticket }); const s = { got: 0, bytes: 0, bad: 0, c: watchClose(ws), ws }; ws.addEventListener("message", (e) => { if (new DataView(e.data).getUint32(0) !== s.got) s.bad++; s.got++; s.bytes += e.data.byteLength; }); return s; }));
    await until(() => all.every((s) => s.got >= +q.n || s.c.closed), +q.seconds * 1000); const closed = all.filter((s) => s.c.closed).map((s) => s.c.closed.code + " " + s.c.closed.reason); for (const s of all) try { s.ws.close(1000); } catch {}
    return { sockets: all.length, whole: all.filter((s) => s.got === +q.n).length, bad: all.reduce((x, s) => x + s.bad, 0), closed };
  },
  // \`k\` sockets toward a service that stops reading for a while; no more than a message waits in this process a socket
  async pour(q) {
    const chunk = new Uint8Array(+q.size).fill(7), all = await Promise.all(Array.from({ length: +q.k }, async (_, i) => { const { ws } = await open(q.to.replace("ID", q.ticket.replace(":", "-") + i), { via: "fetch", ticket: q.ticket }); return { ws, sent: 0, c: watchClose(ws) }; }));
    const end = Date.now() + +q.seconds * 1000; while (Date.now() < end && !all.every((s) => s.c.closed || (s.sent >= +q.n && !s.ws.bufferedAmount))) { for (const s of all) if (!s.c.closed && s.sent < +q.n && s.ws.bufferedAmount < +q.size) { s.ws.send(chunk); s.sent++; } await sleep(10); }
    const closed = all.filter((s) => s.c.closed).map((s) => s.c.closed.code + " " + s.c.closed.reason); await sleep(500); for (const s of all) try { s.ws.close(1000); } catch {}
    return { sockets: all.length, whole: all.filter((s) => s.sent === +q.n).length, closed };
  },
});
export default {`]]);
