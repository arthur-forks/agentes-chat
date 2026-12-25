/** `ctx.files` as the server answers it (ADR 0415 §3; `packages/app/src/files.ts` asks). */
import {
  type AnswerWhole,
  APP_FILE_BYTES,
  APP_FILE_WHOLE_BYTES,
  APP_FILES_LISTED,
  APP_FILES_SHOWN,
  APP_PACK_ASK_BYTES,
  APP_PACK_BYTES,
  APP_PACK_FILES,
} from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { z } from "zod";
import { formatBytes } from "../../format";
import { THUMB_WIDTHS, thumbnail } from "../../thumbnail";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { type AskingStep, writeOf } from "../executions/ask";
import { storedZip, storedZipBytes } from "../zip-out";
import { bytesOf, FileWrite, readWhole, streamOf, writeWhole } from "./bytes";
import { NoSuchFile, NotTaken, weighPath, weighPrefix } from "./path";
import {
  type AppFileDeps,
  type AppFileValue,
  deleteFile,
  deleteUnder,
  doneBefore,
  FILES_WATCH,
  fileAt,
  fileOrNone,
  filesAt,
  filesThere,
  fileValue,
  listFiles,
  moveFile,
} from "./records";
import type { RefOf } from "./refs";
import { requestOf, sendAsk } from "./send";
import { type AppSpeech, wordsIn } from "./words";

export interface FilesAsking {
  readOnly: boolean;
  step?: AskingStep;
  reads?: (names: string[]) => void;
  /** Fires once the call that asks is over: what it was writing then is given up. */
  over?: AbortSignal;
  /** What stands for a file, or a folder, on the page that asks (`refs.ts`). Null: no person's page does. */
  refTo?: (of: RefOf) => string | null;
  /** Lets a request of the code's out, with every check of its host. */
  outside: (request: Request) => Promise<Response>;
}

/** On an answer that says what is wrong with what was asked: no service's own 404 is taken for it. */
const OURS = "x-file-error";

const nth = z.number().int().min(0).optional();
const path = z.string();
const ASKS = {
  write: z.object({
    path,
    /** Null: nobody knows it before the last byte. */
    size: z.number().int().min(0).nullable(),
    type: z.string().max(200).nullable(),
    nth,
  }),
  end: z.object({ write: z.uuid(), size: z.number().int().min(0) }),
  cancel: z.object({ write: z.uuid() }),
  copy: z.object({ from: path, to: path, nth }),
  whole: z.object({ path }),
  stat: z.object({ path }),
  list: z.object({
    prefix: z.string(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(APP_FILES_LISTED).optional(),
  }),
  delete: z.object({ path, nth }),
  "delete-prefix": z.object({ prefix: z.string(), nth }),
  move: z.object({ from: path, to: path, nth }),
  thumbnail: z.object({ path, width: z.number() }),
  pack: z.object({ to: path, from: z.array(path), nth }),
  send: sendAsk,
  show: z.object({ paths: z.array(path).max(APP_FILES_SHOWN) }),
  folder: z.object({ folder: z.string() }),
  words: z.object({ path }),
};
type What = keyof typeof ASKS;
const WRITES = new Set<string>(["write", "copy", "delete", "delete-prefix", "move", "pack"] satisfies What[]);
/** A list of paths may be long, a form's fields are text of the app's, and the rest is a few words. */
const askBytes = (what: What) =>
  what === "pack" ? APP_PACK_ASK_BYTES : what === "send" || what === "show" ? 1024 * 1024 : 16 * 1024;

/** What a write in a Step answers when it is asked again: what it did the first time. */
const asJson = (kept: AppFileValue | { before: string }) => ("before" in kept ? kept.before : JSON.stringify(kept));

/** One for each call: what it is writing is its own. Null: this is no path of `ctx.files`. */
export function answerFiles(deps: AppFileDeps & { speech?: AppSpeech | null }, app: AppRef, asking: FilesAsking) {
  const writing = new Map<string, { write: FileWrite; nth: number | undefined; path: string }>();
  asking.over?.addEventListener(
    "abort",
    () => {
      for (const { write } of writing.values()) void write.cancel();
    },
    { once: true },
  );
  /** Undefined where no Step asks. */
  const onceFor = (texts: unknown[], nth: number | undefined) => {
    if (!asking.step) return undefined;
    // Without it a write couldn't be told from the same one on a later try.
    if (nth === undefined) throw new NotTaken("a Step's write says which time it is");
    return writeOf(asking.step, ["files", ...texts], nth);
  };
  const its = (id: string | null) => {
    const found = id ? writing.get(id) : undefined;
    if (!found) throw new NotTaken("this call has no such write");
    return found;
  };

  const answers: {
    [W in What]: (asked: z.infer<(typeof ASKS)[W]>, request: Request, whole: AnswerWhole) => Promise<Response>;
  } = {
    async write({ path, size, type, nth }) {
      const at = weighPath(path);
      const before = await doneBefore(deps, onceFor(["write", at], nth));
      if (before !== null) return Response.json({ done: JSON.parse(before) });
      const write = await FileWrite.begin(deps, app, { path: at, size, type, most: APP_FILE_BYTES });
      // The call ended while its room was being kept.
      if (asking.over?.aborted) {
        await write.cancel();
        throw refusal("failed", { reason: "no_call" });
      }
      writing.set(write.id, { write, nth, path: at });
      return Response.json({ write: write.id, partBytes: write.partSize });
    },
    async end({ write: id, size }) {
      const { write, nth, path } = its(id);
      // Until it is done the end of the call still reaches it.
      const kept = await write.end(size, onceFor(["write", path], nth)).finally(() => writing.delete(id));
      return new Response(asJson(kept));
    },
    async cancel({ write: id }) {
      const found = writing.get(id);
      writing.delete(id);
      await found?.write.cancel();
      return Response.json(null);
    },
    async copy({ from, to, nth }) {
      const [source, at] = [weighPath(from), weighPath(to)];
      const once = onceFor(["write", at], nth);
      const before = await doneBefore(deps, once);
      if (before !== null) return new Response(before);
      const row = await fileOrNone(deps.db, app, source);
      const file = { path: at, size: row.size, type: row.contentType, most: APP_FILE_BYTES };
      return new Response(asJson(await writeWhole(deps, app, file, untilOver(bytesOf(deps, row)), once)));
    },
    async whole({ path }) {
      const { size } = await fileOrNone(deps.db, app, weighPath(path));
      if (size > APP_FILE_WHOLE_BYTES)
        throw refusal("message_too_large", { what: `at most ${formatBytes(APP_FILE_WHOLE_BYTES)} are read at once` });
      return Response.json(null);
    },
    async stat({ path }) {
      asking.reads?.([FILES_WATCH]);
      const row = await fileAt(deps.db, app, weighPath(path));
      return Response.json(row && fileValue(row));
    },
    async list({ prefix, cursor, limit }, _, whole) {
      const [under, after] = [weighPrefix(prefix), cursor === undefined ? undefined : weighPath(cursor)];
      asking.reads?.([FILES_WATCH]);
      return whole(async () => JSON.stringify(await listFiles(deps.db, app, { prefix: under, after, limit })));
    },
    async delete({ path, nth }) {
      const at = weighPath(path);
      await deleteFile(deps, app, at, onceFor(["delete", at], nth));
      return Response.json(null);
    },
    async "delete-prefix"({ prefix, nth }) {
      const under = weighPrefix(prefix);
      if (!under) throw new NotTaken("deletePrefix takes a prefix that isn't empty: every file begins with that one");
      await deleteUnder(deps, app, under, onceFor(["delete-prefix", under], nth));
      return Response.json(null);
    },
    async move({ from, to, nth }) {
      const way = { from: weighPath(from), to: weighPath(to) };
      await moveFile(deps, app, way, onceFor(["move", way.from, way.to], nth));
      return Response.json(null);
    },
    async thumbnail({ path, width }, _, whole) {
      const its = THUMB_WIDTHS.find((one) => one === width);
      if (!its) throw new NotTaken(`a thumbnail is ${THUMB_WIDTHS.join(", ")} wide, and nothing else`);
      const row = await fileOrNone(deps.db, app, weighPath(path));
      asking.reads?.([FILES_WATCH]);
      const no = () =>
        new NotTaken(`${JSON.stringify(row.path)} is no JPEG, PNG or WebP picture that can be made small`);
      if (row.size > APP_FILE_WHOLE_BYTES) throw no();
      return whole(async () => {
        const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
        const read = () => readWhole(store, row.blobKey, 0, row.size - 1);
        const small =
          row.size > 0 ? await thumbnail(`${row.storageConfigId ?? "platform"}/${row.blobKey}`, its, read) : null;
        if (!small) throw no();
        return small as Uint8Array<ArrayBuffer>;
      });
    },
    async pack({ to, from, nth }) {
      const at = weighPath(to);
      const once = onceFor(["pack", at], nth);
      const before = await doneBefore(deps, once);
      if (before !== null) return new Response(before);
      const paths = [...new Set(from.map(weighPath))];
      const tooLarge = () =>
        refusal("message_too_large", {
          what: `a zip holds at most ${APP_PACK_FILES} files and ${formatBytes(APP_PACK_BYTES)}`,
        });
      if (paths.length > APP_PACK_FILES) throw tooLarge();
      const files = (await filesAt(deps.db, app, paths)).map((row) => ({ ...row, at: row.createdAt }));
      const size = storedZipBytes(files);
      if (size > APP_PACK_BYTES) throw tooLarge();
      const zip = storedZip(files, (file) => bytesOf(deps, file));
      const file = { path: at, size, type: "application/zip", most: APP_PACK_BYTES };
      return new Response(asJson(await writeWhole(deps, app, file, untilOver(zip), once)));
    },
    async show({ paths }, _, whole) {
      const at = paths.map(weighPath);
      asking.reads?.([FILES_WATCH]);
      return whole(async () => {
        const there = new Map((await filesThere(deps.db, app, at)).map((row) => [row.path, row]));
        const shown = at.map((one) => {
          const row = there.get(one);
          if (!row) return null;
          const { path: _, sha256: __, ...facts } = fileValue(row);
          return { ref: asking.refTo?.({ own: row.id }) ?? null, ...facts };
        });
        return JSON.stringify(shown);
      });
    },
    async folder({ folder }) {
      if (!folder.endsWith("/")) throw new NotTaken('a folder to add files to ends in "/"');
      weighPath(`${folder}a`);
      return Response.json(asking.refTo?.({ folder }) ?? null);
    },
    async words({ path }, _, whole) {
      const row = await fileOrNone(deps.db, app, weighPath(path));
      asking.reads?.([FILES_WATCH]);
      const words = await wordsIn(deps, app, row, asking);
      return whole(async () => JSON.stringify(words));
    },
    async send(asked, { signal }) {
      const request = await requestOf(deps, app, asked, signal);
      try {
        const { status, statusText, headers, body } = await asking.outside(request);
        const its = new Headers(headers);
        its.delete(OURS);
        return new Response(body, { status, statusText, headers: its });
      } catch (error) {
        request.body?.cancel().catch(() => {});
        throw error;
      }
    },
  };

  /** Work of this server's own for a call stops with it. */
  async function* untilOver(pieces: AsyncIterable<Uint8Array>) {
    for await (const piece of pieces) {
      asking.over?.throwIfAborted();
      yield piece;
    }
    asking.over?.throwIfAborted();
  }

  async function read(url: URL): Promise<Response> {
    const row = await fileOrNone(deps.db, app, weighPath(url.searchParams.get("path")));
    asking.reads?.([FILES_WATCH]);
    // Whether it may be read at once is the server's to say: the code asks for `whole` where it isn't, and is refused.
    const headers = {
      "content-type": "application/octet-stream",
      "x-file-whole": String(row.size <= APP_FILE_WHOLE_BYTES),
    };
    return new Response(await streamOf(bytesOf(deps, row)), { headers });
  }
  async function part(url: URL, request: Request): Promise<Response> {
    const { write } = its(url.searchParams.get("write"));
    if (Number(url.searchParams.get("at")) !== write.arrived) throw new NotTaken("a part came out of its turn");
    try {
      return Response.json(await write.takePart(request.body ?? new Blob([]).stream()));
    } catch (error) {
      writing.delete(write.id);
      await write.cancel();
      throw error;
    }
  }

  return async (what: string, request: Request, whole: AnswerWhole): Promise<Response | null> => {
    const url = new URL(request.url);
    try {
      if (request.method === "GET") return what === "read" ? await read(url) : null;
      if (request.method === "PUT") {
        if (what !== "part") return null;
        if (asking.readOnly) throw refusal("read_only");
        return await part(url, request);
      }
      if (request.method !== "POST" || !Object.hasOwn(ASKS, what)) return null;
      if (asking.readOnly && WRITES.has(what)) throw refusal("read_only");
      const body = await readCapped(new Response(request.body), askBytes(what as What));
      if (!body) throw refusal("message_too_large");
      const asked = ASKS[what as What].safeParse(jsonIn(body));
      if (!asked.success) {
        const [issue] = asked.error.issues;
        throw new NotTaken(`${issue?.path.join(".") || "what was asked"}: ${issue?.message}`);
      }
      return await answers[what as What](asked.data as never, request, whole);
    } catch (error) {
      if (error instanceof NotTaken)
        return Response.json({ why: error.message }, { status: 400, headers: { [OURS]: "1" } });
      if (error instanceof NoSuchFile)
        return Response.json({ missing: error.path }, { status: 404, headers: { [OURS]: "1" } });
      throw error;
    }
  };
}

function jsonIn(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}
