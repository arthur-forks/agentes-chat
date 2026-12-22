// Streams through the App sandbox: an app writes and reads a file, on a folder and on a bucket, with the bytes passed
// by the supervisor in two ways. Time, and the memory of the app's process, the supervisor and the server.
import { call, done, health, med, MB, must, op, REPS, row, say, SIZES, start, title } from "./lib";
await health("server", 8080); await health("sandbox", 8081); await op("setup");
const who = ["app", "supervisor", "server"], hows = (process.env.HOWS ?? "copy,http").split(","), wanted = (process.env.STORES ?? "folder,bucket").split(",");
const good = async (r: any, mb: number, what: string) => { const b = typeof r.body === "string" && r.body.startsWith("{") ? JSON.parse(r.body) : r, n = b.size ?? b.bytes; const s = await op("sha", { path: "a/big.bin" }); must(r.status === 200 && n === mb * MB && s?.sha256 === b.sha256, `${what}: ${JSON.stringify(r).slice(0, 300)}`); return r; };
for (const store of wanted) for (const how of hows) {
  await op("set", { store }); await start(how);
  title(`${store}, the supervisor passing ${how === "copy" ? "bytes from socket to socket (copy)" : "requests through an HTTP server and fetch (http)"}, ${REPS} runs each`);
  await call({ mode: "write", path: "a/warm.bin", mb: 8 }); await call({ mode: "read", path: "a/warm.bin" });
  for (const mb of SIZES) {
    const out: any[] = [];
    await row(`write ${mb} MiB, length told`, who, async () => { const r = await call({ mode: "write", path: "a/big.bin", mb }); out.push(r); return r; }, { mb }); for (const r of out.slice(-1)) await good(r, mb, "write"); must(out.every((r) => r.status === 200), "a write failed: " + JSON.stringify(out.find((r) => r.status !== 200)));
    const back: any[] = []; await row(`read ${mb} MiB`, who, async () => { const r = await call({ mode: "read", path: "a/big.bin" }); back.push(r); return r; }, { mb }); await good(back.at(-1), mb, "read"); must(back.every((r) => r.bytes === mb * MB), "a read was short"); say("    the largest piece the code was given", `${Math.max(...back.map((r) => r.most))} bytes`);
  }
}
title("the server's longest pause while the last rows ran"); say("the event loop's worst delay", `${(await op("lag")).toFixed(0)} ms`);
done();
