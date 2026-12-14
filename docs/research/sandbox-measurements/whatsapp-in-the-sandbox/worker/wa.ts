// The app's own code around the library: what it reports and what it does when asked.
// It reports sizes, kinds and timings. The text of a message is reported only for the account's own chat
// ("Message yourself"), and only to the page of the person at the computer.
import { unwrapMessage } from "zapo-js";
import { gaps, NativeWebSocket } from "./shim";
type Report = (name: string, data?: object) => void;
const user = (jid?: string | null) => (jid ?? "").split("@")[0].split(":")[0];
const short = (e: unknown) => String((e as Error)?.stack ?? e).slice(0, 500);

export async function wire({ store, report, WaClient }: { store: any; report: Report; WaClient: any }) {
  let client: any = null; let me = "", meLid = ""; let reconnects = 0; let leaving = false; let seenGaps = 0;
  const counts = { messages: 0, texts: 0, pictures: 0, others: 0, history: 0, receipts: 0 };
  const tellGaps = () => { for (; seenGaps < gaps.length; seenGaps++) report("gap", { text: gaps[seenGaps] === "ws-headers" ? "the library opened a WebSocket with request headers (its routing cookie): workerd's WebSocket takes none, so the shim opened it with fetch and an Upgrade header" : gaps[seenGaps] === "utf8write" ? "workerd's buffer.utf8Write(text, offset) throws without a length: the shim passes the length Node would use, or no text of 40 characters or more could be encoded" : gaps[seenGaps] }); };
  const why = (c: any) => { if (!c || typeof c !== "object") return ""; const parts: string[] = []; for (const k of ["message", "collection", "version", "syncType", "chunkOrder", "domain", "attempt", "pendingKeys", "reason", "code"]) if (c[k] !== undefined) parts.push(`${k}=${String(c[k]).replace(/\S+@\S+/g, "(address)").slice(0, 200)}`); return parts.length ? " [" + parts.join(", ") + "]" : ""; };
  const logger: any = { level: "warn", trace() {}, debug() {}, info() {}, warn: (m: string, c?: any) => report("log", { level: "warning", text: (String(m) + why(c)).slice(0, 400) }), error: (m: string, c?: any) => report("log", { level: "error", text: (String(m) + (c?.message ? ": " + c.message : c?.error ? ": " + String(c.error?.message ?? c.error) : "")).slice(0, 300) }), child() { return logger; } };
  const setMe = (c: any) => { me = user(c?.meJid); meLid = user(c?.meLid); };
  const isOwnChat = (jid: string) => { const u = user(jid); return !!u && (u === me || u === meLid); };
  const creds = await store.session("default").auth.load();
  setMe(creds);

  function build() {
    client = new WaClient({ store, sessionId: "default", deviceOsDisplayName: "App sandbox test", deviceOsVersion: "1.0", linkPreview: { enabled: false } }, logger);
    client.on("auth_qr", (e: any) => report("qr", { qr: e.qr, ttlMs: e.ttlMs }));
    client.on("auth_pairing_code", (e: any) => report("code", { code: e.code }));
    client.on("auth_pairing_required", (e: any) => report("log", { level: "note", text: "the pairing code must be asked for again" + (e.forceManual ? " (by hand)" : "") }));
    client.on("auth_paired", (e: any) => { setMe(e.credentials); report("paired", {}); });
    client.on("connection", (e: any) => {
      tellGaps();
      report("link", { state: e.status === "open" ? "open" : "closed", detail: `${e.reason}${e.code ? ", code " + e.code : ""}${e.isLogout ? ", logged out" : ""}${e.isNewLogin ? ", a new login" : ""}` });
      if (e.status === "open") { reconnects = 0; setMe(client.getCredentials()); }
      // The library reconnects a dropped socket by itself, but after a close it has told of, connecting again is the app's.
      if (e.status === "close" && !e.isLogout && !leaving && e.reason !== "client_disconnected" && reconnects < 5) { const wait = 2000 * 2 ** reconnects++; report("log", { level: "note", text: `the app connects again in ${wait / 1000} s (try ${reconnects})` }); setTimeout(() => { client.connect().catch((err: unknown) => report("link", { state: "connect failed", detail: short(err).slice(0, 160) })); }, wait); }
    });
    client.on("history_sync_chunk", (e: any) => { counts.history++; report("history", { messages: e.messagesCount, chats: e.conversationsCount, detail: `batch of type ${e.syncType}: ${e.messagesCount} messages, ${e.conversationsCount} chats${e.progress != null ? ", progress " + e.progress : ""}` }); });
    client.on("offline_resume", (e: any) => report("log", { level: "note", text: `catching up on what arrived while away: ${e.status}, ${e.remainingStanzas ?? "?"} of ${e.totalStanzas ?? "?"} left` }));
    client.on("stream_failure", (e: any) => report("log", { level: "error", text: `stream failure ${e.failureReason ?? ""} ${e.failureCode ?? ""} ${e.failureMessage ?? ""}` }));
    client.on("debug_client_error", (e: any) => report("log", { level: "error", text: "client error: " + short(e.error).slice(0, 300) }));
    client.on("receipt", () => { counts.receipts++; });
    client.on("message", async (event: any) => {
      counts.messages++;
      try {
        const m: any = unwrapMessage(event.message) ?? event.message ?? {}; const own = isOwnChat(event.key.remoteJid); const fromMe = !!event.key.fromMe;
        const text = m.conversation ?? m.extendedTextMessage?.text;
        const where = own ? "in your own chat" : "in another chat, not shown";
        if (typeof text === "string") { counts.texts++; report("message", { kind: "text", fromMe, size: text.length, text: own ? text.slice(0, 200) : undefined, detail: where + (event.offline ? ", sent while away" : "") }); return; }
        if (m.imageMessage) {
          counts.pictures++; const im = m.imageMessage;
          if (!own) { report("message", { kind: "picture", fromMe, size: Number(im.fileLength ?? 0), detail: where + ", not downloaded" }); return; }
          const at = Date.now(); const bytes: Uint8Array = await client.message.downloadBytes(event, { maxBytes: 64 * 1024 * 1024 });
          const sig = bytes[0] === 0xff && bytes[1] === 0xd8 ? "a JPEG" : bytes[0] === 0x89 && bytes[1] === 0x50 ? "a PNG" : "neither JPEG nor PNG";
          report("message", { kind: "picture", fromMe, size: bytes.length, detail: `downloaded and decrypted in ${Date.now() - at} ms, ${im.mimetype}, ${im.width}x${im.height}, reads as ${sig}, its thumbnail is ${im.jpegThumbnail?.length ?? 0} bytes, ${where}` });
          return;
        }
        counts.others++; const kind = Object.keys(m).find((k) => m[k] != null && k !== "messageContextInfo") ?? "empty";
        report("message", { kind, fromMe, size: 0, detail: where });
      } catch (e) { report("gap", { text: "handling a received message failed: " + short(e) }); }
    });
  }

  report("ready", { registered: !!creds?.meJid, detail: creds?.meJid ? "credentials are in the store" : "no credentials in the store" });
  return {
    async connect({ phone }: { phone?: string }) {
      if (!client) build();
      const firstQr = new Promise<void>((ok) => client.once("auth_qr", () => ok()));
      const done = client.connect().then(() => "ok", (e: unknown) => "failed: " + short(e));
      const r = await Promise.race([done, new Promise<string>((ok) => setTimeout(() => ok("still connecting"), 20_000))]);
      tellGaps();
      if (r.startsWith("failed")) throw new Error(r);
      if (phone) { await Promise.race([firstQr, new Promise((ok) => setTimeout(ok, 4000))]); await client.auth.requestPairingCode(phone); }
      return { handshake: r };
    },
    async "send-text"({ to, text }: { to: string; text: string }) {
      const r = await client.message.send(to || me, text);
      return { detail: `${r.attempts} attempt${r.attempts === 1 ? "" : "s"}` };
    },
    async "send-image"({ to, bytes, caption }: { to: string; bytes: Uint8Array; caption: string }) {
      const r = await client.message.send(to || me, { type: "image", media: bytes, mimetype: "image/jpeg", caption });
      let host = ""; try { host = new URL(r.upload?.url ?? "").host; } catch { /* no url */ }
      return { detail: `${r.attempts} attempt${r.attempts === 1 ? "" : "s"}, uploaded to ${host || "?"}, no thumbnail and no dimensions were made` };
    },
    async logout() {
      leaving = true; const closed = new Promise<string>((ok) => client.on("connection", (e: any) => { if (e.status === "close") ok(e.isLogout ? "closed as logged out" : "closed, " + e.reason); }));
      await client.logout();
      return { detail: await Promise.race([closed, new Promise<string>((ok) => setTimeout(() => ok("no close seen in 15 s"), 15_000))]) };
    },
    async disconnect() { leaving = true; await client?.disconnect(); return {}; },
    async stats() { return { counts, gaps, state: client?.getState?.() }; },
    // Only for the plumbing test: the header WebSocket of the shim against a local echo server.
    async selftest({ host }: { host: string }) {
      const out: string[] = [];
      const echo = (ws: any, label: string) => new Promise<void>((ok) => { ws.binaryType = "arraybuffer"; const got: string[] = []; ws.onopen = () => { ws.send(new Uint8Array([9, 9, 9]).buffer); }; ws.onmessage = (e: any) => { got.push(typeof e.data === "string" ? e.data : "binary " + e.data.byteLength); ws.close(1000, "done"); }; ws.onerror = (e: any) => { out.push(`${label}: error ${e?.message ?? ""}`); ok(); }; ws.onclose = (e: any) => { out.push(`${label}: got ${got.join(",") || "nothing"}, closed ${e.code}`); ok(); }; setTimeout(ok, 4000); });
      await echo(new (globalThis as any).WebSocket(`ws://${host}/ws`, { protocols: undefined, headers: { Cookie: "sticky_routing=test" } }), "with headers");
      out.push("cookie the far side saw: " + await fetch(`http://${host}/last-cookie`).then((r) => r.text()));
      await echo(new (globalThis as any).WebSocket(`ws://${host}/ws`, { protocols: undefined, headers: {} }), "empty headers");
      await echo(new (globalThis as any).WebSocket(`ws://${host}/ws`), "plain");
      const pk = store.session("default").preKey; let made = 0;
      const keys = await pk.getOrGenPreKeys(5, (keyId: number) => { made++; return { keyId, keyPair: { pubKey: new Uint8Array(32).fill(keyId), privKey: new Uint8Array(32).fill(100 + keyId) }, uploaded: false }; });
      const again = await pk.getOrGenPreKeys(5, () => { throw new Error("asked to make a key it already has"); });
      out.push(`pre-keys through the store: asked 5, the generator ran ${made} times here, got ids ${keys.map((k: any) => k.keyId).join(",")}, key bytes ${keys[0].keyPair.pubKey instanceof Uint8Array ? "are bytes" : "are NOT bytes"} (${keys[0].keyPair.pubKey.length}), asked again got ${again.map((k: any) => k.keyId).join(",")}`);
      await pk.clear();
      return { out };
    },
  };
}
