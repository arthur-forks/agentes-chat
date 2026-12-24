/**
 * `ctx.files`: an app's files as the server hears of them (ADR 0415 §3). A file goes in parts, each a request of its own,
 * and is the file at its path only once `end` says that its source ended well: one that broke off never says so.
 */
import { PLATFORM_URL } from "./sql";
import type { AppFiles, FileBody, FileRef, FileStream, ShownFile } from "./types";

/** Says on an answer that it is the platform's word on what was asked, and no service's. */
const WRONG = "x-file-error";

export async function answered(response: Response): Promise<Response> {
  if (!response.headers.has(WRONG)) return response;
  const { missing, why } = (await response.json()) as { missing?: string; why?: string };
  if (missing === undefined) throw new TypeError(why);
  // As Node says it of a file of its own.
  throw Object.assign(new Error(`ENOENT: no file at ${JSON.stringify(missing)}`), { code: "ENOENT", path: missing });
}
const post = async (what: string, body: unknown, more?: RequestInit): Promise<Response> =>
  answered(await fetch(`${PLATFORM_URL}/files/${what}`, { method: "POST", body: JSON.stringify(body), ...more }));
const ask = async <T>(what: string, body: unknown): Promise<T> => (await post(what, body)).json() as Promise<T>;

const nothing = () => new ReadableStream<Uint8Array>({ start: (stream) => stream.close() });

/** `isWhole`: it may be read at once. Else the server is asked to, and says no in its own words. */
export function fileStream(body: ReadableStream<Uint8Array> | null, isWhole: () => Promise<unknown>): FileStream {
  const stream = body ?? nothing();
  const whole = async () => {
    await isWhole().catch((error) => {
      stream.cancel(error).catch(() => {});
      throw error;
    });
    return new Response(stream);
  };
  return Object.assign(stream, {
    bytes: async () => new Uint8Array(await (await whole()).arrayBuffer()),
    text: async () => (await whole()).text(),
  });
}

/** What a body is: how large, where that is known before its last byte, and its pieces in order, null after the last. */
interface Source {
  size: number | null;
  type: string | null;
  next: () => Promise<Uint8Array | null>;
  leave: (why: unknown) => void;
}

function sourceOf(body: Exclude<FileBody, { file: string }>): Source {
  if (typeof body === "string") return ofBytes(new TextEncoder().encode(body));
  if (body instanceof ArrayBuffer) return ofBytes(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) return ofBytes(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  if (body instanceof Blob) return ofStream(body.stream(), body.size, body.type || null);
  if (body instanceof Response) {
    if (!body.body) return ofBytes(new Uint8Array(), body.headers.get("content-type"));
    // Of what came packed, it is the length before it was opened.
    const length = body.headers.has("content-encoding") ? null : body.headers.get("content-length");
    return ofStream(body.body, /^\d+$/.test(length ?? "") ? Number(length) : null, body.headers.get("content-type"));
  }
  if (body instanceof ReadableStream) return ofStream(body, null, null);
  throw new TypeError(
    "files.write takes a text, bytes, a stream, a Response, or { file } with the path of another file",
  );
}
function ofBytes(bytes: Uint8Array, type: string | null = null): Source {
  let left: Uint8Array | null = bytes.byteLength > 0 ? bytes : null;
  const next = async () => {
    const all = left;
    left = null;
    return all;
  };
  return { size: bytes.byteLength, type, next, leave: () => {} };
}
function ofStream(stream: ReadableStream<Uint8Array>, size: number | null, type: string | null): Source {
  const reader = stream.getReader();
  const next = async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return null;
      if (!(value instanceof Uint8Array)) throw new TypeError("a file's stream gives bytes, as Uint8Array");
      if (value.byteLength > 0) return value;
    }
  };
  return { size, type, next, leave: (why) => void reader.cancel(why).catch(() => {}) };
}

async function writeFrom(path: string, source: Source, nth: number | undefined): Promise<FileRef> {
  const { size, type, next, leave } = source;
  const begun = await ask<{ done: FileRef } | { write: string; partBytes: number }>("write", { path, size, type, nth });
  if ("done" in begun) {
    leave("it was written before");
    return begun.done;
  }
  const { write, partBytes } = begun;
  let sent = 0;
  /** Why the source broke off, which is what the code is to hear, and not that a request did. */
  let broke: { error: unknown } | null = null;
  const from = () =>
    next().catch((error) => {
      broke = { error };
      throw error;
    });
  try {
    let piece = await from();
    while (piece) {
      let room = partBytes;
      const at = sent;
      const body = new ReadableStream<Uint8Array>({
        async pull(stream) {
          if (!piece || room === 0) return stream.close();
          const some = piece.subarray(0, room);
          room -= some.byteLength;
          sent += some.byteLength;
          stream.enqueue(some);
          piece = some.byteLength < piece.byteLength ? piece.subarray(some.byteLength) : await from();
        },
      });
      const part = { method: "PUT", body, duplex: "half" as const };
      const response = await answered(await fetch(`${PLATFORM_URL}/files/part?write=${write}&at=${at}`, part));
      if ((await response.json()) !== sent - at) throw new Error("a part of the file didn't arrive whole");
    }
    return await ask<FileRef>("end", { write, size: sent });
  } catch (error) {
    leave(error);
    // Its room is given back at once: without this it is as the call ends.
    await ask("cancel", { write }).catch(() => {});
    throw (broke as { error: unknown } | null)?.error ?? error;
  }
}

/** One file, or several, each shown or null. */
export function showing(all: (which: string[]) => Promise<(ShownFile | null)[]>): AppFiles["show"] {
  const show = async (which: string | readonly string[]) =>
    typeof which === "string" ? ((await all([which]))[0] ?? null) : all([...which]);
  return show as AppFiles["show"];
}

/** `nthOf`: counts what a Step asks for, by what it asks. Left out: no Step asks. */
export function filesWith(nthOf?: (what: string) => number): AppFiles {
  const nth = (...what: string[]) => nthOf?.(JSON.stringify(["files", ...what]));
  return Object.freeze<AppFiles>({
    async write(path, body, options) {
      const its = nth("write", String(path));
      const isOwn = typeof body === "object" && body !== null && "file" in body;
      if (isOwn) return ask("copy", { from: body.file, to: path, nth: its });
      const source = sourceOf(body as Exclude<FileBody, { file: string }>);
      return writeFrom(path, { ...source, type: options?.type ?? source.type }, its);
    },
    async read(path) {
      const response = await answered(await fetch(`${PLATFORM_URL}/files/read?path=${encodeURIComponent(path)}`));
      const isWhole = response.headers.get("x-file-whole") === "true";
      return fileStream(response.body, async () => isWhole || ask("whole", { path }));
    },
    stat: (path) => ask("stat", { path }),
    list: (prefix, options) => ask("list", { prefix, cursor: options?.cursor ?? undefined, limit: options?.limit }),
    delete: (path) => ask("delete", { path, nth: nth("delete", String(path)) }),
    deletePrefix: (prefix) => ask("delete-prefix", { prefix, nth: nth("delete-prefix", String(prefix)) }),
    move: (from, to) => ask("move", { from, to, nth: nth("move", String(from), String(to)) }),
    thumbnail: async (path, width) => fileStream((await post("thumbnail", { path, width })).body, async () => true),
    show: showing((paths) => ask("show", { paths })),
    folder: (folder) => ask("folder", { folder }),
    pack: ({ to, from }) => ask("pack", { to, from, nth: nth("pack", String(to)) }),
    send: (url, { method = "POST", headers, body, signal }) =>
      post(
        "send",
        { url: String(url), method, headers: [...new Headers(headers)], body },
        { signal, redirect: "manual" },
      ),
    async words() {
      throw new Error("ctx.files.words is not served by this server yet");
    },
  });
}
