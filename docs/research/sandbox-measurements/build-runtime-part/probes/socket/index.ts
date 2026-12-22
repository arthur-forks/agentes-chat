// The socket `ctx.openSocket` returns, beside the same socket as the runtime gives it (`fetch` with an Upgrade header
// and nothing else) and the runtime's own constructor. Everything goes through a program that copies bytes.
import { PlatformError } from "@agenteschat/app";
import { answer, t, thrown } from "../t";
declare const __HAS_RUNTIME_PART__: boolean;
type Ctx = { openSocket: (url: string, init?: { headers?: Record<string, string>; protocols?: string[] }) => Promise<WebSocket> };
let AT = "ws://service.example/ws"; const MiB = 1024 * 1024, LIMIT = 8 * MiB;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const bare = async (protocols?: string[]) => { const r = (await fetch(AT.replace("ws:", "http:"), { headers: { upgrade: "websocket", ...(protocols ? { "sec-websocket-protocol": protocols.join(", ") } : {}) } })) as any; r.webSocket.accept(); return r.webSocket as WebSocket; };
const plain = (protocols?: string[]) => new Promise<WebSocket>((ok, no) => { const s = protocols ? new WebSocket(AT, protocols) : new WebSocket(AT); s.addEventListener("open", () => ok(s)); s.addEventListener("error", no); });
const withHeaders = (protocols?: string[]) => new Promise<WebSocket>((ok, no) => { const s = new (WebSocket as any)(AT, { headers: { "x-route": "7" }, ...(protocols ? { protocols } : {}) }); s.addEventListener("open", () => ok(s)); s.addEventListener("error", no); });
// the events of one socket's end, heard by a listener and by the on… property
async function ending(open: () => Promise<WebSocket>, act: (s: WebSocket) => void) {
  const s = await open(); const heard: string[] = []; const onprop: string[] = []; let unread = 0;
  s.addEventListener("message", () => { unread++; });
  s.addEventListener("error", () => heard.push("error")); s.addEventListener("close", (e) => heard.push(`close ${e.code}${e.reason ? " " + e.reason : ""}`));
  s.onerror = () => { onprop.push("error"); }; s.onclose = () => { onprop.push("close"); };
  await sleep(20); act(s); await sleep(120);
  return `${heard.join(" > ") || "nothing"} [on…: ${onprop.join(" > ") || "nothing"}]`;
}
async function tally(n: number, f: () => Promise<string>) { const all: Record<string, number> = {}; await Promise.all(Array.from({ length: n }, async () => { const r = await f(); all[r] = (all[r] ?? 0) + 1; })); return Object.entries(all).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v}x ${k}`).join("; "); }
// sends each message and says what each did, then whether the socket still works
async function sends(open: () => Promise<WebSocket>, messages: [string, unknown][]) {
  const s = await open(); const back: string[] = []; let closed = "";
  s.addEventListener("message", (e) => { if (!String(e.data).startsWith("{")) back.push(String(e.data)); }); s.addEventListener("close", (e) => { closed = `close ${e.code} ${e.reason}`.trim(); }); s.addEventListener("error", () => {});
  const did: string[] = [];
  for (const [name, m] of messages) { try { s.send(m as string); did.push(`${name}: sent`); } catch (e) { did.push(`${name}: ${thrown(e)}${e instanceof PlatformError ? " (PlatformError)" : ""}`); } }
  const sent = did.filter((d) => d.endsWith(": sent")).length;
  for (let i = 0; i < 300 && back.length < sent && !closed; i++) await sleep(10);
  await sleep(50); const state = s.readyState; try { s.close(1000); } catch { /* closed */ }
  return `${did.join("; ")}. ${back.length} of ${sent} arrived (${back.join(", ") || "none"}); ${closed || `still open, state ${state}`}`;
}
export default { async fetch(req: Request, ctx: Ctx) {
  const { pathname: path, search } = new URL(req.url); AT = search === "?direct" ? (path === "/broken" ? "ws://127.0.0.1:8788/ws-broken" : "ws://127.0.0.1:8789/ws") : "ws://service.example/ws"; const ours = (protocols?: string[]) => ctx.openSocket(AT, { headers: { "x-route": "7" }, protocols });
  const ways: [string, (p?: string[]) => Promise<WebSocket>][] = [["ctx.openSocket", ours], ["fetch alone", bare], ["new WebSocket(url)", plain], ...(__HAS_RUNTIME_PART__ ? [["new WebSocket(url, { headers })", withHeaders] as [string, typeof withHeaders]] : [])];
  if (path === "/protocol") for (const [name, open] of ways) {
    await t(`protocol, two offered: ${name}`, async () => { const s = await open(["v1.chat", "v2.chat"]); const r = `"${s.protocol}"`; s.close(); return r; });
    await t(`protocol, none offered: ${name}`, async () => { const s = await open(); const r = `"${s.protocol}"`; s.close(); return r; });
  }
  if (path === "/ending") for (const [name, open] of ways) for (const [what, act] of [
    ["the server closes with 4403", (s) => s.send("close 4403 host_removed")], ["closes and cuts at once", (s) => s.send("close-and-cut 1012 restarting")], ["closes, cuts 5 ms later", (s) => s.send("close-then-cut 1012 restarting")], ["20 messages, then closes with 1000", (s) => s.send("say-and-close 1000 done")],
    ["cut with no close", (s) => s.send("cut")], ["the app closes", (s) => s.close(1000, "mine")],
  ] as [string, (s: WebSocket) => void][]) await t(`${what}: ${name}`, () => tally(20, () => ending(open, act)));
  if (path === "/send") {
    const text = "a".repeat(LIMIT), bytes = new Uint8Array(LIMIT + 16);
    for (const [name, open] of ways) {
      await t(`exactly 8 MiB: ${name}`, () => sends(open, [["text of 8 MiB", text], ["bytes of 8 MiB", bytes.subarray(0, LIMIT)], ["after", "x".repeat(200)]]));
      await t(`one byte over, text: ${name}`, () => sends(open, [["before", "b".repeat(200)], ["text of 8 MiB + 1", text + "a"], ["after", "x".repeat(200)]]));
      await t(`one byte over, bytes: ${name}`, () => sends(open, [["before", "b".repeat(200)], ["Uint8Array", bytes.subarray(0, LIMIT + 1)], ["ArrayBuffer", bytes.slice(0, LIMIT + 1).buffer], ["DataView", new DataView(bytes.buffer, 0, LIMIT + 1)], ["after", "x".repeat(200)]]));
    }
    await t("text shorter than the limit, longer in bytes", () => sends(ours, [["é × 4 Mi (8 MiB)", "é".repeat(LIMIT / 2)], ["é × 4 Mi + 1", "é".repeat(LIMIT / 2 + 1)], ["😀 × 2 Mi (8 MiB)", "😀".repeat(LIMIT / 4)], ["😀 × 2 Mi + 1", "😀".repeat(LIMIT / 4 + 1)], ["after", "x".repeat(200)]]));
    await t("half a pair of surrogates, sent as three bytes each", () => sends(ours, [["\\ud800 × 2.6 Mi", "\ud800".repeat(Math.floor(LIMIT / 3))], ["\\ud800 × 2.8 Mi", "\ud800".repeat(Math.ceil(LIMIT / 3) + 1)], ["after", "x".repeat(200)]]));
    for (const [name, open] of ways) await t(`a text cut in the middle of an emoji: ${name}`, () => sends(open, [["200 + half an emoji", "x".repeat(200) + "😀".slice(0, 1)], ["after", "x".repeat(200)]]));
    for (const [name, open] of ways) await t(`a Blob: ${name}`, () => sends(open, [["Blob of 200", new Blob(["x".repeat(200)])], ["after", "x".repeat(200)]]));
    await t("a small view of a large buffer", () => sends(ours, [["200 bytes of 8 MiB + 16", bytes.subarray(8, 208)], ["after", "x".repeat(200)]]));
    await t("40 messages of 1 MiB, one over the limit in the middle", async () => { const s = await ours(); let back = 0; s.addEventListener("message", () => { back++; }); const part = "p".repeat(MiB); let threw = ""; for (let i = 0; i < 40; i++) { if (i === 20) try { s.send(text + "a"); } catch (e) { threw = thrown(e); } s.send(part); } for (let i = 0; i < 400 && back < 41; i++) await sleep(10); const r = `${back - 1} of 40 arrived, ${threw}, state ${s.readyState}`; s.close(); return r; });
    await t("over the limit on a socket already closed", async () => { const s = await ours(); s.close(1000); try { s.send(text + "a"); return "no throw"; } catch (e) { return thrown(e); } });
    await t("a small message on a socket already closed", async () => { const s = await ours(); s.close(1000); try { s.send("x"); return "no throw"; } catch (e) { return thrown(e); } });
    await t("the socket's own things", async () => { const s = await ours(); const r = `instanceof WebSocket ${s instanceof WebSocket}, bufferedAmount ${typeof s.bufferedAmount}, binaryType ${s.binaryType}, send.length ${s.send.length}, keys ${Object.keys(s).join(",") || "none"}`; s.close(); return r; });
  }
  // a service that breaks the protocol: a real failure, which must still be heard
  if (path === "/broken") for (const [name, open] of ways) await t(`a frame that is not one: ${name}`, () => tally(10, () => ending(open, () => {})));
  // what the check of the size costs: `n` messages over the limit in bytes, whose length alone does not tell
  if (path === "/cost") { const n = Number(search.slice(1)), s = await ours(), wide = "漢".repeat(LIMIT / 3 + 1), latin = "é".repeat(LIMIT / 2 + 1); let threw = 0; for (let i = 0; i < n; i++) try { s.send(i % 2 ? wide : latin); } catch { threw++; } await t(`${n} messages measured`, () => `${threw} refused`); s.close(); }
  if (path === "/late") {
    await t("listener added at once after the await", async () => { const s = await ours(); return new Promise((ok) => { s.addEventListener("message", (e) => ok("hears the service's first message")); setTimeout(() => ok("MISSED the service's first message"), 300); }); });
    await t("listener added after waiting on something else first", async () => { const s = await ours(); await sleep(50); return new Promise((ok) => { s.addEventListener("message", () => ok("hears it")); setTimeout(() => ok("MISSED the service's first message, and nothing said so"), 300); }); });
  }
  return answer();
} };
