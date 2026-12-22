// The other shapes of a write and a read, and what happens when one side is slow. By the supervisor's first way (copy).
import { call, done, health, MB, must, op, row, say, sleep, start, sup, title, REPS } from "./lib";
await health("server", 8080); await health("sandbox", 8081); await op("setup");
const who = ["app", "supervisor", "server"], S = +(process.env.SMALL ?? 100), L = +(process.env.LARGE ?? 256), PACE = +(process.env.PACE ?? 64) * MB, few = Math.min(5, REPS);
const ok = (r: any) => { must(r.status === 200, JSON.stringify(r).slice(0, 200)); return r; };
for (const store of (process.env.STORES ?? "folder,bucket").split(",")) {
  await op("set", { store }); await op("seed", { path: "a/big.bin", bytes: L * MB }); await op("seed", { path: "a/mid.bin", bytes: S * MB });
  for (const how of (process.env.HOWS ?? "copy,http").split(",")) { await start(how); title(`${store}, ${how}: one side slow (${PACE / MB} MiB a second), ${L} MiB, ${few} runs`);
    await row("write, the store slow", who, async () => ok(await call({ mode: "write", path: "a/x.bin", mb: L, opts: `pace=${PACE}` })), { reps: few });
    await row("read, the code slow", who, async () => ok(await call({ mode: "read", path: "a/big.bin", pace: PACE })), { reps: few }); }
  await start("copy"); title(`${store}: other shapes, ${few} runs`);
  await row(`write ${L} MiB, length not told`, who, async () => ok(await call({ mode: "write", path: "a/x.bin", mb: L, length: 0 })), { reps: few, mb: L });
  await row(`write ${L} MiB from an ordinary ReadableStream`, who, async () => ok(await call({ mode: "write-pull", path: "a/x.bin", mb: L })), { reps: few, mb: L });
  await row(`write ${L} MiB, the body an outside answer`, who, async () => ok(await call({ mode: "write-response", path: "a/x.bin", from: `https://service.test/file?bytes=${L * MB}` })), { reps: few, mb: L });
  await row(`read ${L} MiB, handed on by the runtime (pipeTo)`, who, async () => ok(await call({ mode: "read-pipe", path: "a/big.bin" })), { reps: few, mb: L });
  await row(`read ${L} MiB into a buffer of 64 KiB (byob)`, who, async () => { const r = ok(await call({ mode: "read-own", path: "a/big.bin" })); must(r.bytes === L * MB, "short: " + JSON.stringify(r)); }, { reps: few, mb: L });
  if (store === "folder") { await row(`write ${L} MiB, forced to the disk (fsync)`, who, async () => ok(await call({ mode: "write", path: "a/x.bin", mb: L, opts: "fsync=1" })), { reps: few, mb: L }); await row(`write ${L} MiB, no checksums`, who, async () => ok(await call({ mode: "write", path: "a/x.bin", mb: L, opts: "facts=0" })), { reps: few, mb: L }); }
  else for (const [part, atonce] of [[8, 4], [16, 1], [5, 1]]) await row(`write ${L} MiB in parts of ${part} MiB, ${atonce} at once`, who, async () => ok(await call({ mode: "write", path: "a/x.bin", mb: L, opts: `part=${part}&atonce=${atonce}` })), { reps: few, mb: L });
  await row(`four writes of ${S} MiB at once`, who, async () => (await Promise.all([1, 2, 3, 4].map((i) => call({ mode: "write", path: `a/x${i}.bin`, mb: S })))).map(ok), { reps: few, mb: 4 * S });
  // held whole by the code: does the process live, and past which size does it pass the watch's 384 MB?
  title(`${store}: the file held whole by the code (V8's heap at 192 MB, no watch running), one run each`);
  for (const mode of ["write-bytes", "read-bytes"]) for (const mb of [S / 2, S, L]) { await start("copy"); if (mode === "read-bytes") await op("seed", { path: "a/whole.bin", bytes: mb * MB }); let r: any; await row(`${mode} ${mb} MiB`, ["app", "server"], async () => (r = await call({ mode, path: "a/whole.bin", mb }).catch((e) => ({ status: String(e) }))), { reps: 1 }); const h = JSON.parse(await sup("/how")); say("    answered", `${r.status}${r.caught ? " " + r.caught : ""}${h.dead ? "; the process ended: " + h.dead + " " + (h.err.match(/heap out of memory|[^\n]*fatal[^\n]*/i)?.[0] ?? "") : ""}`); }
}
done();
