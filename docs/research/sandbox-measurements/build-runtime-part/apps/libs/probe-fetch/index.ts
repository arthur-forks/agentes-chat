// What a caller of `node-fetch` and its family meets: the same calls with the platform's aliases, with the real
// packages, and in Node with the real packages, which is the reference.
import nodeFetch, * as nodeFetchAll from "node-fetch";
import nf2 from "nf2";
import crossFetch, { fetch as crossNamed, Headers as CrossHeaders } from "cross-fetch";
import isomorphic from "isomorphic-fetch";
import * as nativeAll from "node-fetch-native";
import "cross-fetch/polyfill";
import "node-fetch-native/polyfill";
import FormDataPackage from "form-data";
import http from "node:http";
import { Readable } from "node:stream";
import { answer, RAW, S, t, thrown } from "../../../probes/t";
import lib from "./lib.cjs";
type Any = any;
async function calls(label: string, m: Any) {
  const f = m.default as Any, u = (name: string, g: () => unknown) => t(`${label}: ${name}`, g);
  await u("JSON", async () => { const r = await f(`${S}/json`); return `${r.status} ${r.ok} ${JSON.stringify(await r.json())} ${r.headers.get("X-Made-Up")}`; });
  await u("a 404 does not throw", async () => { const r = await f(`${S}/missing`); return `${r.status} ${r.ok} ${await r.text()}`; });
  await u("POST, a text", async () => (await f(`${S}/post`, { method: "POST", body: "hello", headers: { "content-type": "text/plain" } })).text());
  await u("POST, URLSearchParams", async () => (await f(`${S}/post`, { method: "POST", body: new URLSearchParams({ a: "1" }) })).text());
  await u("POST, a Buffer", async () => (await f(`${S}/post`, { method: "POST", body: Buffer.from("bytes") })).text());
  await u("POST, a Node stream", async () => (await f(`${S}/post`, { method: "POST", body: Readable.from([Buffer.from("one "), Buffer.from("two")]) })).text());
  await u("POST, the npm package form-data", async () => { const d = new FormDataPackage(); d.append("name", "value"); d.append("file", Buffer.from("file body"), { filename: "a.txt" }); return (await f(`${S}/post`, { method: "POST", body: d, headers: d.getHeaders() })).text(); });
  await u("POST, the npm package form-data, no headers given", async () => { const d = new FormDataPackage(); d.append("name", "value"); return (await f(`${S}/post`, { method: "POST", body: d })).text(); });
  if (m.FormData) await u("POST, its own FormData", async () => { const d = new m.FormData(); d.append("name", "value"); return (await f(`${S}/post`, { method: "POST", body: d })).text(); });
  await u("its Request, given headers", async () => (await f(new m.Request(`${S}/headers`, { headers: new m.Headers({ "x-made-up": "yes", "user-agent": "mine/1" }) }))).text());
  await u("what it says of itself when told nothing", async () => { const j = await (await f(`${S}/headers`)).json(); return `user-agent ${j.agent}, accept ${j.accept}`; });
  await u("gzip is undone", async () => (await f(`${S}/gzip`)).text());
  await u("a redirect is followed", async () => { const r = await f(`${S}/moved`); return `${r.status} ${r.redirected} ${r.url}`; });
  await u("redirect: manual", async () => { const r = await f(`${S}/moved`, { redirect: "manual" }); return `${r.status} ${r.headers.get("location")?.replace(S, "")}`; });
  await u("redirect: error", async () => { try { return `status ${(await f(`${S}/moved`, { redirect: "error" })).status}`; } catch (e: Any) { return `${thrown(e)}; FetchError ${m.FetchError && e instanceof m.FetchError}`; } });
  await u("the body is a Node stream: on('data')", async () => { const r = await f(`${S}/big`); return new Promise((ok) => { let n = 0; r.body.on("data", (c: Uint8Array) => { n += c.length; }); r.body.on("end", () => ok(`${n} bytes`)); }); });
  await u("the body is a Node stream: pipe()", async () => { const { PassThrough } = await import("node:stream"); const r = await f(`${S}/big`); const p = r.body.pipe(new PassThrough()); let n = 0; for await (const c of p) n += c.length; return `${n} bytes`; });
  await u("the body with for await", async () => { let n = 0; for await (const c of (await f(`${S}/big`)).body) n += c.length; return `${n} bytes`; });
  await u("arrayBuffer()", async () => (await (await f(`${S}/big`)).arrayBuffer()).byteLength);
  await u("buffer()", async () => (await (await f(`${S}/big`)).buffer()).length);
  await u("headers.raw()", async () => { const h = (await f(`${RAW}/mixed`)).headers.raw(); return `x-made-up ${JSON.stringify(h["x-made-up"] ?? h["X-Made-UP"])}, set-cookie ${JSON.stringify(h["set-cookie"] ?? h["Set-Cookie"])}`; });
  await u("headers.get of a repeated one", async () => { const h = (await f(`${RAW}/mixed`)).headers; return `${h.get("x-made-up")} / ${h.get("set-cookie")}`; });
  await u("nothing answers", async () => { try { await f(`${S.replace("8789", "9")}/`); return "answered"; } catch (e: Any) { return `instanceof its FetchError ${e instanceof m.FetchError}, name ${e.name}, type ${e.type}, code ${e.code}`; } });
  await u("aborted", async () => { try { await f(`${S}/slow`, { signal: AbortSignal.timeout(50) }); return "answered"; } catch (e: Any) { return `timeout signal: instanceof its AbortError ${e instanceof m.AbortError}, name ${e.name}, type ${e.type}`; } });
  await u("aborted by a controller", async () => { const c = new AbortController(); setTimeout(() => c.abort(), 50); try { await f(`${S}/slow`, { signal: c.signal }); return "answered"; } catch (e: Any) { return `instanceof its AbortError ${e instanceof m.AbortError}, name ${e.name}, type ${e.type}`; } });
  await u("a body that is not JSON", async () => { try { await (await f(`${S}/bad-json`)).json(); return "read"; } catch (e: Any) { return `${e.name}, type ${e.type}`; } });
  await u("an address that is not one", async () => { try { await f("not an address"); return "answered"; } catch (e: Any) { return `${e.name} ${e instanceof TypeError}`; } });
  await u("option size, passed", async () => { try { return `read ${(await (await f(`${S}/big`, { size: 1000 })).text()).length}`; } catch (e: Any) { return `${e.name}, type ${e.type}`; } });
  await u("option timeout (version 2)", async () => { try { return `answered ${await (await f(`${S}/slow`, { timeout: 100 })).text()}`; } catch (e: Any) { return `${e.name}, type ${e.type}`; } });
  await u("option agent", async () => { let asked = 0; class Mine extends http.Agent { addRequest(...a: unknown[]) { asked++; return (http.Agent.prototype as Any).addRequest.apply(this, a); } } const r = await f(`${S}/json`, { agent: new Mine() }); return `${r.status}, the agent was asked ${asked > 0}`; });
  await u("isRedirect", () => `${(m.isRedirect ?? f.isRedirect)?.(302)} ${(m.isRedirect ?? f.isRedirect)?.(200)}`);
}
const shape = (m: Any) => `${typeof m}, default ${typeof m.default}, ${["fetch", "Headers", "Request", "Response", "FetchError", "AbortError", "isRedirect"].filter((k) => typeof m[k] === "function").join(" ")}`;
export default { async fetch(req: Request) {
  const path = new URL(req.url).pathname;
  if (path === "/v3") await calls("node-fetch", nodeFetchAll);
  if (path === "/v2") await calls("node-fetch 2", { default: nf2, ...(nf2 as Any), FetchError: (nf2 as Any).FetchError, AbortError: (nf2 as Any).AbortError, Request: (nf2 as Any).Request, Headers: (nf2 as Any).Headers });
  if (path === "/others") {
    const j = async (f: Any) => JSON.stringify(await (await f(`${S}/json`)).json());
    await t("import of node-fetch", async () => `${typeof nodeFetch}, ${await j(nodeFetch)}`);
    await t("import of cross-fetch", async () => `${typeof crossFetch}, ${await j(crossFetch)}, the named one ${await j(crossNamed)}, Headers ${new CrossHeaders({ a: "1" }).get("A")}`);
    await t("import of isomorphic-fetch", async () => `${typeof isomorphic}, ${await j(isomorphic)}`);
    await t("import of node-fetch-native", async () => `${typeof nativeAll.default}, ${await j(nativeAll.fetch)}`);
    for (const name of ["node-fetch", "cross-fetch", "isomorphic-fetch", "node-fetch-native"]) await t(`require() of ${name}`, async () => { const m = lib.ask(name); return `${shape(m)}; ${await j(typeof m === "function" ? m : (m.default ?? m.fetch))}`; });
    await t("require().default of cross-fetch", async () => j(lib.ask("cross-fetch").default));
    await t("the two polyfill entries, required", () => lib.polyfills());
    await t("inherits, required", () => lib.inherits());
    await t("chokidar, which asks for fsevents, loads", async () => typeof (await import("chokidar")).default.watch);
    await t("fetch is still the global after the polyfills", async () => j(globalThis.fetch));
  }
  return answer();
} };
