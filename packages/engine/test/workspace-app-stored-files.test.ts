/** `ctx.files` (ADR 0415 §1 to §3, §13) end to end on the fakes: an app's real code writes, reads and sends its files. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest, type RequestOptions } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APP_FILE_BYTES,
  APP_FILES,
  APP_FILES_WRITTEN_A_DAY_BYTES,
  type BlobStore,
  createDiskBlobStore,
  createFakeS3,
  createMemoryBlobStore,
  createPostgresBlobStore,
  createS3BlobStore,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { eq, schema } from "@agenteschat/db";
import {
  appTables,
  filesKept,
  getMigration,
  type OrgLimits,
  pageUpload,
  readZip,
  runMigration,
  saveStorage,
  setOrgLimits,
  startMigration,
  startPageUpload,
  sweepStoredFiles,
  testStorage,
} from "../src/index";
import { storageUsage } from "../src/limits";
import { relocateAppFile } from "../src/workspace-apps/app-files/relocate";
import { type ExecutionsApp, executionsApp, executionsSandbox, type Outside, PRELUDE, TABLES } from "./executions-app";

const { workspaceAppStoredFiles, workspaceAppStoredHours, workspaceAppStoredTotals } = schema;
const MiB = 2 ** 20;

/** Its tools run the code they are sent, so that each test reads as an app's code does. */
const INDEX = `${PRELUDE.replace('language: "en",', 'language: "en", hosts: ["files.example.com"],')}
const act = (code: string) => new (Object.getPrototypeOf(async () => {}).constructor)("ctx", "g", code);
const g: Any = globalThis;
Object.assign(tools, {
  act: mutation({ description: "Runs code", input: z.object({ code: z.string() }) }, (ctx, { code }) => act(code)(ctx, g)),
  look: query({ description: "Runs code that reads", input: z.object({ code: z.string() }) }, (ctx, { code }) => act(code)(ctx, g)),
});
export default app({
  steps: durable({ input: any }, async (step, input: Any) => {
    const made = [];
    for (const [i, code] of input.entries())
      made.push(await step.do("step " + i, { retries: { limit: 1, delay: 1 } }, (ctx) => act(code)(ctx, g)));
    return made;
  }),
});
`;
const FILES = { "index.ts": INDEX, ...TABLES };

/** What the service of the tests got, and what it answers with. */
let got: { method: string; path: string; headers: Record<string, string>; body: Uint8Array }[] = [];
let service: Bun.Server<undefined>;
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "agentes-app-files-"));
  service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const { pathname } = new URL(req.url);
      got.push({ method: req.method, path: pathname, headers: req.headers.toJSON(), body: await req.bytes() });
      if (pathname === "/moved")
        return new Response(null, { status: 307, headers: { location: "https://files.example.com/there" } });
      if (pathname === "/breaks") {
        const pieces = [new Uint8Array(100_000), new Uint8Array(100_000)];
        const pull = async (stream: ReadableStreamDefaultController) => {
          const piece = pieces.pop();
          await Bun.sleep(5);
          if (piece) stream.enqueue(piece);
          else stream.error(new Error("it broke off"));
        };
        return new Response(new ReadableStream({ pull }));
      }
      if (pathname === "/missing") return new Response("not here", { status: 404 });
      if (pathname.endsWith("/photo"))
        return new Response(PNG as Uint8Array<ArrayBuffer>, { headers: { "content-type": "image/png" } });
      return Response.json({ ok: true });
    },
  });
});
const outside: Outside = {
  resolve: async () => [{ address: "93.184.216.34", family: 4 }],
  request: (({ hostname, method, path, headers, agent }: RequestOptions, onAnswer: never) =>
    httpRequest(
      {
        hostname: "127.0.0.1",
        port: service.port,
        method,
        path,
        headers: { host: hostname, ...headers },
        agent,
      } as never,
      onAnswer,
    )) as never,
};

const sandbox = executionsSandbox();
afterAll(async () => {
  await sandbox.close();
  await service.stop(true);
  await rm(dir, { recursive: true, force: true });
});
let a: ExecutionsApp;
let store: BlobStore;
const open = async (
  make: (f: ExecutionsApp["f"]) => BlobStore = () => createMemoryBlobStore(),
  source: Record<string, string> = FILES,
) => {
  a = await executionsApp(sandbox, source, outside, (f) => {
    store = make(f);
    return singleStoreResolver(store);
  });
};
/** Its files are where the workspace keeps its own: this server's storage first, and a bucket once it brings one. */
const openAsAWorkspace = async () => {
  a = await executionsApp(sandbox, FILES, outside, (f) => f.artifactDeps.blobs);
};

afterEach(async () => {
  got = [];
  await a?.close();
});

const act = (code: string) => a.call("act", { code });
const look = (code: string) => a.call("look", { code });
/** What the code was told: the error it could catch, or what it gave. */
const heard = (code: string) =>
  act(`try { return { gave: await (async () => { ${code} })() }; }
    catch (error) { return { name: error.name, code: error.code, what: error.what, seconds: error.seconds, message: error.message }; }`);
const sweep = (later = 0) =>
  sweepStoredFiles({ ...a.deps, blobs: a.deps.blobs, now: () => new Date(Date.now() + later) });
const HOUR = 3_600_000;
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNoUBAAIgYIBQAVDgLBZdObVwAAAABJRU5ErkJggg==",
  "base64",
);
const NONE: OrgLimits = {
  ...{ members: null, membersMax: null, payerUserId: null, storageBytes: null, uploadBytesPerDay: null },
  ...{ platformUsdPerMonth: null, connectorUsdPerMonth: null, biggerComputer: null, biggerDisk: null },
  ...{ mcpCallsPer10Min: null, apps: null, appSecondsPerDay: null },
};

const s3 = () =>
  createS3BlobStore(
    {
      ...{ endpoint: "https://s3.example.com", region: "auto", bucket: "files" },
      ...{ accessKeyId: "AK", secretAccessKey: "SK", pathStyle: false },
    },
    {
      fetch: createFakeS3({
        ...{ host: "s3.example.com", region: "auto", accessKeyId: "AK", secretAccessKey: "SK", buckets: ["files"] },
      }).fetch,
      retryMs: [],
    },
  );
const STORES: Record<string, (f: ExecutionsApp["f"]) => BlobStore> = {
  "a folder": () => createDiskBlobStore(dir),
  "a bucket": s3,
  PostgreSQL: (f) => createPostgresBlobStore(f.db),
};

for (const [name, make] of Object.entries(STORES))
  describe(name, () => {
    test("a file is written, read, listed, replaced, moved and deleted", async () => {
      await open(make);
      const written = await act(`return ctx.files.write("invoices/a.txt", "a hundred euros")`);
      expect(written).toEqual({
        ...{ path: "invoices/a.txt", name: "a.txt", type: "text/plain; charset=utf-8", size: 15 },
        sha256: sha256("a hundred euros"),
      });
      expect(await look(`return (await ctx.files.read("invoices/a.txt")).text()`)).toBe("a hundred euros");
      expect(await look(`return ctx.files.stat("invoices/a.txt")`)).toEqual(written);

      await act(
        `await ctx.files.write("invoices/a.txt", "nothing"); await ctx.files.move("invoices/a.txt", "paid.txt")`,
      );
      expect(await look(`return ctx.files.stat("invoices/a.txt")`)).toBeNull();
      expect(await look(`return (await ctx.files.read("paid.txt")).text()`)).toBe("nothing");
      expect(await look(`return (await ctx.files.list("")).files.map(({ path }) => path)`)).toEqual(["paid.txt"]);
      await act(`await ctx.files.delete("paid.txt"); await ctx.files.delete("paid.txt")`);
      expect(await look(`return ctx.files.list("")`)).toEqual({ files: [], cursor: null });
      expect(await filesKept(a.f.db, a.app)).toEqual({ count: 0, bytes: 0 });

      // Its bytes stay as long as a person can still restore it.
      await sweep(8 * 24 * HOUR);
      expect(await store.list(`orgs/${a.app.orgId}/workspace-apps/${a.app.id}/files/`)).toEqual([]);
      expect(await a.f.db.$count(workspaceAppStoredFiles)).toBe(0);
    });

    test("one of several parts goes in and comes out as it was, from a stream that nobody knows the length of", async () => {
      await open(make);
      const made = await act(`
        let left = 7 * 1024 * 1024 + 5, n = 0;
        const body = new ReadableStream({ pull(stream) {
          if (left === 0) return stream.close();
          const piece = new Uint8Array(Math.min(left, 700_001)).fill(++n);
          left -= piece.length;
          stream.enqueue(piece);
        } });
        return ctx.files.write("film.bin", body)`);
      expect(made.size).toBe(7 * MiB + 5);
      const back = await look(`
        const hash = new Bun.CryptoHasher("sha256");
        for await (const piece of await ctx.files.read("film.bin")) hash.update(piece);
        return hash.digest("hex")`);
      const whole = new Uint8Array(7 * MiB + 5);
      for (let at = 0, n = 0; at < whole.length; at += 700_001) whole.fill(++n, at, at + 700_001);
      expect([made.sha256, back]).toEqual([sha256(whole), sha256(whole)]);
    });

    test("a source that breaks in the middle leaves the old file, and nothing of the new one", async () => {
      await open(make);
      await act(`await ctx.files.write("a.bin", "the old one")`);
      const told = await heard(`
        let n = 0;
        await ctx.files.write("a.bin", new ReadableStream({ pull(stream) {
          if (++n > 9) throw new RangeError("it ran dry");
          stream.enqueue(new Uint8Array(1024 * 1024));
        } }))`);
      expect(told).toMatchObject({ name: "RangeError", message: "it ran dry" });
      expect(await look(`return (await ctx.files.read("a.bin")).text()`)).toBe("the old one");
      expect(await a.f.db.$count(workspaceAppStoredFiles)).toBe(1);
      expect(await store.list(`orgs/${a.app.orgId}/workspace-apps/${a.app.id}/files/`)).toHaveLength(1);
    });
  });

const bytesOfPhoto = (name: string) => `
  const photo = await fetch("https://files.example.com/photo");
  const made = await ctx.files.write(${JSON.stringify(name)}, photo);`;
const rows = () => a.f.db.select().from(workspaceAppStoredFiles).orderBy(workspaceAppStoredFiles.path);

describe("what is at a path", () => {
  test("a file is what its bytes are, whatever its name and the app say", async () => {
    await open();
    expect(await act(`${bytesOfPhoto("photo")} return made`)).toMatchObject({ type: "image/png", width: 2, height: 2 });
    const typeOf = (path: string, body: string, type?: string) =>
      act(`return (await ctx.files.write(${JSON.stringify(path)}, ${body}, ${JSON.stringify({ type })})).type`);
    expect(await typeOf("page.png", `"<script>1</script>"`, "image/png")).toBe("application/octet-stream");
    expect(await typeOf("report.pdf", `"%PDF-1.7 and so on"`)).toBe("application/pdf");
    expect(await typeOf("drawing.svg", `"<b>no drawing</b>"`)).toBe("text/plain; charset=utf-8");
    expect(await typeOf("data", `new Blob(["{}"], { type: "application/json" })`)).toBe("application/json");
  });

  test("a prefix is letters and no pattern, a list goes on where it ended, and paths come in the order of their bytes", async () => {
    await open();
    await act(`for (const path of ["a%/1", "a_/1", "ab/1", "aB/1", "é", "z", "a%"]) await ctx.files.write(path, path)`);
    const list = (prefix: string) =>
      look(`return (await ctx.files.list(${JSON.stringify(prefix)})).files.map(({ path }) => path)`);
    expect(await list("a%")).toEqual(["a%", "a%/1"]);
    expect(await list("a_")).toEqual(["a_/1"]);
    expect(await list("")).toEqual(["a%", "a%/1", "aB/1", "a_/1", "ab/1", "z", "é"]);
    expect(
      await look(`const all = []; let cursor = null;
        do { const page = await ctx.files.list("a", { cursor, limit: 2 }); all.push(page.files.map(({ path }) => path)); cursor = page.cursor } while (cursor);
        return all`),
    ).toEqual([["a%", "a%/1"], ["aB/1", "a_/1"], ["ab/1"]]);
    await act(`await ctx.files.deletePrefix("a_")`);
    await act(`await ctx.files.deletePrefix("a%")`);
    expect(await list("")).toEqual(["aB/1", "ab/1", "z", "é"]);
    expect((await filesKept(a.f.db, a.app)).count).toBe(4);
    expect(await heard(`await ctx.files.deletePrefix("")`)).toMatchObject({ name: "TypeError" });
  });

  test("a path that could be read in two ways is refused, and a file that isn't there says so", async () => {
    await open();
    for (const path of ["", "/a", "a//b", "a/", ".", "a/../b", "a/./b", "a\nb", "a\u0000", "\ud800", "é".repeat(257)])
      expect([path, await heard(`await ctx.files.write(${JSON.stringify(path)}, "x")`)]).toMatchObject([
        path,
        { name: "TypeError" },
      ]);
    await act(`await ctx.files.write("${"é".repeat(256)}", "x"); await ctx.files.write("..a/.b/%2e%2e", "x")`);
    expect((await filesKept(a.f.db, a.app)).count).toBe(2);
    for (const code of [
      `ctx.files.read("no")`,
      `ctx.files.move("no", "a")`,
      `ctx.files.pack({ to: "z.zip", from: ["no"] })`,
    ])
      expect(await heard(`await ${code}`)).toMatchObject({ code: "ENOENT", message: `ENOENT: no file at "no"` });
  });

  test("a query reads files and writes none", async () => {
    await open();
    await act(`await ctx.files.write("a", "x")`);
    for (const code of [
      ...[`write("b", "x")`, `write("b", { file: "a" })`, `delete("a")`, `deletePrefix("a")`],
      ...[`move("a", "b")`, `pack({ to: "b", from: ["a"] })`],
    ])
      expect([code, await look(`try { await ctx.files.${code} } catch (error) { return error.code }`)]).toEqual([
        code,
        "read_only",
      ]);
    expect((await rows()).map(({ path }) => path)).toEqual(["a"]);
  });

  test("it is copied by its path, and thirty go into a zip, without their bytes in the code's hands", async () => {
    await open();
    const packed = await act(`
      const from = [];
      for (let i = 1; i <= 30; i++) from.push((await ctx.files.write("in/número " + i + ".txt", "text ".repeat(i))).path);
      await ctx.files.write("copy.txt", { file: from[2] });
      return ctx.files.pack({ to: "all.zip", from: [...from, from[0], "copy.txt"] })`);
    expect(packed).toMatchObject({ path: "all.zip", type: "application/zip" });
    const back: string = await look(`return (await (await ctx.files.read("all.zip")).bytes()).toBase64()`);
    const zip = readZip(Buffer.from(back, "base64"), { maxFiles: 100, maxBytes: MiB });
    expect(zip).toHaveLength(31);
    expect(zip.map(({ path, data }) => [path, new TextDecoder().decode(data)])).toEqual([
      ...Array.from({ length: 30 }, (_, i) => [`in/número ${i + 1}.txt`, "text ".repeat(i + 1)]),
      ["copy.txt", "text text text "],
    ]);
  });

  test("a picture is made small, and what is no picture is not", async () => {
    await open();
    const head = await act(`${bytesOfPhoto("p.png")}
      return [...(await (await ctx.files.thumbnail("p.png", 96)).bytes()).slice(8, 12)]`);
    expect(String.fromCharCode(...head)).toBe("WEBP");
    await act(`await ctx.files.write("t.txt", "words")`);
    expect(await heard(`await ctx.files.thumbnail("t.txt", 96)`)).toMatchObject({ name: "TypeError" });
    expect(await heard(`await ctx.files.thumbnail("p.png", 97)`)).toMatchObject({ name: "TypeError" });
  });
});

/** A write of the call that runs, which stands still until it is let go. */
const HALF = `await ctx.files.write("a", new ReadableStream({
  start(stream) { stream.enqueue(new Uint8Array(9 * 1024 * 1024)); },
  async pull(stream) { await new Promise((go) => { g.go = go; }); stream.enqueue(new Uint8Array(1)); stream.close(); } }))`;
const until = async (isSo: () => Promise<boolean>) => {
  for (let i = 0; i < 300; i++) {
    if (await isSo()) return;
    await Bun.sleep(10);
  }
  throw new Error("it never came to be so");
};

describe("a write that doesn't end", () => {
  test("an outside answer that breaks off leaves the old file", async () => {
    await open();
    await act(`await ctx.files.write("a", "the old one")`);
    const told = await heard(`await ctx.files.write("a", await fetch("https://files.example.com/breaks"))`);
    expect(told).not.toHaveProperty("gave");
    expect(await look(`return (await ctx.files.read("a")).text()`)).toBe("the old one");
    expect(await rows()).toHaveLength(1);
  });

  test("an app killed in the middle leaves the old file, and what came is gone at once", async () => {
    await open();
    await act(`await ctx.files.write("a", "the old one")`);
    const running = act(HALF).catch((error) => error.failure.code);
    await until(async () => (await rows()).some((row) => row.storeUploadId !== null));
    sandbox.kill(a.app.id, "memory");
    expect(await running).toBe("unreachable");
    await until(async () => (await rows()).length === 1);
    expect(await look(`return (await ctx.files.read("a")).text()`)).toBe("the old one");
    // What came of it was written, all the same.
    const [hour] = await a.f.db.select().from(workspaceAppStoredHours);
    expect(hour?.bytes).toBe(11 + 8 * MiB);
  });

  test("an app killed while its last bytes are put together leaves the old file too", async () => {
    await open(() => {
      const memory = createMemoryBlobStore();
      const complete: BlobStore["parts"]["complete"] = async (upload, parts) => {
        sandbox.kill(a.app.id, "memory");
        await Bun.sleep(50);
        return memory.parts.complete(upload, parts);
      };
      return { ...memory, parts: { ...memory.parts, complete } };
    });
    await act(`await ctx.files.write("a", "the old one")`);
    await act(`await ctx.files.write("a", new Uint8Array(9 * 1024 * 1024))`).catch(() => {});
    await until(async () => (await rows()).length === 1);
    expect(await look(`return (await ctx.files.read("a")).text()`)).toBe("the old one");
  });

  test("code that asks by itself can't put a part after a short one, or say a size that didn't come", async () => {
    await open();
    const told = await act(`
      const ask = async (what, init) => (await fetch("${PLATFORM_URL}/files/" + what, init)).json();
      const post = (what, body) => ask(what, { method: "POST", body: JSON.stringify(body) });
      const { write } = await post("write", { path: "a", size: 10, type: null });
      const part = (at) => ask("part?write=" + write + "&at=" + at, { method: "PUT", body: "12345" });
      const { write: other } = await post("write", { path: "b", size: 5, type: null });
      return [await part(0), await part(5), await post("end", { write, size: 10 }), await post("end", { write: other, size: 5 })]`);
    expect(told).toEqual([5, ...Array(3).fill({ why: expect.any(String) })]);
    expect(await look(`return (await ctx.files.list("")).files`)).toEqual([]);
  });

  test("a server killed in the middle leaves the old file, and the rest is swept once nobody can be at it", async () => {
    await open(() => createDiskBlobStore(join(dir, "killed")));
    await act(`await ctx.files.write("a", "the old one")`);
    const running = act(HALF).catch((error) => error.failure.code);
    await until(async () => (await rows()).some((row) => row.storeUploadId !== null));
    // As if this process had ended here: nothing of its own tidies up after it.
    const left = (await rows()).find((row) => row.state === "writing");
    await sweep(HOUR / 2);
    expect(await rows()).toHaveLength(2);
    await sweep(2 * HOUR);
    expect((await rows()).map(({ path, state }) => [path, state])).toEqual([["a", "live"]]);
    const upload = { key: left?.blobKey ?? "", id: left?.storeUploadId ?? "", partSize: 1 };
    expect(
      await store.parts.list(upload).then(
        () => "there",
        (error) => error.code,
      ),
    ).toBe("not_found");
    expect(await look(`return (await ctx.files.read("a")).text()`)).toBe("the old one");
    // And whoever was slow after all is told so, and puts nothing in its place.
    await act(`g.go()`);
    expect(await running).toBe("unreachable");
    expect(await look(`return (await ctx.files.read("a")).text()`)).toBe("the old one");
  });

  test("two writers of one path leave one of the two, whole; a reader of the old one reads it to its end", async () => {
    await open();
    await act(`await ctx.files.write("a", new Uint8Array(9 * 1024 * 1024).fill(1))`);
    const read = await act(`
      const reading = (await ctx.files.read("a")).getReader();
      const first = (await reading.read()).value;
      await Promise.all([2, 3, 4].map((n) => ctx.files.write("a", new Uint8Array(9 * 1024 * 1024 + n).fill(n))));
      let size = first.length, isOld = first.every((byte) => byte === 1);
      for (let one; !(one = await reading.read()).done; ) { size += one.value.length; isOld &&= one.value.every((byte) => byte === 1); }
      const now = await (await ctx.files.read("a")).bytes();
      return { size, isOld, isOne: now.every((byte) => byte === now[0]), extra: now.length - 9 * 1024 * 1024 - now[0] }`);
    expect(read).toEqual({ size: 9 * MiB, isOld: true, isOne: true, extra: 0 });
    expect((await filesKept(a.f.db, a.app)).count).toBe(1);
  });
});

describe("how much an app keeps", () => {
  const limit = (over: Partial<OrgLimits>) => setOrgLimits(a.f.db, a.app.orgId, { ...NONE, ...over });
  const totals = () => a.f.db.select().from(workspaceAppStoredTotals);

  test("a workspace with no room takes nothing more, before any of it is stored, and reads and deletes as ever", async () => {
    await open();
    await act(`await ctx.files.write("a", new Uint8Array(1000)); await ctx.files.write("b", "0123456789")`);
    const puts: string[] = [];
    const put = store.put.bind(store);
    store.put = (key, ...rest) => {
      puts.push(key);
      return put(key, ...rest);
    };
    await limit({ storageBytes: 1 });
    const full = { code: "store_full", what: "workspace" };
    expect(await heard(`await ctx.files.write("c", "x")`)).toMatchObject(full);
    expect(await heard(`await ctx.files.write("a", { file: "b" })`)).toMatchObject(full);
    expect(await heard(`await ctx.files.pack({ to: "c", from: ["b"] })`)).toMatchObject(full);
    expect(puts).toEqual([]);
    expect(await look(`return (await ctx.files.read("b")).text()`)).toBe("0123456789");
    await act(`await ctx.files.move("b", "c"); await ctx.files.delete("a")`);
    // And so does whoever looks after the app read it, on its page.
    expect(await appTables(a.f.db, a.asking)).toMatchObject({ files: { count: 1, bytes: 10 } });
    expect(await totals()).toMatchObject([{ files: 1, platformBytes: 10 }]);
  });

  test("writes at the same moment don't pass the workspace's line together", async () => {
    await open();
    await act(`await ctx.files.write("first", "")`);
    await limit({ storageBytes: (await storageUsage(a.f.db, a.app.orgId)).usedBytes + 3 * MiB });
    const told: string[] = await act(`return Promise.all(Array.from({ length: 8 }, (_, i) =>
      ctx.files.write("f" + i, new Uint8Array(1024 * 1024)).then(() => "kept", (error) => error.code)))`);
    expect(told.sort()).toEqual([...Array(3).fill("kept"), ...Array(5).fill("store_full")]);
  });
  test("the workspace's uploads of a day count what its apps write, replaced or not", async () => {
    await open();
    const { uploadBytes24h } = await storageUsage(a.f.db, a.app.orgId);
    await limit({ uploadBytesPerDay: uploadBytes24h + 2_500 });
    await act(`await ctx.files.write("a", new Uint8Array(1000)); await ctx.files.write("a", new Uint8Array(1000))`);
    expect(await heard(`await ctx.files.write("a", new Uint8Array(1000))`)).toMatchObject({
      ...{ code: "limit_reached", what: "uploads_a_day" },
    });
    expect((await filesKept(a.f.db, a.app)).bytes).toBe(1000);
  });

  test("a file too large is refused by the size it says, and by what comes where it says none", async () => {
    await open((f) => createPostgresBlobStore(f.db));
    const said = `ctx.files.write("a", new Response(new Uint8Array(9), { headers: { "content-length": "${8 * MiB + 1}" } }))`;
    expect(await heard(`await ${said}`)).toMatchObject({
      code: "message_too_large",
      what: expect.stringContaining("8.0 MB"),
    });
    const came = `ctx.files.write("a", new Blob([new Uint8Array(${8 * MiB + 1})]).stream())`;
    expect(await heard(`await ${came}`)).toMatchObject({ code: "message_too_large" });
    expect(await a.f.db.$count(workspaceAppStoredFiles)).toBe(0);
    await a.close();
    await open();
    const large = `ctx.files.write("a", new Response("x", { headers: { "content-length": "${APP_FILE_BYTES + 1}" } }))`;
    expect(await heard(`await ${large}`)).toMatchObject({
      code: "message_too_large",
      what: expect.stringContaining("256.0 MB"),
    });
  });

  test("a body that is shorter than it said is no file", async () => {
    await open();
    const short = `ctx.files.write("a", new Response("abc", { headers: { "content-length": "4" } }))`;
    expect(await heard(`await ${short}`)).toMatchObject({ name: "TypeError" });
    expect(await rows()).toEqual([]);
  });

  test("an app's own day and its number of files have an end", async () => {
    await open();
    await act(`await ctx.files.write("a", "x")`);
    await a.f.db.update(workspaceAppStoredTotals).set({ files: APP_FILES });
    expect(await heard(`await ctx.files.write("b", "x")`)).toMatchObject({ code: "store_full", what: "app" });
    expect(await act(`return (await ctx.files.write("a", "yy")).size`)).toBe(2);
    await a.f.db.update(workspaceAppStoredHours).set({ bytes: APP_FILES_WRITTEN_A_DAY_BYTES });
    const told = await heard(`await ctx.files.write("a", "z")`);
    expect(told).toMatchObject({ code: "rate_limited", what: "files_a_day" });
    const midnight = new Date().setUTCHours(24, 0, 0, 0);
    expect(Math.abs((midnight - Date.now()) / 1000 - told.seconds)).toBeLessThan(5);
  });

  test("more than 50 MiB is never read at once", async () => {
    await open();
    await act(`await ctx.files.write("large", new Uint8Array(50 * 1024 * 1024 + 1))`);
    expect(await heard(`await (await ctx.files.read("large")).bytes()`)).toMatchObject({ code: "message_too_large" });
    expect(
      await act(`let n = 0; for await (const piece of await ctx.files.read("large")) n += piece.length; return n`),
    ).toBe(50 * MiB + 1);
  });
});

describe("in a Step that runs again", () => {
  /** Done, and then failed the first time: the answer of a try whose word never came back. */
  const twice = (key: string, code: string) =>
    `const its = await (async () => { ${code} })(); if (!g.${key}) { g.${key} = 1; throw new Error("cut") } return its`;

  test("each kind of write leaves one result, and what others did in between stays", async () => {
    await open();
    const id = await a.start("steps", [
      twice("a", `return ctx.files.write("a", "from the step")`),
      twice("b", `return ctx.files.write("b", { file: "a" })`),
      twice("m", `await ctx.files.move("b", "c"); if (!g.m) await ctx.files.write("d", "x")`),
      twice("p", `return ctx.files.pack({ to: "z.zip", from: ["a", "c"] })`),
      twice("d", `await ctx.files.delete("a"); await ctx.files.deletePrefix("d")`),
    ]);
    for (let i = 0; i < 20 && (await a.row(id)).state !== "done"; i++) {
      await a.settle();
      a.later(60_000);
    }
    expect(await a.row(id)).toMatchObject({ state: "done" });
    expect((await a.stepRows(id)).map(({ tries }) => tries.length)).toEqual([2, 2, 2, 2, 2]);
    expect(await look(`return (await ctx.files.list("")).files.map(({ path }) => path)`)).toEqual(["c", "z.zip"]);
    // Nothing was written a second time.
    const [hour] = await a.f.db.select().from(workspaceAppStoredHours);
    const { size } = await look(`return ctx.files.stat("z.zip")`);
    expect(hour?.bytes).toBe(13 + 13 + 1 + size);
  });

  test("the same path written twice in one Step is two writes, each done once", async () => {
    await open();
    const id = await a.start("steps", [
      `g.n = (g.n ?? 0) + 1;
       const [one, two] = [await ctx.files.write("a", "one" + g.n), await ctx.files.write("a", "two" + g.n)];
       if (g.n === 1) throw new Error("cut");
       return [one.size, (await (await ctx.files.read("a")).text())]`,
    ]);
    for (let i = 0; i < 9 && (await a.row(id)).state !== "done"; i++) {
      await a.settle();
      a.later(60_000);
    }
    expect((await a.row(id)).result).toEqual([[4, "two1"]]);
  });
});

describe("on its way outside", () => {
  test("alone and in a form, with its bytes, its type and its length, and the service's answer comes back", async () => {
    await open();
    const told = await act(`
      ${bytesOfPhoto("in/photo.png")}
      const alone = await ctx.files.send("https://files.example.com/up", { method: "PUT", headers: { "x-mine": "1" }, body: { file: "in/photo.png" } });
      const form = await ctx.files.send("https://files.example.com/form", { body: { form: [
        ["note", "two\\nlines"], ["file", { file: "in/photo.png", name: 'a "b".png', type: "image/x-mine" }]] } });
      return [alone.status, await alone.json(), form.ok]`);
    expect(told).toEqual([200, { ok: true }, true]);
    const [, alone, form] = got;
    expect(alone).toMatchObject({ method: "PUT", path: "/up" });
    expect(alone?.headers).toMatchObject({
      "content-type": "image/png",
      "content-length": String(PNG.length),
      "x-mine": "1",
    });
    expect(Buffer.from(alone?.body ?? []).equals(PNG)).toBe(true);
    // Read as any service reads a form.
    const fields = await new Response(form?.body as Uint8Array<ArrayBuffer>, {
      headers: { "content-type": form?.headers["content-type"] ?? "" },
    }).formData();
    expect(fields.get("note")).toBe("two\r\nlines");
    const file = fields.get("file") as unknown as Blob;
    expect(new TextDecoder("latin1").decode(form?.body)).toContain(
      'filename="a %22b%22.png"\r\ncontent-type: image/x-mine\r\n',
    );
    expect(Buffer.from(await file.arrayBuffer()).equals(PNG)).toBe(true);
    expect(form?.headers["content-length"]).toBe(String(form?.body.length));
  });

  test("a part of it at a time, for a service that takes no more", async () => {
    await open();
    await act(`await ctx.files.write("a", "0123456789");
      for (let start = 0; start < 10; start += 4)
        await ctx.files.send("https://files.example.com/part", { method: "PUT", body: { file: "a", start, end: Math.min(start + 4, 10) } })`);
    expect(got.map(({ headers, body }) => [headers["content-length"], new TextDecoder().decode(body)])).toEqual([
      ["4", "0123"],
      ["4", "4567"],
      ["2", "89"],
    ]);
    const past = `ctx.files.send("https://files.example.com/part", { body: { file: "a", start: 4, end: 11 } })`;
    expect(await heard(`await ${past}`)).toMatchObject({ name: "TypeError" });
  });

  test("a redirect and a service's own 404 are its answers, and a host nobody approved gets nothing", async () => {
    await open();
    const told = await act(`await ctx.files.write("a", "x");
      const [moved, missing] = [await ctx.files.send("https://files.example.com/moved", { body: { file: "a" } }), await ctx.files.send("https://files.example.com/missing", { body: { file: "a" } })];
      return [moved.status, moved.headers.get("location"), missing.status, await missing.text()]`);
    expect(told).toEqual([307, "https://files.example.com/there", 404, "not here"]);
    got = [];
    expect(await heard(`await ctx.files.send("https://other.example.com/", { body: { file: "a" } })`)).toMatchObject({
      code: "host_not_approved",
    });
    expect(await heard(`await ctx.files.send("no address", { body: { file: "a" } })`)).toMatchObject({
      name: "TypeError",
    });
    expect(
      await heard(`await ctx.files.send("https://files.example.com/", { method: "GET", body: { file: "a" } })`),
    ).toMatchObject({
      name: "TypeError",
    });
    expect(got).toEqual([]);
  });
});

test("the Building guide's own example fetches a case's documents, packs them and hands the zip over", async () => {
  const guide = await Bun.file(new URL("../../app/skills/files.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  await open(undefined, { "index.ts": index });
  await a.call("fetch_documents", { id: "42", names: ["photo", "a letter.json"] });
  await a.settle();
  expect(await a.call("documents", { id: "42" })).toEqual([
    { name: "a letter.json", type: "application/json", size: 11 },
    { name: "photo", type: "image/png", size: PNG.byteLength },
  ]);
  got = [];
  await a.call("hand_over", { id: "42" });
  const form = await new Response(got[0]?.body as Uint8Array<ArrayBuffer>, { headers: got[0]?.headers }).formData();
  expect([got[0]?.path, form.get("case")]).toEqual(["/archive", "42"]);
  const zip = form.get("file") as unknown as File;
  expect(zip.name).toBe("case-42.zip");
  const packed = readZip(new Uint8Array(await zip.arrayBuffer()), { maxFiles: 9, maxBytes: MiB });
  expect(packed.map(({ path }) => path)).toEqual(["cases/42/a letter.json", "cases/42/photo"]);
});

test("the Building guide's page shows a visit's files and keeps the ones a person adds", async () => {
  const guide = await Bun.file(new URL("../../app/skills/files.md", import.meta.url)).text();
  const [, index = ""] = [...guide.matchAll(/```ts\n([\s\S]*?)```/g)][1] ?? [];
  const [, table = ""] = /```sql\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, page = ""] = /```tsx\n([\s\S]*?)```/.exec(guide) ?? [];
  await open(undefined, { "index.ts": index, "page.tsx": page, "migrations/0001_papers.sql": table });
  const { addTo } = await a.call("visit", { visit: "42" });
  const added = [];
  for (const _ of [1, 2]) {
    const up = await startPageUpload(a.deps, a.asking, { to: addTo, name: "roof.png", size: PNG.length });
    await pageUpload(a.deps, a.asking, up.id).take(1, async () => new Uint8Array(PNG));
    added.push((await pageUpload(a.deps, a.asking, up.id).finish()).path);
  }
  await a.call("keep", { visit: "42", paths: [...added, "visits/7/another.png"] });
  const { files } = await a.call("visit", { visit: "42" });
  expect(files.map(({ id }: { id: string }) => id).sort()).toEqual(["visits/42/roof (2).png", "visits/42/roof.png"]);
  expect(files[0].kept).toMatchObject({ ref: expect.any(String), type: "image/png", width: 2 });
});

test("the files of an app that is gone are swept, and nobody else's", async () => {
  await open();
  await act(`await ctx.files.write("a", "x")`);
  await a.f.db.delete(schema.workspaceApps).where(eq(schema.workspaceApps.id, a.app.id));
  expect(await rows()).toMatchObject([{ appId: null }]);
  expect(await sweep()).toEqual({ dropped: 1, failed: 0 });
  expect(await store.list(`orgs/${a.app.orgId}/workspace-apps/${a.app.id}/files/`)).toEqual([]);
  expect(await rows()).toEqual([]);
});

describe("a workspace that brings a bucket", () => {
  const BUCKET = {
    ...{ endpoint: "https://s3.example.com", region: "us-east-1", bucket: "acme-files", prefix: "agentes" },
    ...{ pathStyle: true, accessKeyId: "AKIATEST", secretAccessKey: "secret-test-key-123456" },
  };
  const move = async () => {
    await startMigration(a.f.storage, a.f.owner.id, a.app.orgId);
    const [begun] = await a.f.db
      .select()
      .from(schema.storageMigrations)
      .where(eq(schema.storageMigrations.status, "running"));
    await runMigration(a.f.storage, begun?.id as string);
    return getMigration(a.f.db, a.f.owner.id, a.app.orgId);
  };
  const totals = async () => {
    const [row] = await a.f.db.select().from(workspaceAppStoredTotals);
    return [row?.files, row?.platformBytes, row?.ownBytes];
  };
  const list = () => a.f.platformBlobs.list(`orgs/${a.app.orgId}/workspace-apps/${a.app.id}/files/`);

  test("its apps' files move there and back, read all the while, and stop counting here", async () => {
    await openAsAWorkspace();
    await act(
      `await ctx.files.write("a", "small"); await ctx.files.write("b", new Uint8Array(9 * 1024 * 1024).fill(7))`,
    );
    expect((await testStorage(a.f.storage, a.f.owner.id, a.app.orgId, BUCKET)).ok).toBe(true);
    await saveStorage(a.f.storage, a.f.owner.id, a.app.orgId, { kind: "s3", s3: BUCKET });
    // What is written from now on is there at once.
    await act(`await ctx.files.write("c", "new")`);
    expect(await totals()).toEqual([3, 5 + 9 * MiB, 3]);

    expect(await move()).toMatchObject({ status: "done" });
    expect(await totals()).toEqual([3, 0, 5 + 9 * MiB + 3]);
    expect(await list()).toHaveLength(2);
    await sweep(2 * HOUR);
    expect(await list()).toEqual([]);
    const all = `return Promise.all(["a", "b", "c"].map(async (path) => {
      const bytes = await (await ctx.files.read(path)).bytes(); return [bytes.length, bytes[0]] }))`;
    const were = [
      [5, 115],
      [9 * MiB, 7],
      [3, 110],
    ];
    expect(await look(all)).toEqual(were);

    await saveStorage(a.f.storage, a.f.owner.id, a.app.orgId, { kind: "platform" });
    expect(await move()).toMatchObject({ status: "done" });
    await sweep(2 * HOUR);
    expect(await totals()).toEqual([3, 5 + 9 * MiB + 3, 0]);
    expect(await look(all)).toEqual(were);
  });

  test("one that is being written as the workspace moves is there with the others once the move is done", async () => {
    await openAsAWorkspace();
    const running = act(HALF);
    await until(async () => (await rows()).some((row) => row.storeUploadId !== null));
    expect((await testStorage(a.f.storage, a.f.owner.id, a.app.orgId, BUCKET)).ok).toBe(true);
    await saveStorage(a.f.storage, a.f.owner.id, a.app.orgId, { kind: "s3", s3: BUCKET });
    const moved = move();
    await Bun.sleep(300);
    await act(`g.go()`);
    await running;
    expect(await moved).toMatchObject({ status: "done" });
    expect(await totals()).toEqual([1, 0, 9 * MiB + 1]);
  });

  test("what a server that ended in the middle of a copy leaves is swept, its parts too", async () => {
    await openAsAWorkspace();
    await act(`await ctx.files.write("a", "the only one")`);
    const [old] = await rows();
    const to = { prefix: `orgs/${a.app.orgId}/`, storageConfigId: null, partSize: 1 };
    const { parts } = a.f.platformBlobs;
    let upload = { key: "", id: "", partSize: 1 };
    void relocateAppFile(a.f.db, old as NonNullable<typeof old>, to, async (key, beat) => {
      const id = await parts.start(key, { contentType: "text/plain" });
      await beat(id);
      upload = { key, id, partSize: 1 };
      await new Promise(() => {});
    });
    await until(async () => upload.id !== "");
    await sweep(2 * HOUR);
    expect((await rows()).map(({ id }) => id)).toEqual([old?.id ?? ""]);
    expect(await parts.list(upload).catch(({ code }) => code)).toBe("not_found");
  });

  test("a file that is replaced while it is copied stays the new one", async () => {
    await openAsAWorkspace();
    await act(`await ctx.files.write("a", "the old one")`);
    const [old] = await rows();
    const to = { prefix: `orgs/${a.app.orgId}/`, storageConfigId: null, partSize: 1 };
    await relocateAppFile(a.f.db, old as NonNullable<typeof old>, to, async (key) => {
      await a.f.platformBlobs.put(key, new TextEncoder().encode("the old one"), { contentType: "text/plain" });
      await act(`await ctx.files.write("a", "the new one, written meanwhile")`);
    });
    expect(await look(`return (await ctx.files.read("a")).text()`)).toBe("the new one, written meanwhile");
    await sweep(2 * HOUR);
    expect(await list()).toHaveLength(1);
    expect(await filesKept(a.f.db, a.app)).toEqual({ count: 1, bytes: 30 });
  });
});
