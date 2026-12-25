/**
 * What the server is to a computer whose Visits move files (ADR 0411 §11): the address each part of one goes to, and the one
 * a file of the app's is fetched from once. It keeps what came.
 */
import type { VisitFileTo } from "@agenteschat/adapters/visits";

export const TOKEN = "agm_x";

export function serveFiles() {
  const came = new Map<string, Uint8Array[]>();
  const toFetch = new Map<string, Uint8Array | number>();
  /** Every request, as `METHOD /path`, and those without the computer's token. */
  const asked: string[] = [];
  const strangers: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname } = new URL(request.url);
      asked.push(`${request.method} ${pathname}`);
      if (request.headers.get("authorization") !== `Bearer ${TOKEN}`) strangers.push(pathname);
      const [, id = "", part] = pathname.match(/^\/api\/machines\/visit-files\/([^/]+)\/parts\/(\d+)$/) ?? [];
      const its = came.get(id);
      if (part && its) {
        its[Number(part) - 1] = await request.bytes();
        return new Response(null, { status: 204 });
      }
      const pull = pathname.match(/^\/api\/machines\/pulls\/([^/]+)$/)?.[1] ?? "";
      const file = toFetch.get(pull);
      toFetch.delete(pull);
      if (file === undefined) return Response.json({ error: { message: "none" } }, { status: 404 });
      return new Response(typeof file === "number" ? zeros(file) : (file as Uint8Array<ArrayBuffer>));
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    asked,
    strangers,
    /** The server waits for one: where the computer sends it. */
    waits(partSize = 1 << 20): VisitFileTo {
      const id = crypto.randomUUID();
      came.set(id, []);
      return { id, partSize };
    },
    whatCame: (id: string) => Buffer.concat(came.get(id) ?? []),
    partsOf: (id: string) => (came.get(id) ?? []).map(({ byteLength }) => byteLength),
    /** A file of the app's, as an `upload` names it. A number: so many zeros. */
    async offers(name: string, bytes: Uint8Array | number) {
      const pull = crypto.randomUUID();
      toFetch.set(pull, bytes);
      const hash = new Bun.CryptoHasher("sha256");
      if (typeof bytes === "number") for await (const piece of zeros(bytes)) hash.update(piece);
      else hash.update(bytes);
      const size = typeof bytes === "number" ? bytes : bytes.byteLength;
      return { pull, name, size, sha256: hash.digest("hex") };
    },
    stop: () => server.stop(true),
  };
}

/** So many zeros, a MiB at a time and never whole. */
export function zeros(size: number): ReadableStream<Uint8Array<ArrayBuffer>> {
  let left = size;
  return new ReadableStream({
    pull(to) {
      if (left <= 0) return to.close();
      const piece = Math.min(left, 1 << 20);
      left -= piece;
      to.enqueue(new Uint8Array(piece));
    },
  });
}
