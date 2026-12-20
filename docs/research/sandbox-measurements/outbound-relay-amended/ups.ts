// The three ways the relay can hold its side of a socket toward an outside service, behind one shape:
//   "global"  Bun's global WebSocket, as the earlier measurement used it. It has no option for a message's size.
//   "ws"      Bun's own "ws" module (built into Bun, framing native), with its maxPayload option.
//   "own"     the relay's own socket (ownsocket.ts): Bun.connect, the handshake and the frames by hand.
// Each dials the checked address with the Host header and the name in TLS, offers no compression, and never follows
// a redirect. Measurement code, not product code.
import WS from "ws";
import { dial as dialOwn, Refusal } from "./ownsocket.ts";

export type Way = "global" | "ws" | "own";
export type UpClose = { code: number; reason: string; clean: boolean; refused?: string; detail?: string };
export type Target = { address: string; port: number; host: string; path: string; headers: Record<string, string>; protocols: string[]; tls: { ca?: string; cert?: string; key?: string }; maxMessage: number };
export type Up = {
  way: Way; protocol: string;
  send(d: string | Uint8Array): void; buffered(): number; taken(): number | null;
  pause(): void; resume(): void; close(code?: number, reason?: string): void; cut(): void;
  onmessage: (d: string | Uint8Array | ArrayBuffer) => void; onclose: (e: UpClose) => void;
};
/** A refused opening, in the words of the decision: tls, status (with the number), protocol or no_answer. */
export class Refused extends Error {
  constructor(public reason: "tls" | "status" | "protocol" | "no_answer", public detail: string, public status?: number, public location?: string) { super(`${reason}: ${detail}`); }
}
const TIMEOUT = 8000;
const where = (t: Target) => `wss://${t.address.includes(":") ? `[${t.address}]` : t.address}:${t.port}${t.path}`;
const hostHeader = (t: Target) => (t.port === 443 ? t.host : `${t.host}:${t.port}`);
const sortOut = (m: string): Refused => {
  const status = Number(/(?:Expected 101 status code|Unexpected server response): (\d+)/.exec(m)?.[1] ?? 0);
  if (status) return new Refused("status", m, status);
  if (/protocol|extension|Sec-WebSocket|accept header|Upgrade|handshake response/i.test(m) && !/TLS|SSL|certificate/i.test(m)) return new Refused("protocol", m);
  if (/TLS|SSL|certificate|CERT|altname|self.signed|verify/i.test(m)) return new Refused("tls", m);
  return new Refused("no_answer", m);
};

function dialGlobal(t: Target): Promise<Up> {
  const ws = new WebSocket(where(t), { headers: { Host: hostHeader(t), ...t.headers }, tls: { servername: t.host, ...t.tls }, ...(t.protocols.length ? { protocols: t.protocols } : {}), perMessageDeflate: false } as never);
  ws.binaryType = "arraybuffer";
  const early: any[] = []; let closed: UpClose | null = null;
  const up: Up = {
    way: "global", protocol: "", send: (d) => ws.send(d), buffered: () => ws.bufferedAmount, taken: () => null,
    pause: () => (ws as any).pause(), resume: () => (ws as any).resume(),
    close(code, reason) { try { if (code === undefined) ws.close(); else ws.close(code, reason); } catch { try { ws.close(1000); } catch { (ws as any).terminate(); } } },
    cut: () => { try { (ws as any).terminate(); } catch { /* gone */ } },
    onmessage: (d) => early.push(d), onclose: (e) => { closed = e; },
  };
  return new Promise<Up>((ok, no) => {
    const timer = setTimeout(() => { try { (ws as any).terminate(); } catch { /* never opened */ } no(new Refused("no_answer", `no answer in ${TIMEOUT} ms`)); }, TIMEOUT);
    ws.onmessage = (e) => up.onmessage(e.data);
    ws.onerror = (e: any) => { clearTimeout(timer); no(sortOut(String(e?.message ?? "failed").replace(/^WebSocket connection to '[^']*' failed: /, ""))); };
    ws.onclose = (e) => { clearTimeout(timer); no(new Refused("no_answer", "closed during the handshake, code " + e.code)); up.onclose({ code: e.code, reason: e.reason, clean: e.wasClean }); };
    ws.onopen = () => { clearTimeout(timer); up.protocol = ws.protocol; ws.onerror = () => {}; ok(Object.assign(up, { early, closedEarly: () => closed })); };
  });
}

function dialWs(t: Target): Promise<Up> {
  const ws = new WS(where(t), t.protocols, { headers: { Host: hostHeader(t), ...t.headers }, servername: t.host, ...t.tls, perMessageDeflate: false, maxPayload: t.maxMessage, handshakeTimeout: TIMEOUT, followRedirects: false } as never);
  const early: any[] = []; let closed: UpClose | null = null; let refused: UpClose | null = null; let told = false;
  const tell = (e: UpClose) => { if (told) return; told = true; up.onclose(e); };
  const up: Up = {
    way: "ws", protocol: "", send: (d) => ws.send(d, { binary: typeof d !== "string" }), buffered: () => ws.bufferedAmount, taken: () => null,
    pause: () => ws.pause(), resume: () => ws.resume(),
    close(code, reason) { try { if (code === undefined) ws.close(); else ws.close(code, reason); } catch { try { ws.close(1000); } catch { ws.terminate(); } } },
    cut: () => { try { ws.terminate(); } catch { /* gone */ } },
    onmessage: (d) => early.push(d), onclose: (e) => { closed = e; },
  };
  return new Promise<Up>((ok, no) => {
    let open = false;
    ws.on("message", (data: Buffer, isBinary: boolean) => up.onmessage(isBinary ? data : data.toString()));
    ws.on("unexpected-response", (_req: any, res: any) => { no(new Refused("status", `status ${res.statusCode}`, res.statusCode, res.headers?.location)); try { ws.terminate(); } catch { /* gone */ } });
    // After the opening, an error is the module refusing what the service sent: the message's size, or a broken frame.
    ws.on("error", (e: any) => { if (!open) return no(sortOut(String(e?.message ?? e))); refused = { code: e?.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH" ? 1009 : 1002, reason: "", clean: false, refused: e?.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH" ? "message_too_big" : e?.code === "WS_ERR_INVALID_UTF8" ? "bad_text" : "protocol", detail: `${e?.code}: ${e?.message}` }; tell(refused); });
    ws.on("close", (code: number, reason: Buffer) => { no(new Refused("no_answer", "closed during the handshake, code " + code)); tell({ code, reason: reason.toString(), clean: code !== 1006 }); });
    ws.on("open", () => { open = true; up.protocol = ws.protocol; ok(Object.assign(up, { early, closedEarly: () => closed })); });
  });
}

async function dialMine(t: Target): Promise<Up> {
  const early: any[] = []; let closed: UpClose | null = null;
  const s = await dialOwn({ address: t.address, port: t.port, host: t.host, path: t.path, headers: t.headers, protocols: t.protocols, tls: t.tls, maxMessage: t.maxMessage, timeoutMs: TIMEOUT }, { message: (d) => up.onmessage(d), close: (e) => up.onclose(e) })
    .catch((e) => { throw e instanceof Refusal ? new Refused(e.reason, e.detail, e.status, e.location) : e; });
  const up: Up = {
    way: "own", protocol: s.protocol, send: (d) => s.send(d), buffered: () => s.buffered(), taken: () => s.taken(),
    pause: () => s.pause(), resume: () => s.resume(), close: (code, reason) => s.close(code, reason), cut: () => s.cut(),
    onmessage: (d) => early.push(typeof d === "string" ? d : Buffer.from(d as Uint8Array)), onclose: (e) => { closed = e; },
  };
  return Object.assign(up, { early, closedEarly: () => closed, own: s });
}
export const dial = (way: Way, t: Target): Promise<Up> => (way === "global" ? dialGlobal(t) : way === "ws" ? dialWs(t) : dialMine(t));
