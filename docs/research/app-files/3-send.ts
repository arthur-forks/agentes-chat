// A file of the app's sent to an outside service as a multipart form, over TLS, through the product's own outbound
// guard: passed through code as a stream, put together by code in memory, or named by code and put in by the server.
import { box, call, done, health, MB, must, op, row, say, sh, sleep, start, sup, title, REPS } from "./lib";
await health("server", 8080); await health("sandbox", 8081); await op("setup");
const who = ["app", "supervisor", "server"], sizes = (process.env.SIZES ?? "50,99").split(",").map(Number), to = "https://service.test/media?length=must";
const heard = async (q = "") => JSON.parse(sh("docker", "exec", box("service"), "python3", "-c", "import ssl,urllib.request as u;print(u.urlopen('https://service.test/last',context=ssl._create_unverified_context()).read().decode())"));
const good = (mb: number, sha: string, r: any) => { const b = r.body?.startsWith?.("{") ? JSON.parse(r.body) : {}; must(r.status === 200 && b.whole && b.ended && b.file === mb * MB && b.sha256 === sha, JSON.stringify(r).slice(0, 300)); return r; };
if (!process.env.ONLY_REST) for (const store of (process.env.STORES ?? "folder,bucket").split(",")) for (const how of (process.env.HOWS ?? "copy,http").split(",")) for (const mb of sizes) {
  await op("set", { store, guard: "stream" }); const f = await op("seed", { path: "a/out.bin", bytes: mb * MB }); await start(how); title(`${store}, ${how}: a file of ${mb} MiB sent as a form, ${REPS} times`); let r: any;
  await row("through code as a stream, the guard passing it on", who, async () => good(mb, f.sha256, (r = await call({ mode: "send-stream", path: "a/out.bin", to }))), { mb }); say("    the service heard", `length ${JSON.parse(r.body || "{}").length ?? "not told"}`);
  await row("named by code, the server puts the file in", who, async () => good(mb, f.sha256, (r = await call({ mode: "send-named", path: "a/out.bin", to }))), { mb }); say("    the service heard", `length ${JSON.parse(r.body || "{}").length ?? "not told"}`);
  await op("set", { guard: "today" }); await row("through code as a stream, the guard as it is today (bytes only)", who, async () => good(mb, f.sha256, await call({ mode: "send-stream", path: "a/out.bin", to })), { mb }); await op("set", { guard: "stream" });
  // the way an author writes first; a fresh process each time, for it may not live
  let ended = 0; await row("FormData with the file as a Blob", who, async () => { r = await call({ mode: "send-form", path: "a/out.bin", to }); if (r.status !== 200) ended++; return r; }, { mb, before: () => start(how) }); say("    how it went", `${REPS - ended} of ${REPS} sent${ended ? "; else " + JSON.stringify(r).slice(0, 200) + " " + JSON.parse(await sup("/how")).err.slice(-160) : ""}`);
}
if (!process.env.NO_REST) {
  await op("set", { store: "folder", guard: "stream" }); await start("copy"); const L = +(process.env.LARGE ?? 99), P = 48 * MB, f = await op("seed", { path: "a/out.bin", bytes: L * MB });
  title(`A slow service (${P / MB} MiB a second), ${L} MiB, 3 times: where do the bytes wait?`);
  for (const mode of ["send-stream", "send-named"]) await row(mode, who, async () => good(L, f.sha256, await call({ mode, path: "a/out.bin", to: `${to}&pace=${P}` })), { reps: 3 });
  title("What a limit of 100 MiB on a request's body leaves for the file");
  await op("seed", { path: "a/hundred.bin", bytes: 100 * MB }); const h = await call({ mode: "send-stream", path: "a/hundred.bin", to }); say("a file of exactly 100 MiB, as a form", `${h.status}; the body is ${JSON.parse(h.body).length} bytes, ${JSON.parse(h.body).length - 100 * MB} over 100 MiB`);
  title("Length not told"); const n = await call({ mode: "send-stream", path: "a/out.bin", to, length: 0 }); say("to a service that wants the length", `${n.status} ${n.body ?? n.caught}`); const m = await call({ mode: "send-stream", path: "a/out.bin", to: "https://service.test/media", length: 0 }); say("to one that does not", `${m.status}, chunked: ${JSON.parse(m.body || "{}").chunked}`);
  title("Cut in the middle: does the service take half a form for a whole one? 3 times each");
  for (const how of ["copy", "http"]) for (const mode of ["send-stream", "send-named"]) for (const length of mode === "send-named" ? [1] : [1, 0]) { const seen: string[] = []; for (let i = 0; i < 3; i++) { await start(how); const p = call({ mode, path: "a/out.bin", length, to: `https://service.test/media?pace=${P}` }).catch(() => null); await sleep((L * MB) / P * 500); await sup("/kill"); await p; await sleep((L * MB) / P * 700 + 500); const x = await heard(); seen.push(x.whole ? (x.file === L * MB ? "the whole file, sent on by the server" : `HALF A FORM TAKEN AS WHOLE (${(x.bytes / MB).toFixed(0)} MiB)`) : "broken off, and the service saw it"); } say(`the app's process killed: ${how}, ${mode}, length ${length ? "told" : "not told"}`, seen.join(" | ")); }
}
done();
