// Everything an app reaches: a made-up service behind one Unix socket per app. As a child process of its own
// (bun standin.ts <socket> <key> ...) or inside the supervisor. No network anywhere.
import { rmSync } from "node:fs";
export const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
// rows of 30 columns (whole numbers, short texts, a date, true or false), as a database answers them: 100 are about 77 kB in ADR 0413
const row = (i: number) => Object.fromEntries(Array.from({ length: 30 }, (_, c) => ["c" + c, c % 4 === 0 ? i * 31 + c : c % 4 === 1 ? `text ${i} of column ${c}, about forty characters` : c % 4 === 2 ? new Date(17e11 + i * 1e6).toISOString() : i % 2 === 0]));
const made = new Map<number, Uint8Array>();
function rows(kb: number) { let b = made.get(kb); if (!b) { const parts: string[] = []; let n = 0; for (let i = 0; n < kb * 1024; i++) { const s = JSON.stringify(row(i)); parts.push(s); n += s.length + 1; } made.set(kb, (b = new TextEncoder().encode("[" + parts.join(",") + "]"))); } return b; }
export const seen = { sockets: 0, first: 0 };
export function stand(socket: string, key?: string) {
  rmSync(socket, { force: true });
  return Bun.serve({ unix: socket, idleTimeout: 0, maxRequestBodySize: 2 ** 28, fetch: async (req: Request, srv: any) => {
    if (key && req.headers.get("x-key") !== key) return new Response("refused: no key", { status: 403 });
    const u = new URL(req.url), q = u.searchParams;
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") return srv.upgrade(req, { data: { echo: u.pathname === "/ws" } }) ? (undefined as never) : new Response("no", { status: 400 });
    if (u.pathname === "/rows") return new Response(rows(+q.get("kb")!), { headers: { "content-type": "application/json" } });
    if (u.pathname === "/wait") { await sleep(+q.get("ms")!); return new Response("ok"); }
    if (u.pathname === "/take") return new Response(String((await req.arrayBuffer()).byteLength));
    if (u.pathname === "/hello") return new Response("hello");
    if (u.pathname === "/drive/v3/files") return Response.json({ files: Array.from({ length: 100 }, (_, i) => ({ id: "f" + i, name: `Report ${i}` })) });
    return new Response("no such thing: " + u.pathname, { status: 404 });
  }, websocket: { idleTimeout: 0, maxPayloadLength: 2 ** 24, open() { seen.sockets++; }, message(ws: any, m: any) { seen.first++; if (ws.data.echo) ws.send(m); } } } as never);
}
if (import.meta.main) { const a = process.argv.slice(2); for (let i = 0; i < a.length; i += 2) stand(a[i], a[i + 1]); console.log("standing"); }
