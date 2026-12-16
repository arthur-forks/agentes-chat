// The calls behind the five gaps, and beside each the calls of a caller that never needed a fix. The same file is
// bundled with and without the fixes and run in workerd and in Node, and the answers are compared line by line.
// A line starting with "gap" is one of the five; every other line is a caller that should see no change.
// Everything it reaches is the stand-in on this computer.
import { Buffer } from "node:buffer";
import * as crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import * as importedFs from "node:fs";
import { openWebSocket, WebSocketRefused } from "@agenteschat/app/websocket";

declare const __WITH_UNKNOWN_BUILTIN__: boolean;
const STAND = "127.0.0.1:8787";
const lines: string[] = [];
const say = (e: any) => `THREW ${e?.name ?? e?.constructor?.name}${e?.code ? " " + e.code : ""}`;
const t = async (name: string, f: () => unknown) => { try { const r = await f(); lines.push(`${name} => ${typeof r === "string" ? r : JSON.stringify(r)}`); } catch (e: any) { lines.push(`${name} => ${say(e)}`); } };

// one socket's life as its caller sees it: what was made, each event, and what the server said it saw
function life(make: () => any, o: { say?: string | Uint8Array; listeners?: 1 | 2 } = {}) {
  return new Promise<string>((done) => {
    const ev: string[] = []; let ws: any; let finished = false; const end = () => { if (!finished) { finished = true; done(ev.join(" > ")); } };
    try { ws = make(); } catch (e: any) { return done(say(e)); }
    ev.push(`instanceof WebSocket ${ws instanceof WebSocket}, state ${ws.readyState}`);
    let messages = 0, second = 0;
    ws.addEventListener("open", () => { ev.push(`open, protocol ${JSON.stringify(ws.protocol ?? "")}`); if (o.say !== undefined) ws.send(o.say); });
    ws.addEventListener("message", (e: any) => { ev.push(`message ${typeof e.data === "string" ? e.data : "binary as " + e.data?.constructor?.name}`); if (++messages >= (o.say !== undefined ? 2 : 1)) ws.close(1000, "done"); });
    if (o.listeners === 2) ws.addEventListener("message", () => { second++; });
    ws.addEventListener("error", () => ev.push("error"));
    ws.addEventListener("close", (e: any) => { ev.push(`close ${e.code}, clean ${e.wasClean}${o.listeners === 2 ? `, the second listener heard ${second}` : ""}`); end(); });
    setTimeout(() => { ev.push("nothing more after 3 s"); end(); }, 3000);
  });
}
const echo = `ws://${STAND}/ws/echo`, refuse = `ws://${STAND}/ws/refuse`;
const keys = (r: any) => `${Object.keys(r ?? {}).sort().join("+")} of type ${r?.publicKey?.asymmetricKeyType ?? typeof r?.publicKey}`;

async function gaps() {
  await t("gap 1, import.meta.url", () => (typeof import.meta.url === "string" ? "a text, " + new URL(".", import.meta.url).protocol : String(import.meta.url)));
  await t("gap 2, promisify(generateKeyPair)('x25519')", async () => keys(await (promisify(crypto.generateKeyPair) as any)("x25519")));
  await t("gap 3, new WebSocket(url, { headers })", () => life(() => new (globalThis.WebSocket as any)(echo, { headers: { cookie: "route=7", "x-made-up": "yes" } })));
  await t("gap 4, buffer.utf8Write(text, 8)", () => (Buffer.alloc(64) as any).utf8Write("x".repeat(40), 8));
  await t("gap 5, require() of a built-in in a CommonJS package", async () => (await import("./lib.cjs")).heard());
}

async function callers() {
  const W = globalThis.WebSocket as any;
  // ---- 1. the module's address
  await t("url: new URL('data.json', import.meta.url)", () => new URL("data.json", import.meta.url).href.replace(/^file:\/\/.*\//, "file://…/"));
  await t("url: fileURLToPath(import.meta.url)", () => fileURLToPath(import.meta.url).replace(/^.*\//, "…/"));
  await t("url: createRequire(import.meta.url)('node:path').sep", () => createRequire(import.meta.url)("node:path").sep);
  await t("url: import.meta.dirname and import.meta.filename", () => `${typeof import.meta.dirname} and ${typeof import.meta.filename}`);

  // ---- 2. key pairs
  const gen = promisify(crypto.generateKeyPair) as any;
  await t("keys: promisified, ('x25519', {})", async () => keys(await gen("x25519", {})));
  await t("keys: promisified, ('ed25519', undefined)", async () => keys(await gen("ed25519", undefined)));
  await t("keys: promisified, ('ec', { namedCurve: 'P-256' })", async () => keys(await gen("ec", { namedCurve: "P-256" })));
  await t("keys: promisified, ('rsa', 1024 bits, as PEM)", async () => { const r = await gen("rsa", { modulusLength: 1024, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } }); return `${String(r.publicKey).split("\n")[0]} / ${String(r.privateKey).split("\n")[0]}`; });
  await t("keys: promisified, a made-up type", async () => keys(await gen("made-up")));
  await t("keys: promisified, ('rsa') with no size", async () => keys(await gen("rsa")));
  await t("keys: callback, ('x25519', {}, cb)", () => new Promise((ok, no) => (crypto.generateKeyPair as any)("x25519", {}, (e: any, pub: any, priv: any) => (e ? no(e) : ok(`${pub.type}+${priv.type}`)))));
  await t("keys: callback, ('x25519', cb)", () => new Promise((ok, no) => (crypto.generateKeyPair as any)("x25519", (e: any, pub: any, priv: any) => (e ? no(e) : ok(`${pub.type}+${priv.type}`)))));
  await t("keys: generateKeyPairSync('x25519')", () => keys(crypto.generateKeyPairSync("x25519")));

  // ---- 3. WebSocket
  await t("ws: the constructor", () => `${typeof WebSocket} named ${WebSocket.name}, OPEN ${WebSocket.OPEN}, prototype.constructor === WebSocket ${WebSocket.prototype.constructor === WebSocket}`);
  await t("ws: new WebSocket(url), echo of a text", () => life(() => new WebSocket(echo), { say: "hello" }));
  await t("ws: new WebSocket(url, 'chat')", () => life(() => new WebSocket(echo, "chat")));
  await t("ws: new WebSocket(url, ['a', 'chat'])", () => life(() => new WebSocket(echo, ["a", "chat"])));
  await t("ws: new WebSocket(url, [])", () => life(() => new WebSocket(echo, [])));
  await t("ws: new WebSocket(url, undefined)", () => life(() => new WebSocket(echo, undefined)));
  await t("ws: echo of bytes, binaryType left alone", () => life(() => new WebSocket(echo), { say: new Uint8Array([1, 2, 3]) }));
  await t("ws: echo of bytes, binaryType = 'arraybuffer'", () => life(() => { const ws = new WebSocket(echo); ws.binaryType = "arraybuffer"; return ws; }, { say: new Uint8Array([1, 2, 3]) }));
  await t("ws: two listeners for one event", () => life(() => new WebSocket(echo), { say: "hello", listeners: 2 }));
  await t("ws: the server refuses, no headers", () => life(() => new WebSocket(refuse)));
  await t("ws: an address that is not one", () => life(() => new WebSocket("not an address")));
  await t("ws: a protocol that is not a token", () => life(() => new WebSocket(echo, "not a token")));
  await t("ws: called without new", () => { W(echo); return "no throw"; });
  await t("ws: a subclass", () => { class Mine extends WebSocket { extra = 1; } const ws = new Mine(echo); const r = `instanceof Mine ${ws instanceof Mine}, instanceof WebSocket ${ws instanceof WebSocket}, constructor is Mine ${ws.constructor === Mine}`; ws.close(); return r; });
  await t("ws: a socket's constructor is the global", () => { const ws = new WebSocket(echo); const r = String(ws.constructor === WebSocket && Object.getPrototypeOf(ws) === WebSocket.prototype); ws.close(); return r; });
  await t("ws: an object that is no socket", () => String(({}) instanceof WebSocket) + " " + String(new EventTarget() instanceof WebSocket));
  await t("ws: Node's form, new WebSocket(url, {})", () => life(() => new W(echo, {})));
  await t("ws: Node's form, { protocols: ['chat'] }", () => life(() => new W(echo, { protocols: ["chat"] })));
  await t("ws: Node's form, { headers: {} }", () => life(() => new W(echo, { headers: {} })));
  await t("ws: Node's form, { headers }, echo of a text", () => life(() => new W(echo, { headers: { cookie: "route=7" } }), { say: "hello" }));
  await t("ws: Node's form, { headers, protocols }", () => life(() => new W(echo, { protocols: ["a", "chat"], headers: { cookie: "route=7" } })));
  await t("ws: Node's form, { headers }, two listeners", () => life(() => new W(echo, { headers: { cookie: "route=7" } }), { say: "hello", listeners: 2 }));
  await t("ws: Node's form, { headers }, bytes with binaryType = 'arraybuffer'", () => life(() => { const ws = new W(echo, { headers: { cookie: "route=7" } }); ws.binaryType = "arraybuffer"; return ws; }, { say: new Uint8Array([1, 2, 3]) }));
  await t("ws: Node's form, { headers }, the server refuses", () => life(() => new W(refuse, { headers: { cookie: "route=7" } })));
  await t("ws: Node's form, { headers }, an address that is not one", () => life(() => new W("not an address", { headers: { cookie: "route=7" } })));
  await t("ws: Node's form, { headers }, send before it is open", () => { const ws = new W(echo, { headers: { cookie: "route=7" } }); try { ws.send("early"); return "no throw"; } finally { ws.close(); } });
  await t("ws: Node's form, { headers }, onmessage set twice", () => new Promise<string>((done) => { const ws = new W(echo, { headers: { cookie: "route=7" } }); let first = 0, second = 0; ws.onmessage = () => first++; ws.onmessage = () => { second++; ws.close(); }; ws.onclose = () => done(`first ${first}, second ${second}`); ws.onerror = () => {}; setTimeout(() => done("nothing after 3 s"), 3000); }));

  // ---- 4. writes into a buffer
  const text = "héllo wörld, a text that is longer than forty bytes in UTF-8";
  for (const m of ["utf8Write", "latin1Write", "asciiWrite", "ucs2Write", "hexWrite", "base64Write", "base64urlWrite"]) {
    const s = m === "hexWrite" ? "6162636465666768" : m.startsWith("base64") ? "QUJDREVGR0hJSktM" : text;
    for (const args of [[s], [s, 0], [s, 8], [s, 8, 10], [s, 60], [s, 64], [s, 65], [s, -1], [s, 8, 100], [s, undefined, 4], [s, 8, undefined], [s, "8"], [s, 1.5]] as unknown[][])
      await t(`write: ${m}(${args.map((a, i) => (i ? JSON.stringify(a) ?? "undefined" : "text")).join(", ")})`, () => { const b = Buffer.alloc(64); const n = (b as any)[m](...args); return `${n}, ${crypto.createHash("sha1").update(b).digest("hex").slice(0, 8)}`; });
  }
  await t("write: utf8Write on a view of a larger buffer", () => { const whole = Buffer.alloc(64); const view = whole.subarray(16, 40); const n = (view as any).utf8Write(text, 4); return `${n}, ${crypto.createHash("sha1").update(whole).digest("hex").slice(0, 8)}`; });
  await t("write: utf8Write that would split a character", () => { const b = Buffer.alloc(8); const n = (b as any).utf8Write("ééééé", 1); return `${n}, ${b.toString("hex")}`; });
  await t("write: buffer.write(text, 8)", () => Buffer.alloc(64).write(text, 8));
  await t("write: buffer.write(text, 8, 'latin1')", () => Buffer.alloc(64).write(text, 8, "latin1"));
  await t("write: the method's name and length", () => `${(Buffer.prototype as any).utf8Write.name}, ${(Buffer.prototype as any).utf8Write.length}`);
  await t("write: a Uint8Array has no such method", () => typeof (new Uint8Array(8) as any).utf8Write);

  // ---- 5. require() of a built-in
  const lib: any = await import("./lib.cjs").catch((e) => ({ failed: say(e) + " " + String(e.message).slice(0, 60) }));
  await t("require: a class that extends a required built-in's class", () => lib.failed ?? lib.heard());
  await t("require: what comes back", () => lib.failed ?? lib.same() + String(lib.fs.readFileSync === importedFs.readFileSync));
  await t("require: a built-in that does not exist", async () => (__WITH_UNKNOWN_BUILTIN__ ? (await import("./unknown.cjs")).unknown() : "left out of this build"));
  await t("require: a built-in the runtime only stubs", () => lib.failed ?? lib.stub());
}

// the opener an app calls itself, beside the constructor that is written on it
async function opener() {
  await t("opener: opens with headers", async () => { const ws = await openWebSocket(echo, { headers: { cookie: "route=7" }, protocols: ["chat"] }); return new Promise<string>((done) => { ws.addEventListener("message", (e) => { done(`instanceof WebSocket ${ws instanceof WebSocket}, protocol ${JSON.stringify(ws.protocol)}, first message ${e.data}`); ws.close(); }); setTimeout(() => done("no message after 3 s"), 3000); }); });
  await t("opener: the server refuses", async () => { try { await openWebSocket(refuse, { headers: { cookie: "route=7" } }); return "opened"; } catch (e: any) { return `${e instanceof WebSocketRefused ? "WebSocketRefused" : say(e)}, status ${e.status}`; } });
  await t("opener: nothing listens there", async () => { try { await openWebSocket("ws://127.0.0.1:9/ws", {}); return "opened"; } catch (e: any) { return `${e instanceof WebSocketRefused ? "WebSocketRefused" : say(e)}, status ${e.status}`; } });
  await t("constructor, the server refuses: what its caller can learn", () => new Promise<string>((done) => { const ws = new (globalThis.WebSocket as any)(refuse, { headers: { cookie: "route=7" } }); ws.addEventListener("error", (e: any) => done(`an error event, status ${e.error?.status ?? e.status ?? "not given"}`)); setTimeout(() => done("nothing after 3 s"), 3000); }));
}

export default { async fetch(req: Request) {
  const path = new URL(req.url).pathname; lines.length = 0;
  // which fixes changed anything in this runtime, as each fix wrote it down while the bundle loaded
  if (path === "/acted") return Response.json((globalThis as any)[Symbol.for("agenteschat.fixes")] ?? {});
  if (path === "/gaps") await gaps(); else if (path === "/opener") await opener(); else await callers();
  lines.push(`which fixes acted => ${JSON.stringify((globalThis as any)[Symbol.for("agenteschat.fixes")] ?? "no record")}`);
  return new Response(lines.join("\n") + "\n");
} };
