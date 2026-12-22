// The runtime part as one module: whether an app, `ctx` and a package meet one copy of it, and what a refusal looks
// like in each place a call can be made from.
import http from "node:http";
import { PlatformError } from "@agenteschat/app";
import { mine } from "./agenteschat-runtime.js";
import { answer, S, t, thrown } from "../t";
import pkg from "./made-up-package.cjs";
const g = globalThis as any, ws = S.replace("http", "ws");
const kind = (e: any) => `instanceof PlatformError ${e instanceof PlatformError}, TypeError ${e instanceof TypeError}, Error ${e instanceof Error}; name ${e?.name}, code ${e?.code}, what ${e?.what}, retryable ${e?.retryable}`;
const caught = async (f: () => unknown) => { try { await f(); return "no throw"; } catch (e) { return kind(e); } };
export default { async fetch(_req: Request, ctx: { openSocket: (url: string, init?: object) => Promise<WebSocket> }) {
  await t("copies of the runtime part evaluated", () => String(g[Symbol.for("agenteschat.runtime.copies")] ?? 0));
  await t("the app's own file of the same name", () => mine);
  await t("which fixes acted", () => g[Symbol.for("agenteschat.fixes")] ?? "none");
  await t("ctx.openSocket, accepted", async () => { const s = await ctx.openSocket(`${ws}/ws`, { headers: { cookie: "route=7" }, protocols: ["v1.chat", "v2.chat"] }); return new Promise((ok) => { s.addEventListener("message", (e) => { ok(`instanceof WebSocket ${s instanceof WebSocket}, protocol "${s.protocol}", url ${s.url}, first message ${e.data}`); s.close(); }); }); });
  await t("a package's new WebSocket(url, { headers }), accepted", () => pkg.dial(`${ws}/ws`, { cookie: "route=8" }, ["v2.chat"]));
  await t("ctx.openSocket, refused", () => caught(() => ctx.openSocket(`${ws}/refused`)));
  await t("a package's new WebSocket(url, { headers }), refused", async () => `${await pkg.dial(`${ws}/refused`, { cookie: "x=1" })}; the event's error: ${kind(pkg.last)}`);
  await t("new WebSocket(url) with no headers, refused", () => new Promise((ok) => { const s = new WebSocket(`${ws}/refused`); const seen: string[] = []; s.addEventListener("error", (e: any) => seen.push(`error "${e.message}"`)); s.addEventListener("close", (e) => ok(seen.concat(`close ${e.code}`).join(" > "))); }));
  await t("fetch, refused", () => caught(() => fetch(`${S}/refused`)));
  await t("fetch, refused, a Request object", () => caught(() => fetch(new Request(`${S}/refused`, { method: "POST", body: "x" }))));
  await t("fetch kept by a package while it loaded, refused", () => caught(() => pkg.kept(`${S}/refused`)));
  await t("fetch, a text cut in the middle of an emoji", async () => Buffer.from((await (await fetch(`${S}/post`, { method: "POST", body: "x" + "😀".slice(0, 1) })).json() as any).body, "latin1").toString("hex"));
  await t("fetch, refused: the message", async () => { try { await fetch(`${S}/refused`); } catch (e: any) { return `"${e.message}" and as text "${e}"`; } });
  await t("fetch, the server's call to the service failed", () => fetch(`${S}/failed`).catch((e) => `${thrown(e)}; cause ${e.cause?.code}`));
  await t("fetch, nothing listens (the runtime's own failure)", () => fetch("http://127.0.0.1:9/").catch((e) => `${thrown(e)}; TypeError ${e instanceof TypeError}`));
  await t("fetch, aborted", () => fetch(`${S}/slow`, { signal: AbortSignal.timeout(50) }).catch((e) => thrown(e)));
  await t("fetch, an address that is not one", () => fetch("not an address").catch((e) => thrown(e)));
  await t("fetch, answered", async () => { const r = await fetch(`${S}/json`); return `${r.status} ${JSON.stringify(await r.json())}, instanceof Response ${r instanceof Response}`; });
  await t("fetch, its name, length and type", () => `${fetch.name} ${fetch.length} ${typeof fetch} ${Object.prototype.toString.call(fetch)}`);
  await t("fetch, called as another object's method", async () => { const api = { fetch }; return String((await api.fetch(`${S}/json`)).status); });
  await t("node:http, refused", () => new Promise((ok) => { http.get(`${S}/refused`, (r) => ok(`an answer, status ${r.statusCode}`)).on("error", (e) => ok("an error event: " + kind(e))); }));
  await t("node:http, the server's call to the service failed", () => new Promise((ok) => { http.get(`${S}/failed`, (r) => ok(`an answer, status ${r.statusCode}`)).on("error", (e) => ok("an error event: " + thrown(e))); }));
  await t("EventSource, refused", () => typeof g.EventSource !== "function" ? "no EventSource" : new Promise((ok) => { const es = new g.EventSource(`${S}/refused`); es.onerror = (e: any) => { ok(`an error event: ${e.message ?? e.error ?? "says nothing"}, state ${es.readyState}`); es.close(); }; }));
  return answer();
} };
