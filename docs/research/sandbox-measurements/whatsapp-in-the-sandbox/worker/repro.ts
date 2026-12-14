// Runs three of the library's routines on made-up data, so the same file can be run in Bun and in workerd and
// the two answers compared. Nothing here opens a connection. The numbers and names are invented.
import { gaps, nativeUtf8Write } from "./shim";
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
// @ts-ignore the library's inner modules, by path
import { proto } from "../node_modules/zapo-js/dist/esm/proto.js";
// @ts-ignore
import { processHistorySyncNotification } from "../node_modules/zapo-js/dist/esm/client/persistence/history-sync.js";
// @ts-ignore
import { persistIncomingMailboxEntities } from "../node_modules/zapo-js/dist/esm/client/persistence/mailbox.js";
// @ts-ignore
import { WriteBehindPersistence } from "../node_modules/zapo-js/dist/esm/client/persistence/WriteBehindPersistence.js";
// @ts-ignore
import { WaAppStateCrypto } from "../node_modules/zapo-js/dist/esm/appstate/crypto/WaAppStateCrypto.js";
// @ts-ignore
import { APP_STATE_EMPTY_LT_HASH } from "../node_modules/zapo-js/dist/esm/appstate/constants.js";

// a fixed stream of bytes, the same in both runtimes
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
const bytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd() & 255; return b; };
const word = () => { let s = ""; const n = 3 + (rnd() % 8); for (let i = 0; i < n; i++) s += String.fromCharCode(97 + (rnd() % 26)); return s; };
const text = (words: number) => Array.from({ length: words }, word).join(" ");
const jid = (i: number) => `555000${String(1000 + i)}@s.whatsapp.net`;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 16);

const warnings: string[] = [];
const logger: any = { level: "debug", trace() {}, debug() {}, info() {}, warn: (m: string, c?: any) => warnings.push(m + " " + JSON.stringify(c ?? {})), error: (m: string, c?: any) => warnings.push("ERROR " + m + " " + JSON.stringify(c ?? {})), child() { return logger; } };
const noop = { upsert: async () => {}, upsertBatch: async () => {} };

async function ltHash() {
  const c = new WaAppStateCrypto();
  const out = await c.ltHashAdd(APP_STATE_EMPTY_LT_HASH, Array.from({ length: 300 }, () => bytes(32)));
  return `300 values added: ${sha(out)}`;
}

// the one call the two runtimes answer differently, with nothing of the library in it
async function utf8Write() {
  const { Buffer } = await import("node:buffer"); const out: string[] = [];
  for (const [offset, length] of [[0, undefined], [8, undefined], [8, 56]] as const) {
    const b = Buffer.alloc(64);
    try { const n = length === undefined ? nativeUtf8Write.call(b, "x".repeat(40), offset) : nativeUtf8Write.call(b, "x".repeat(40), offset, length); out.push(`utf8Write(40 characters, offset ${offset}${length === undefined ? "" : ", length " + length}) wrote ${n}`); } catch (e: any) { out.push(`utf8Write(40 characters, offset ${offset}${length === undefined ? "" : ", length " + length}) THREW ${String(e?.message ?? e).slice(0, 120)}`); }
  }
  out.push(`gaps the shim found at load: ${gaps.join(", ") || "none"}`);
  return out;
}

function notice(inline?: Uint8Array) {
  return { protocolMessage: { type: proto.Message.ProtocolMessage.Type.HISTORY_SYNC_NOTIFICATION, historySyncNotification: { fileSha256: bytes(32), fileLength: 46762, mediaKey: bytes(32), fileEncSha256: bytes(32), directPath: "/v/t62.7118-24/made-up-path-of-the-length-a-real-one-has?ccb=11-4&oh=01_made_up&oe=00000000&_nc_sid=000000", syncType: 5, chunkOrder: 1, originalMessageId: "3EB0MADEUP", oldestMsgInChunkTimestampSec: 1790000000, ...(inline ? { initialHistBootstrapInlinePayload: inline } : {}) } } };
}

async function mailbox() {
  const out: string[] = [];
  const wb = new WriteBehindPersistence({ messageStore: noop, threadStore: noop, contactStore: noop }, logger);
  const cases: [string, any][] = [
    ["a short text", { conversation: "hello" }],
    ["a text of 60 characters", { conversation: "y".repeat(60) }],
    ["a history notice, as built", notice()],
    ["a history notice, decoded from the wire", proto.Message.decode(proto.Message.encode(notice() as any).finish())],
    ["a history notice inside a device-sent wrapper, decoded", proto.Message.decode(proto.Message.encode({ deviceSentMessage: { destinationJid: jid(1), message: notice() } } as any).finish())],
  ];
  for (const [name, message] of cases) {
    const before = warnings.length;
    persistIncomingMailboxEntities({ logger, writeBehind: wb, messageSecretStore: { set: async () => {} }, persistAllSecrets: false, event: { key: { id: "3EB0MADEUP" + out.length, remoteJid: jid(1), fromMe: true }, rawNode: { attrs: {} }, timestampSeconds: 1790000000, message } } as any);
    out.push(`${name}: ${warnings.length === before ? "kept" : warnings.slice(before).join(" | ")}`);
  }
  await wb.flush(); await wb.destroy();
  return out;
}

function historyBlob(chats: number, each: number) {
  const conversations = Array.from({ length: chats }, (_, c) => ({
    id: jid(c), name: text(2), unreadCount: c % 3, pnJid: jid(c), lidJid: `9990000${1000 + c}@lid`, ephemeralExpiration: c % 4 === 0 ? 86400 : undefined, ephemeralSettingTimestamp: 1790000000, tcToken: bytes(16), tcTokenTimestamp: 1790000000,
    messages: Array.from({ length: each }, (_, m) => ({ msgOrderId: m + 1, message: { key: { remoteJid: jid(c), fromMe: m % 2 === 0, id: `3EB0${c}X${m}` }, messageTimestamp: 1790000000 + m, message: { conversation: text(20 + (rnd() % 60)) } } })),
  }));
  const plain = proto.HistorySync.encode({ syncType: 0, conversations, chunkOrder: 1, progress: 100, pushnames: Array.from({ length: chats }, (_, c) => ({ id: jid(c), pushname: text(2) })), phoneNumberToLidMappings: Array.from({ length: chats }, (_, c) => ({ pnJid: jid(c), lidJid: `9990000${1000 + c}@lid` })), nctSalt: bytes(32) } as any).finish();
  return { plain, packed: new Uint8Array(deflateSync(plain)) };
}

async function history(chats: number, each: number, real: boolean) {
  const { plain, packed } = historyBlob(chats, each);
  const wb = new WriteBehindPersistence({ messageStore: noop, threadStore: noop, contactStore: noop }, logger);
  let event: any = null; const t = Date.now(); const before = warnings.length;
  const deps: any = { logger, emitEvent: (_n: string, e: any) => (event = e), writeBehind: wb, meJid: jid(0), chunkId: "made-up", ...(real ? { onPrivacyTokens: async () => {}, onNctSalt: async () => {}, chatMetadataStore: { upsertChatMetadata: async () => {} } } : {}) };
  // as the library receives it: the notice decoded from the wire, with the packed history inside
  const received = proto.Message.decode(proto.Message.encode({ protocolMessage: { type: 5, historySyncNotification: { syncType: 0, chunkOrder: 1, initialHistBootstrapInlinePayload: packed } } } as any).finish());
  let outcome = "";
  try { await processHistorySyncNotification(deps, (received as any).protocolMessage.historySyncNotification); outcome = `done: ${event?.conversationsCount} chats, ${event?.messagesCount} messages`; } catch (e: any) { outcome = "THREW: " + String(e?.stack ?? e).slice(0, 400); }
  await wb.flush().catch(() => {}); await wb.destroy().catch(() => {});
  return `${chats} chats of ${each} messages (${(plain.length / 1024).toFixed(0)} kB, ${(packed.length / 1024).toFixed(0)} kB packed), ${real ? "with" : "without"} the optional hooks: ${outcome} in ${Date.now() - t} ms${warnings.length > before ? "; warnings: " + warnings.slice(before).join(" | ").slice(0, 400) : ""}`;
}

async function run() {
  const lines: string[] = [];
  const step = async (name: string, f: () => Promise<string | string[]>) => { try { const r = await f(); for (const l of [r].flat()) lines.push(`${name}: ${l}`); } catch (e: any) { lines.push(`${name}: THREW ${String(e?.stack ?? e).slice(0, 400)}`); } };
  await step("buffer", utf8Write);
  await step("lt-hash", ltHash);
  await step("mailbox", mailbox);
  await step("history", () => history(3, 5, false));
  await step("history", () => history(18, 0, true));
  await step("history", () => history(60, 120, true));
  return lines.join("\n") + "\n";
}

export default { async fetch(req: Request) { const u = new URL(req.url); if (u.pathname === "/hello") return new Response("hi"); return new Response(await run()); } };
