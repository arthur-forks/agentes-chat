// ../guards-together/standin.ts with two things added: /blob, plain bytes as a file would come, and /listen, the socket a
// Listener keeps open, by which the server knows when one is there. The rest is the same: everything an app reaches, made up, behind one
// Unix socket per app, inside the supervisor's process. A statement takes DB_MS (5) of the database's time. No network anywhere.
import { existsSync, rmSync, writeFileSync } from "node:fs";
import type { Gate } from "./gate";
const sleep = (n: number) => new Promise((r) => setTimeout(r, n)), DB_MS = 5;
// rows of 30 columns (whole numbers, short texts, a date, true or false), as a database answers them: 100 are about 77 kB
const row = (i: number) => Object.fromEntries(Array.from({ length: 30 }, (_, c) => ["c" + c, c % 4 === 0 ? i * 31 + c : c % 4 === 1 ? `text ${i} of column ${c}, about forty characters` : c % 4 === 2 ? new Date(17e11 + i * 1e6).toISOString() : i % 2 === 0]));
const made = new Map<number, Uint8Array>();
function rows(kb: number) { let b = made.get(kb); if (!b) { const parts: string[] = []; let n = 0; for (let i = 0; n < kb * 1024; i++) { const s = JSON.stringify(row(i)); parts.push(s); n += s.length + 1; } made.set(kb, (b = new TextEncoder().encode("[" + parts.join(",") + "]"))); } return b; }
// on the machine's disk where there is one (the build's), so that it is not counted as the container's memory; else in /tmp
const AT = existsSync("/disk") ? "/disk/blob" : "/tmp/blob"; export const file = (kb: number) => { if (!existsSync(AT)) writeFileSync(AT, new Uint8Array(16 * 2 ** 20).map((_, i) => (i * 7) % 251)); return Bun.file(AT).slice(0, kb * 1024); };
export function stand(socket: string, key: string | null, gate?: Gate, listener?: (open: boolean) => void) {
  rmSync(socket, { force: true });
  return Bun.serve({ unix: socket, idleTimeout: 0, maxRequestBodySize: 2 ** 28, fetch: async (req: Request, srv: any) => {
    if (key && req.headers.get("x-key") !== key) return new Response("refused: no key", { status: 403 });
    const u = new URL(req.url), q = u.searchParams;
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") return srv.upgrade(req, { data: { echo: u.pathname === "/ws", listen: u.pathname === "/listen" } }) ? (undefined as never) : new Response("no", { status: 400 });
    if (u.pathname === "/rows") {
      const run = async () => { await sleep(DB_MS); return rows(+q.get("kb")!); }, b = gate ? await gate.statement(req.headers.get("x-call") ?? "", run) : await run();
      return b ? new Response(b as never, { headers: { "content-type": "application/json" } }) : new Response("limit_reached", { status: 429 });
    }
    if (u.pathname === "/blob") return new Response(file(+q.get("kb")!) as never);
    if (u.pathname === "/wait") { await sleep(+q.get("ms")!); return new Response("ok"); }
    if (u.pathname === "/take") return new Response(String((await req.arrayBuffer()).byteLength));
    if (u.pathname === "/hello") return new Response("hello");
    if (u.pathname === "/drive/v3/files") return Response.json({ files: Array.from({ length: 100 }, (_, i) => ({ id: "f" + i, name: `Report ${i}` })) });
    return new Response("no such thing: " + u.pathname, { status: 404 });
  }, websocket: { idleTimeout: 0, maxPayloadLength: 2 ** 24, open(ws: any) { if (ws.data.listen) listener?.(true); }, close(ws: any) { if (ws.data.listen) listener?.(false); }, message(ws: any, m: any) { if (ws.data.echo) ws.send(m); } } } as never);
}
