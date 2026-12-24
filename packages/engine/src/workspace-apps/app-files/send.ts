/**
 * An app's file on its way to an outside service (ADR 0415 §3): the code names it, alone or in a form, and its bytes are
 * put in here as they go. The host's own checks are `outbound.ts`'s, which gets this request as any other of the app's.
 */
import type { Database } from "@agenteschat/db";
import { z } from "zod";
import type { AppRef } from "../database";
import { bytesOf, streamOf } from "./bytes";
import { NotTaken, nameOf, weighPath } from "./path";
import { type AppFileDeps, fileOrNone, type StoredFile } from "./records";

const named = z.object({ file: z.string(), name: z.string().optional(), type: z.string().optional() });
export const sendAsk = z.object({
  url: z.string(),
  method: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
  body: z.union([z.object({ form: z.array(z.tuple([z.string(), z.union([z.string(), named])])) }), named]),
});

/** One piece of a body: text of ours, or a file. */
type Piece = Uint8Array | StoredFile;

/** A name in a part's header, as the `fetch` standard writes it: nothing in it ends the header or the quotes. */
const quoted = (name: string) => `"${name.replace(/\r\n|\r|\n/g, "%0D%0A").replace(/"/g, "%22")}"`;

async function formOf(
  db: Database,
  app: AppRef,
  form: readonly [name: string, value: string | z.infer<typeof named>][],
  boundary: string,
): Promise<Piece[]> {
  const text = (words: string) => new TextEncoder().encode(words);
  const pieces: Piece[] = [];
  for (const [name, value] of form) {
    const head = `--${boundary}\r\ncontent-disposition: form-data; name=${quoted(name)}`;
    if (typeof value === "string") {
      pieces.push(text(`${head}\r\n\r\n${value.replace(/\r\n|\r|\n/g, "\r\n")}\r\n`));
      continue;
    }
    const row = await fileOrNone(db, app, weighPath(value.file));
    const type = (value.type ?? row.contentType).replace(/[^\x20-\x7e]/g, "");
    pieces.push(
      text(`${head}; filename=${quoted(value.name ?? nameOf(row.path))}\r\ncontent-type: ${type}\r\n\r\n`),
      row,
      text("\r\n"),
    );
  }
  return [...pieces, text(`--${boundary}--\r\n`)];
}

/** The request as if the code had made it with the bytes in its hands, its length said before they go. */
export async function requestOf(
  deps: AppFileDeps,
  app: AppRef,
  { url, method, headers: given, body }: z.infer<typeof sendAsk>,
  signal: AbortSignal,
): Promise<Request> {
  const headers = new Headers();
  try {
    for (const [name, value] of given) headers.append(name, value);
    if (/^(get|head)$/i.test(method)) throw new TypeError(`a ${method} request has no body`);
    new Request(url, { method });
  } catch (error) {
    throw new NotTaken(error instanceof Error ? error.message : "no request can be made of it");
  }
  let pieces: Piece[];
  if ("form" in body) {
    const boundary = `----agentes-${crypto.randomUUID()}`;
    pieces = await formOf(deps.db, app, body.form, boundary);
    headers.set("content-type", `multipart/form-data; boundary=${boundary}`);
  } else {
    const row = await fileOrNone(deps.db, app, weighPath(body.file));
    pieces = [row];
    if (body.type || !headers.has("content-type")) headers.set("content-type", body.type ?? row.contentType);
  }
  const size = pieces.reduce((sum, piece) => sum + (piece instanceof Uint8Array ? piece.byteLength : piece.size), 0);
  headers.set("content-length", String(size));
  async function* all() {
    for (const piece of pieces)
      if (piece instanceof Uint8Array) yield piece;
      else yield* bytesOf(deps, piece);
  }
  return new Request(url, { method, headers, body: await streamOf(all()), signal, redirect: "manual" });
}
