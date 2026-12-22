// Three packages whose way out is a raw socket or Node's own http, asked for one small thing each.
import http from "node:http";
import { answer, S, t, thrown } from "../../../probes/t";
export default { async fetch() {
  await t("ws, its client: new WebSocket(url, { headers })", async () => { const m: any = await import("ws"); const W = m.WebSocket ?? m.default; return new Promise((ok) => { let s: any; try { s = new W(`${S.replace("http", "ws")}/ws`, { headers: { cookie: "a=1" } }); } catch (e) { return ok("on construction: " + thrown(e)); } s.on("message", (d: unknown) => { ok("message " + d); s.close(); }); s.on("error", (e: unknown) => ok("error event: " + thrown(e))); s.on("unexpected-response", (_: unknown, r: any) => ok("unexpected-response " + r.statusCode)); }); });
  await t("undici, its fetch", async () => { const m = await import("undici"); return (await m.fetch(`${S}/json`)).text(); });
  await t("undici, request()", async () => { const m = await import("undici"); return (await m.request(`${S}/json`)).body.text(); });
  await t("got, over node:http", async () => { const { default: got } = await import("got"); return JSON.stringify(await got(`${S}/json`, { retry: { limit: 0 }, timeout: { request: 4000 } }).json()); });
  await t("node:http, a header given as a list, no body", () => new Promise((ok, no) => { http.request(`${S}/headers`, { headers: { "x-made-up": ["yes"] } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no).end(); }));
  await t("node:http, a header given as a list and a body", () => new Promise((ok, no) => { http.request(`${S}/post`, { method: "POST", headers: { "content-type": ["text/plain"] } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no).end("text"); }));
  await t("node:http, a header given as a list, write() and then end()", () => new Promise((ok, no) => { const q = http.request(`${S}/post`, { method: "POST", headers: { "content-type": ["text/plain"] } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no); q.write("text"); q.end(); }));
  await t("node:http, plain headers, write() and then end()", () => new Promise((ok, no) => { const q = http.request(`${S}/post`, { method: "POST", headers: { "content-type": "text/plain" } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no); q.write("text"); q.end(); }));
  await t("https.globalAgent", async () => { const https = (await import("node:https")).default; return `${typeof https.globalAgent}, ${typeof https.globalAgent?.constructor}; http.globalAgent ${typeof http.globalAgent}`; });
  await t("axios, its http adapter", async () => { const { default: axios } = await import("axios"); return JSON.stringify((await axios.get(`${S}/json`, { adapter: "http" })).data); });
  return answer();
} };
