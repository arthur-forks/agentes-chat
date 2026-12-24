/**
 * What stands outside the server in the test of an app's files (files.test.ts): a bucket that keeps its objects on the
 * disk, and a service that gives a large file, breaks one off, and takes what it is sent. It holds none of them whole.
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const MB = 2 ** 20;

/** The same bytes each time, and no megabyte like another. */
export function sourceOf(size: number, breaksAt = Number.POSITIVE_INFINITY): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(stream) {
      if (at >= breaksAt) return stream.error(new Error("the service broke off"));
      if (at === size) return stream.close();
      const piece = new Uint8Array(Math.min(MB, size - at)).fill((at / MB) % 251);
      new DataView(piece.buffer).setUint32(0, at / MB);
      at += piece.length;
      stream.enqueue(piece);
    },
  });
}

if (import.meta.main) {
  const root = process.argv[2] as string;
  const fileOf = (key: string) => join(root, encodeURIComponent(key));
  const uploads = new Map<string, Map<number, number>>();
  let sent = { size: 0, times: 0, hash: new Bun.CryptoHasher("sha256") };

  const bucket = async (req: Request, url: URL): Promise<Response> => {
    const key = url.pathname;
    const id = url.searchParams.get("uploadId");
    const number = Number(url.searchParams.get("partNumber"));
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      const id = crypto.randomUUID();
      uploads.set(id, new Map());
      return new Response(`<UploadId>${id}</UploadId>`);
    }
    if (id) {
      const parts = uploads.get(id);
      if (!parts) return new Response("<Error><Code>NoSuchUpload</Code></Error>", { status: 404 });
      const partOf = (n: number) => fileOf(`${id}-${n}`);
      if (req.method === "PUT") {
        parts.set(number, await Bun.write(partOf(number), new Response(req.body)));
        return new Response(null);
      }
      if (req.method === "GET")
        return new Response(
          [...parts].map(([n, size]) => `<Part><PartNumber>${n}</PartNumber><Size>${size}</Size></Part>`).join(""),
        );
      if (req.method === "POST") {
        const whole = Bun.file(fileOf(key)).writer();
        for (const n of [...parts.keys()].sort((a, b) => a - b)) {
          for await (const piece of Bun.file(partOf(n)).stream()) {
            whole.write(piece);
            await whole.flush();
          }
        }
        await whole.end();
      }
      for (const n of parts.keys()) rmSync(partOf(n), { force: true });
      uploads.delete(id);
      return new Response(null);
    }
    const file = Bun.file(fileOf(key));
    if (req.method === "PUT") {
      await Bun.write(file, new Response(req.body));
      return new Response(null);
    }
    if (req.method === "DELETE") {
      rmSync(fileOf(key), { force: true });
      return new Response(null, { status: 204 });
    }
    if (!(await file.exists())) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get("range") ?? "") ?? [];
    return end ? new Response(file.slice(Number(start), Number(end) + 1), { status: 206 }) : new Response(file);
  };

  mkdirSync(root, { recursive: true });
  Bun.serve({
    port: 9000,
    idleTimeout: 0,
    maxRequestBodySize: 2 ** 31,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.startsWith("/bucket/")) return bucket(req, url);
      if (url.pathname === "/source") {
        const size = Number(url.searchParams.get("mb")) * MB;
        // Told as a real service tells it, so that a file that breaks off was known to be longer.
        return new Response(sourceOf(size), { headers: { "content-length": String(size) } });
      }
      if (url.pathname === "/breaks") return new Response(sourceOf(64 * MB, 32 * MB));
      if (url.pathname === "/take") {
        for await (const piece of req.body ?? []) {
          sent.hash.update(piece);
          sent.size += piece.length;
        }
        sent.times++;
        return new Response("taken");
      }
      if (url.pathname === "/taken") {
        const { size, times, hash } = sent;
        sent = { size: 0, times: 0, hash: new Bun.CryptoHasher("sha256") };
        return Response.json({ size, times, sha256: hash.digest("hex") });
      }
      return new Response("up");
    },
  });
}
