/** What a page shows of an app's files and takes for them (ADR 0415 §5, §6), end to end on the fakes. */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import {
  APP_FILE_BYTES,
  APP_FILE_REF_MS,
  APP_PAGE_PICTURES_A_MINUTE,
  APP_PICKED_OPEN,
  type BlobStore,
  createFakeS3,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  createPostgresBlobStore,
  createS3BlobStore,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import {
  callFromPage,
  changeAppAccess,
  changeAppState,
  openPageFile,
  pagePicture,
  pageSoundLength,
  pageUpload,
  setOrgLimits,
  startPageUpload,
  sweepStoredFiles,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";
import { type PlacesApp, placesApp } from "./places-app";

const { workspaceAppAudience, workspaceApps, workspaceAppStoredFiles } = schema;
const MiB = 2 ** 20;
const HOUR = 3_600_000;

const INDEX = `${PRELUDE}
const act = (code: string) => new (Object.getPrototypeOf(async () => {}).constructor)("ctx", code);
Object.assign(tools, {
  act: mutation({ description: "Runs code", input: z.object({ code: z.string() }) }, (ctx, { code }) => act(code)(ctx)),
  look: query({ description: "Runs code that reads", input: z.object({ code: z.string() }) }, (ctx, { code }) => act(code)(ctx)),
});
export default app({
  steps: durable({ input: any }, async (step, code: Any) => step.do("one", {}, (ctx) => act(code)(ctx))),
});
`;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNoUBAAIgYIBQAVDgLBZdObVwAAAABJRU5ErkJggg==",
  "base64",
);

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
let store: BlobStore;
const open = async (make: (f: ExecutionsApp["f"]) => BlobStore = () => createMemoryBlobStore()) => {
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES }, undefined, (f) => {
    store = make(f);
    return singleStoreResolver(store);
  });
};
afterEach(() => a?.close());

type Shown = { ref: string; name: string; type: string; size: number; width?: number; height?: number };
const act = (code: string) => a.call("act", { code });
const look = (code: string, userId?: string) => a.call("look", { code }, userId);
const show = (path: string, userId?: string): Promise<Shown> =>
  look(`return ctx.files.show(${JSON.stringify(path)})`, userId);
const folder = (name: string, userId?: string): Promise<string> =>
  look(`return ctx.files.folder(${JSON.stringify(name)})`, userId);
const as = (userId = a.f.owner.id) => ({ ...a.asking, userId });
const photo = (path: string) =>
  act(
    `await ctx.files.write(${JSON.stringify(path)}, Uint8Array.from(atob("${PNG.toString("base64")}"), (one) => one.charCodeAt(0)))`,
  );

const bytes = async (ref: string, userId?: string) => {
  const { read, size } = await openPageFile(a.deps, as(userId), ref);
  return new Uint8Array(await new Response(await read(0, size)).arrayBuffer());
};
/** The word of what refused it. */
const why = (doing: Promise<unknown>) =>
  doing.then(
    () => "done",
    (error) => error.code ?? error,
  );
const colleague = async (isLet = true) => {
  const person = await addMember(a.f.db, a.f.org.id, "member");
  if (isLet) await let_(person.id);
  return person.id;
};
const let_ = (userId: string) =>
  a.f.db.insert(workspaceAppAudience).values({ orgId: a.f.org.id, appId: a.app.id, userId, level: "use" });
const put = (id: string, data: Uint8Array, userId?: string, partSize = 8 * MiB) =>
  Promise.all(
    Array.from({ length: Math.ceil(data.length / partSize) }, (_, i) =>
      pageUpload(a.deps, as(userId), id).take(i + 1, async (most) => {
        const part = data.slice(i * partSize, (i + 1) * partSize);
        expect(part.length).toBe(most);
        return part;
      }),
    ),
  );
const pick = async (to: string, name: string, data: Uint8Array, userId?: string, type?: string) => {
  const up = await startPageUpload(a.deps, as(userId), { to, name, size: data.length, type });
  await put(up.id, data, userId, up.partSize);
  return pageUpload(a.deps, as(userId), up.id).finish();
};
const left = () => a.f.db.$count(workspaceAppStoredFiles, eq(workspaceAppStoredFiles.state, "writing"));

describe("a file that the app's code shows a person", () => {
  test("is what they were told, small for the page and whole for their viewer", async () => {
    await open();
    await photo("visits/ana.png");
    const shown = await show("visits/ana.png");
    expect(shown).toMatchObject({ name: "ana.png", type: "image/png", size: PNG.length, width: 2, height: 2 });
    expect(JSON.stringify(shown)).not.toContain("visits/");
    expect(await bytes(shown.ref)).toEqual(new Uint8Array(PNG));
    const small = await pagePicture(a.deps, as(), shown.ref, 480);
    expect(String.fromCharCode(...(small ?? []).slice(8, 12))).toBe("WEBP");
    const part = await openPageFile(a.deps, as(), shown.ref);
    expect(await new Response(await part.read(1, 4)).text()).toBe("PNG");
  });

  test("several at once, and null where there is none", async () => {
    await open();
    await photo("a.png");
    const shown = await look(`return ctx.files.show(["no.png", "a.png"])`);
    expect(shown).toMatchObject([null, { name: "a.png" }]);
    expect(await show("no.png")).toBeNull();
  });

  test("the same answer twice is one answer, and one that is asked for again before the first ends", async () => {
    await open();
    await photo("a.png");
    expect(await show("a.png")).toEqual(await show("a.png"));
    const code = `return ctx.files.show("a.png")`;
    const watched = await callFromPage(a.deps, as(), { tool: "look", input: { code }, watch: true });
    expect((watched.again ?? 0) * 1000).toBeLessThan(APP_FILE_REF_MS - 10 * 60_000);
    const other = { tool: "look", input: { code: "return 1" }, watch: true };
    expect((await callFromPage(a.deps, as(), other)).again).toBeUndefined();
  });

  test("work that no page waits for gets nothing a page could open", async () => {
    await open();
    await photo("a.png");
    const id = await a.start("steps", `return [await ctx.files.show("a.png"), await ctx.files.folder("in/")]`);
    await a.settle();
    expect((await a.row(id)).result).toMatchObject([{ ref: null, name: "a.png" }, null]);
  });
});

describe("a reference opens nothing", () => {
  test("for another person of the same app", async () => {
    await open();
    await photo("a.png");
    const other = await colleague();
    const { ref } = await show("a.png");
    expect(await why(bytes(ref, other))).toBe("workspace_app.file_gone");
    expect(await why(pagePicture(a.deps, as(other), ref, 96))).toBe("workspace_app.file_gone");
    // What they are shown themselves is theirs.
    expect((await bytes((await show("a.png", other)).ref, other)).length).toBe(PNG.length);
  });

  test("in another app of the same person's", async () => {
    await open();
    await photo("a.png");
    const { ref } = await show("a.png");
    await a.f.db
      .insert(workspaceApps)
      .values({ orgId: a.f.org.id, handle: "another", name: "Another", ownerUserId: a.f.owner.id });
    expect(await why(openPageFile(a.deps, { ...as(), app: "another" }, ref))).toBe("workspace_app.file_gone");
  });

  test("once it is an hour old", async () => {
    await open();
    await photo("a.png");
    const { ref } = await show("a.png");
    a.later(49 * 60_000);
    expect(await why(bytes(ref))).toBe("done");
    a.later(11 * 60_000);
    expect(await why(bytes(ref))).toBe("workspace_app.file_ref_over");
  });

  test("made up, or changed by a letter", async () => {
    await open();
    await photo("a.png");
    const { ref } = await show("a.png");
    const [says = "", mac = ""] = ref.split(".");
    const later = JSON.parse(Buffer.from(says, "base64url").toString());
    later[2] += HOUR;
    const changed = Buffer.from(JSON.stringify(later)).toString("base64url");
    for (const one of ["", ".", "x.y", says, `${says}.`, `${changed}.${mac}`, `${ref}.x`, "é".repeat(2000)])
      expect([one, await why(bytes(one))]).toEqual([one, "workspace_app.file_gone"]);
  });

  test("for a member who may not use the app any more", async () => {
    await open();
    await photo("a.png");
    const other = await colleague();
    const { ref } = await show("a.png", other);
    await a.f.db.delete(workspaceAppAudience).where(eq(workspaceAppAudience.userId, other));
    expect(await why(bytes(ref, other))).toBe("workspace_app.not_open");
    await let_(other);
    await a.f.db
      .delete(schema.organizationMembers)
      .where(and(eq(schema.organizationMembers.userId, other), eq(schema.organizationMembers.orgId, a.f.org.id)));
    expect(await why(bytes(ref, other))).not.toBe("done");
  });

  test("of a file that was replaced or deleted; one that was moved is the same file", async () => {
    await open();
    for (const path of ["a.png", "b.png", "c.png"]) await photo(path);
    const [first, second, third] = [await show("a.png"), await show("b.png"), await show("c.png")];
    await photo("a.png");
    await act(`await ctx.files.delete("b.png"); await ctx.files.move("c.png", "d.png")`);
    expect(await why(bytes(first.ref))).toBe("workspace_app.file_gone");
    expect(await why(bytes(second.ref))).toBe("workspace_app.file_gone");
    expect(await why(bytes(third.ref))).toBe("done");
  });

  test("of an Archived app; a Paused one still shows its own", async () => {
    await open();
    await photo("a.png");
    const { ref } = await show("a.png");
    await changeAppState(a.deps, as(), "pause");
    expect(await why(bytes(ref))).toBe("done");
    expect(await why(bytes((await show("a.png")).ref))).toBe("done");
    await changeAppState(a.deps, as(), "archive");
    expect(await why(bytes(ref))).toBe("workspace_app.archived");
    expect(await why(pagePicture(a.deps, as(), ref, 96))).toBe("workspace_app.archived");
  });

  test("that is a folder's, and no folder takes what is a file's", async () => {
    await open();
    await photo("a.png");
    expect(await why(bytes(await folder("in/")))).toBe("workspace_app.file_gone");
    const { ref } = await show("a.png");
    expect(await why(startPageUpload(a.deps, as(), { to: ref, name: "b", size: 1 }))).toBe("workspace_app.no_folder");
  });

  test("a page that asks for thousands of pictures is told to wait", async () => {
    await open();
    await photo("a.png");
    const { ref } = await show("a.png");
    for (let i = 0; i < APP_PAGE_PICTURES_A_MINUTE; i++) await pagePicture(a.deps, as(), ref, 96);
    expect(await why(pagePicture(a.deps, as(), ref, 96))).toBe("rate_limited");
  });

  test("what isn't a picture gives the page nothing, however it is called", async () => {
    await open();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;
    await act(`await ctx.files.write("a.svg", ${JSON.stringify(svg)}); await ctx.files.write("b.png", "<html>")`);
    for (const path of ["a.svg", "b.png"])
      expect(await pagePicture(a.deps, as(), (await show(path)).ref, 960)).toBeNull();
  });
});

describe("how long a sound plays", () => {
  const sound = async (name: string) =>
    new Uint8Array(await Bun.file(`${import.meta.dir}/fixtures/sounds/${name}`).arrayBuffer());
  const length = async (path: string) => pageSoundLength(a.deps, as(), (await show(path)).ref);

  test("is what its bytes say, read once and kept with the file", async () => {
    await open();
    const { path } = await pick(
      await folder("in/"),
      "recording.webm",
      await sound("chromium.webm"),
      undefined,
      "audio/webm",
    );
    const { ref } = await show(path);
    let reads = 0;
    const get = store.get.bind(store);
    store.get = (...its) => {
      reads++;
      return get(...its);
    };
    const [first, again] = [await pageSoundLength(a.deps, as(), ref), await pageSoundLength(a.deps, as(), ref)];
    expect(first).toBeGreaterThan(2800);
    expect(first).toBeLessThan(3300);
    expect([again, reads]).toEqual([first, 1]);
  });

  test("of what is no sound, or doesn't say, is none", async () => {
    await open();
    await photo("a.png");
    await act(`await ctx.files.write("b.ogg", "OggS but nothing else")`);
    expect([await length("a.png"), await length("b.ogg"), await length("b.ogg")]).toEqual([null, null, null]);
  });

  test("is told to nobody the sound wasn't shown to", async () => {
    await open();
    await act(`await ctx.files.write("b.ogg", "OggS")`);
    const { ref } = await show("b.ogg");
    const other = await colleague();
    expect(await why(pageSoundLength(a.deps, as(other), ref))).toBe("workspace_app.file_gone");
    expect(await why(pageSoundLength(a.deps, as(), `x${ref}`))).toBe("workspace_app.file_gone");
  });
});

describe("a file of a place of the workspace", () => {
  let p: PlacesApp;
  const its = (id: string): Promise<Shown> => p.look(`return ctx.needs.papers.show("${id}")`);
  const read = async (ref: string) => {
    const { read, size, name } = await openPageFile(p.a.deps, p.a.asking, ref);
    return [name, await new Response(await read(0, size)).text()];
  };
  const placed = async () => {
    p = await placesApp(sandbox);
    a = p.a;
  };

  test("is shown for as long as the app reads it there", async () => {
    await placed();
    const { id } = await p.file({ folderId: p.papers, title: "Invoice" });
    const elsewhere = await p.file({ title: "Salaries" });
    expect(await p.look(`return ctx.needs.papers.show(["${elsewhere.id}", "no", "${id}"])`)).toMatchObject([
      null,
      null,
      { size: 5 },
    ]);
    const { ref } = await its(id);
    expect((await read(ref))[1]).toBe("bytes");
    await p.f.db.update(schema.artifacts).set({ folderId: null }).where(eq(schema.artifacts.id, id));
    expect(await why(read(ref))).toBe("workspace_app.file_gone");
  });

  test("ends with the place, and while the app is paused", async () => {
    await placed();
    const { id } = await p.file({ folderId: p.papers, title: "Invoice" });
    const { ref } = await its(id);
    await changeAppState(p.a.deps, p.a.asking, "pause");
    expect(await why(read(ref))).toBe("workspace_app.paused");
    await changeAppState(p.a.deps, p.a.asking, "resume");
    expect(await why(read(ref))).toBe("done");
    await changeAppAccess(p.a.deps, p.a.asking, { changes: [], placesOut: ["papers"] });
    expect(await why(read(ref))).toBe("workspace_app.file_gone");
  });
});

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

describe("a file a person adds", () => {
  for (const [name, make] of Object.entries({
    memory: undefined,
    "a bucket": s3,
    PostgreSQL: (f: ExecutionsApp["f"]) => createPostgresBlobStore(f.db),
  }))
    test(`comes in parts to ${name} and is the app's once all of it did`, async () => {
      await open(make);
      const data = new Uint8Array((name === "PostgreSQL" ? 2 : 17) * MiB + 5).map((_, i) => (i * 7) % 251);
      const to = await folder("in/42/");
      const up = await startPageUpload(a.deps, as(), { to, name: "scan.bin", size: data.length });
      expect([up.parts, up.received]).toEqual([3, []]);
      const its = pageUpload(a.deps, as(), up.id);
      const part = (n: number) => its.take(n, async () => data.slice((n - 1) * up.partSize, n * up.partSize));
      await part(3);
      await part(1);
      expect((await its.soFar()).received).toEqual([1, 3]);
      expect(await why(its.finish())).toBe("upload.incomplete");
      expect(await look(`return ctx.files.list("in/")`)).toMatchObject({ files: [] });
      await part(2);
      const kept = { path: "in/42/scan.bin", name: "scan.bin", type: "application/octet-stream", size: data.length };
      expect(await its.finish()).toEqual(kept);
      // Its answer was lost, and it is asked again.
      expect(await its.finish()).toEqual(kept);
      const sha256 = new Bun.CryptoHasher("sha256").update(data).digest("hex");
      expect(await look(`return ctx.files.stat("in/42/scan.bin")`)).toEqual({ ...kept, sha256 });
      expect(await bytes((await show("in/42/scan.bin")).ref)).toEqual(data);
    });

  test("keeps its name, and one that is there already stays: the new one gets a number", async () => {
    await open();
    await photo("in/image.png");
    const to = await folder("in/");
    const words = new TextEncoder().encode("words");
    const paths = [];
    for (const name of ["image.png", "image.png", "../../etc/passwd", "notes", "notes", ".env", ".env"])
      paths.push((await pick(to, name, name.endsWith("png") ? PNG : words)).path);
    expect(paths).toEqual([
      "in/image (2).png",
      "in/image (3).png",
      "in/passwd",
      "in/notes",
      "in/notes (2)",
      "in/.env",
      "in/.env (2)",
    ]);
    const long = await pick(to, `${"é".repeat(400)}.png`, PNG);
    expect(Buffer.byteLength(long.path)).toBeLessThanOrEqual(512);
    expect(long.name).toEndWith("é.png");
  });

  test("is what its bytes are, and one with nothing in it is a file too", async () => {
    await open();
    const to = await folder("in/");
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect(await pick(to, "photo.png", html, undefined, "image/png")).toMatchObject({
      type: "application/octet-stream",
    });
    expect(await pick(to, "scan", PNG)).toMatchObject({ type: "image/png", width: 2 });
    expect(await pick(to, "nothing.txt", new Uint8Array())).toMatchObject({ size: 0 });
  });

  test("goes nowhere but under the folder the app named for that person", async () => {
    await open();
    const other = await colleague();
    const to = await folder("in/");
    expect(await why(pick(to, "a", PNG, other))).toBe("workspace_app.no_folder");
    expect(await why(pick("in/", "a", PNG))).toBe("workspace_app.no_folder");
    const up = await startPageUpload(a.deps, as(), { to, name: "a", size: PNG.length });
    for (const doing of [
      put(up.id, PNG, other),
      pageUpload(a.deps, as(other), up.id).finish(),
      pageUpload(a.deps, as(other), up.id).soFar(),
      pageUpload(a.deps, as(other), up.id).links([1]),
      pageUpload(a.deps, as(other), up.id).cancel(),
    ])
      expect(await why(doing)).toBe("upload.not_found");
    a.later(HOUR);
    expect(await why(pick(to, "a", PNG))).toBe("workspace_app.file_ref_over");
    for (const wrong of ["in", "", "/", "a//", "../"]) expect(await why(folder(wrong))).not.toBe("done");
  });

  test("isn't taken by a Paused app, also in the middle, nor from who may not use it", async () => {
    await open();
    const other = await colleague();
    const to = await folder("in/", other);
    const up = await startPageUpload(a.deps, as(other), { to, name: "a", size: PNG.length });
    await changeAppState(a.deps, as(), "pause");
    expect(await why(put(up.id, PNG, other))).toBe("workspace_app.paused");
    expect(await why(pageUpload(a.deps, as(other), up.id).finish())).toBe("workspace_app.paused");
    expect(await why(pick(to, "b", PNG, other))).toBe("workspace_app.paused");
    await changeAppState(a.deps, as(), "resume");
    await a.f.db.delete(workspaceAppAudience).where(eq(workspaceAppAudience.userId, other));
    expect(await why(put(up.id, PNG, other))).toBe("workspace_app.not_open");
    expect(await why(pick(to, "b", PNG, other))).toBe("workspace_app.not_open");
  });

  test("larger than the most is refused before any of it comes, and a part that isn't as said too", async () => {
    await open();
    const to = await folder("in/");
    const start = (size: number) => startPageUpload(a.deps, as(), { to, name: "a", size });
    expect(await why(start(APP_FILE_BYTES + 1))).toBe("workspace_app.file_too_large");
    expect(await left()).toBe(0);
    const up = await start(PNG.length);
    const its = pageUpload(a.deps, as(), up.id);
    expect(await why(its.take(1, async () => new Uint8Array(PNG.length + 1)))).toBe("upload.part_size");
    expect(await why(its.take(2, async () => PNG))).toBe("upload.no_such_part");
    expect(await why(its.finish())).toBe("upload.incomplete");
  });

  test("a workspace with no room says so in its own words", async () => {
    await open();
    const none = { members: null, membersMax: null, payerUserId: null, storageBytes: 10, uploadBytesPerDay: null };
    const others = { platformUsdPerMonth: null, connectorUsdPerMonth: null, biggerComputer: null, biggerDisk: null };
    await setOrgLimits(a.f.db, a.f.org.id, { ...none, ...others, mcpCallsPer10Min: null });
    expect(await why(pick(await folder("in/"), "a", PNG))).toBe("storage.full");
  });

  test("that is cancelled leaves nothing, and one that is there stays", async () => {
    await open();
    const to = await folder("in/");
    const up = await startPageUpload(a.deps, as(), { to, name: "a", size: PNG.length });
    await put(up.id, PNG);
    await pageUpload(a.deps, as(), up.id).cancel();
    expect(await why(pageUpload(a.deps, as(), up.id).finish())).toBe("upload.not_found");
    expect(await a.f.db.$count(workspaceAppStoredFiles)).toBe(0);
    const { id } = await startPageUpload(a.deps, as(), { to, name: "a", size: PNG.length });
    await put(id, PNG);
    await pageUpload(a.deps, as(), id).finish();
    await pageUpload(a.deps, as(), id).cancel();
    expect(await show("in/a")).toMatchObject({ name: "a" });
  });

  test("one person has only so many on their way, and what is left behind is swept", async () => {
    await open();
    const to = await folder("in/");
    const start = () => startPageUpload(a.deps, as(), { to, name: "a", size: 1 });
    for (let i = 0; i < APP_PICKED_OPEN; i++) await start();
    expect(await why(start())).toBe("upload.too_many");
    a.deps.rateLimiter = createMemoryRateLimiter();
    const sweep = (later: number) => sweepStoredFiles({ ...a.deps, now: () => new Date(Date.now() + later) });
    await sweep(2 * HOUR);
    expect(await left()).toBe(APP_PICKED_OPEN);
    await sweep(7 * HOUR);
    expect(await left()).toBe(0);
    expect(await why(start())).toBe("done");
  });

  test("a page that lists the folder hears of it", async () => {
    await open();
    const code = `return (await ctx.files.list("in/")).files.length`;
    const watched = await callFromPage(a.deps, as(), { tool: "look", input: { code }, watch: true });
    const to = await folder("in/");
    await pick(to, "a", PNG);
    const reader = { orgId: a.f.org.id, appId: a.app.id, userId: a.f.owner.id };
    expect(await a.deps.watchers.stale(reader, [{ id: 7, seen: watched.seen ?? "" }])).toEqual([7]);
  });
});
