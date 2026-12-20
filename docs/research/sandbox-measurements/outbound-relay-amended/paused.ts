// paused.ts   One socket toward the closing service with nothing else in the process, read the way a relay with a
// slow app reads it: stopped for `stop` ms once the first message is in, then stopped `each` ms after every message.
// Says how many of the service's messages arrived before the end, and what the end looked like.
//   bun paused.ts <own|ws> <then> <stop ms> <each ms> [extra query]
import { readFileSync } from "node:fs";
import { dial } from "./ups.ts";
const [way = "own", then = "end", stop = "3000", each = "20", extra = ""] = process.argv.slice(2);
const N = 40, SIZE = 256 * 1024; const id = `p-${way}-${then}-${Date.now().toString(36)}`;
const { resolve4 } = await import("node:dns/promises");
const address = (await resolve4("closer.relay.example"))[0]!;
const up = await dial(way as never, { address, port: 5232, host: "closer.relay.example", path: `/?n=${N}&size=${SIZE}&id=${id}&then=${then}&at=500${extra}`, headers: {}, protocols: [], tls: { ca: readFileSync("/certs/ca.pem", "utf8") }, maxMessage: 8 * 1024 * 1024 });
let got = 0; let bytes = 0; let first = true; const t0 = Date.now();
const end = new Promise<any>((done) => {
  up.onclose = (e) => done(e);
  const take = (d: any) => {
    got++; bytes += typeof d === "string" ? d.length : d.byteLength;
    up.pause(); setTimeout(() => up.resume(), first ? Number(stop) : Number(each)); first = false;
  };
  up.onmessage = take; for (const d of (up as any).early as unknown[]) take(d);
  const c = (up as any).closedEarly(); if (c) done(c);
  if (way === "own") up.resume();
  setTimeout(() => done({ code: 0, reason: "no end in 30 s" }), 30_000);
});
const e = await end;
console.log(JSON.stringify({ bun: Bun.version, way, then: then + extra, stoppedMs: Number(stop), eachMs: Number(each), gotMessages: got, ofMessages: N, gotMiB: +(bytes / 1048576).toFixed(2), end: `${e.code} "${e.reason}"${e.clean ? ", clean" : ", not clean"}`, afterMs: Date.now() - t0 }));
process.exit(0);
