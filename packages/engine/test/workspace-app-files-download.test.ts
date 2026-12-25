/** A person takes an app's files out, all of them or one folder's (ADR 0415 §11, ADR 0414). */
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { type BlobStore, createMemoryBlobStore, StorageError, singleStoreResolver } from "@agenteschat/adapters";
import { desc, eq, schema } from "@agenteschat/db";
import {
  appDownloadFile,
  appFolders,
  appsWithData,
  askAppDownload,
  createJobHandlers,
  createRole,
  processOutbox,
  removeMember,
  setMemberRoles,
} from "../src/index";
import { readZip } from "../src/zip";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";

const { auditLog, organizations, workspaceAppDatabases, workspaceAppDownloads, workspaceAppStoredFiles } = schema;
const HOUR = 3600_000;

const INDEX = `${PRELUDE}
Object.assign(tools, {
  act: mutation({ description: "Runs code", input: z.object({ code: z.string() }) }, (ctx, { code }) =>
    new (Object.getPrototypeOf(async () => {}).constructor)("ctx", code)(ctx)),
});
export default app({});
`;
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
let store: BlobStore;
/** What stands between the store and whoever reads a file of the app's. */
let reading: (key: string) => Promise<void> | void;
beforeEach(async () => {
  reading = () => {};
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES }, undefined, () => {
    const kept = createMemoryBlobStore();
    store = kept;
    return singleStoreResolver({
      ...kept,
      async get(key) {
        if (key.includes("/files/")) await reading(key);
        return kept.get(key);
      },
    });
  });
});
afterEach(() => a.close());

const act = (code: string) => a.call("act", { code });
const by = (userId = a.f.owner.id) => ({ orgId: a.app.orgId, appId: a.app.id, userId, what: "files" as const });
const ask = (folder: string | null = null, userId?: string) => askAppDownload(a.deps, { ...by(userId), folder });
const work = (at = new Date()) =>
  processOutbox(
    a.f.db,
    createJobHandlers({ ...a.f.jobDeps, artifacts: { ...a.f.artifactDeps, blobs: a.deps.blobs } }),
    { workerId: "t", now: at },
  );
const mine = async (userId = a.f.owner.id) =>
  (await appsWithData(a.f.db, { orgId: a.app.orgId, userId })).find(({ id }) => id === a.app.id);
/** Every file of the person's zip, as they would open it. */
async function opened(userId?: string) {
  const file = await appDownloadFile(a.deps, by(userId));
  const bytes = (await store.get(file.key))?.body as Uint8Array;
  expect(bytes.length).toBe(file.size);
  const files = readZip(bytes, { maxFiles: 5000, maxBytes: 100 * 1024 * 1024 });
  for (const { data, path } of files) if (data.length > 1024 * 1024) expect(path).toBe("large.bin");
  return Object.fromEntries(files.map(({ path, data }) => [path, new TextDecoder().decode(data.subarray(0, 100))]));
}
const audited = () =>
  a.f.db
    .select({ action: auditLog.action, actorId: auditLog.actorId, details: auditLog.details })
    .from(auditLog)
    .where(eq(auditLog.action, "workspace_app.files_downloaded"))
    .orderBy(desc(auditLog.createdAt));
const stands = (set: Partial<typeof organizations.$inferInsert>) =>
  a.f.db.update(organizations).set(set).where(eq(organizations.id, a.app.orgId));

test("the owner gets every file, by its path, and no other", async () => {
  await act(`await ctx.files.write("cases/42/plan.txt", "hello"); await ctx.files.write("cases/42/empty", "");
    await ctx.files.write("large.bin", new Uint8Array(9 * 1024 * 1024).fill(65));
    await ctx.files.write("what?/con", "refused by Windows");
    await ctx.files.write("gone", "x"); await ctx.files.delete("gone")`);
  expect((await mine())?.files).toMatchObject({ count: 4, download: null });
  const asked = await ask();
  expect(asked).toMatchObject({ state: "making", folder: null, size: null });
  expect(appDownloadFile(a.deps, by())).rejects.toMatchObject({ code: "workspace_app.no_download" });
  // Asked again while it is being made, it is the same one, and another folder's waits for its end.
  expect((await ask("cases/")).id).toBe(asked.id);
  await work();

  expect(await opened()).toEqual({
    ...{ "cases/42/plan.txt": "hello", "cases/42/empty": "", "what_/con_": "refused by Windows" },
    "large.bin": "A".repeat(100),
  });
  expect((await appDownloadFile(a.deps, by())).filename).toMatch(/^long-work-files-\d{4}-\d\d-\d\d\.zip$/);
  expect((await mine())?.files?.download).toMatchObject({ state: "ready", leftOut: 0 });
  expect(await audited()).toEqual([
    {
      action: "workspace_app.files_downloaded",
      actorId: a.f.owner.id,
      details: { app: "Long work", handle: "long-work" },
    },
  ]);
  // Its tables are another file, which nobody asked for.
  expect((await mine())?.tables).toMatchObject({ download: null });
});

test("one folder's zip has the folder and what is under it, and says no name in the audit log", async () => {
  await act(`for (const path of ["cases/42/a", "cases/42/deep/b", "cases/421/c", "cases/42.txt", "d"])
    await ctx.files.write(path, path)`);
  await ask("cases/42/");
  await work();
  expect(await opened()).toEqual({ "42/a": "cases/42/a", "42/deep/b": "cases/42/deep/b" });
  expect(await audited()).toMatchObject([{ details: { app: "Long work", handle: "long-work", oneFolder: true } }]);
  expect(JSON.stringify(await a.f.db.select().from(auditLog))).not.toContain("cases/42");
  expect(ask("nothing/")).rejects.toMatchObject({ code: "workspace_app.file_gone" });
  expect(await audited()).toHaveLength(1);
});

test("folders are found a level at a time, and those under them aren't read", async () => {
  await act(`const paths = ["z", "a b/x", "a/1", "a/2/3", "a/2/4", "a0", "ação/x", "a%/x", "é/ü/1"];
    for (const path of paths) await ctx.files.write(path, "");
    for (let i = 0; i < 120; i++) await ctx.files.write("many/" + String(i).padStart(3, "0") + "/x", "")`);
  const folders = (asked?: Parameters<typeof appFolders>[2]) => appFolders(a.f.db, a.asking, asked);
  expect(await folders()).toEqual({ folders: ["a b/", "a%/", "a/", "ação/", "many/", "é/"], next: null });
  expect((await folders({ inside: "a/" })).folders).toEqual(["a/2/"]);
  expect((await folders({ inside: "é/" })).folders).toEqual(["é/ü/"]);
  expect((await folders({ inside: "a/2/" })).folders).toEqual([]);
  const first = await folders({ inside: "many/" });
  expect([first.folders.length, first.next]).toEqual([100, "many/099/"]);
  const second = await folders({ inside: "many/", after: first.next as string });
  expect([second.folders.length, second.folders[0], second.next]).toEqual([20, "many/100/", null]);
});

test("more files than a page, and one that changes or goes while the zip is written", async () => {
  // Over several calls: one has 30 seconds, which a busy computer may take over all of them.
  for (let from = 0; from < 1100; from += 220)
    await act(`await Promise.all(Array.from({ length: 220 }, (_, i) =>
      ctx.files.write("n/" + String(${from} + i).padStart(4, "0"), "old")))`);
  await ask();
  let turned = false;
  reading = async () => {
    if (turned) return;
    turned = true;
    await act(`await ctx.files.write("n/0005", "new"); await ctx.files.delete("n/0006");
      await ctx.files.write("n/1099", "new"); await ctx.files.delete("n/1098"); await ctx.files.write("n/9999", "new")`);
  };
  await work();
  const files = await opened();
  // What the page before had is there as it was, and what came later as it is.
  expect([files["n/0005"], files["n/0006"], files["n/1099"], files["n/9999"]]).toEqual(["old", "old", "new", "new"]);
  expect(files["n/1098"]).toBeUndefined();
  expect(Object.keys(files)).toHaveLength(1100);
}, 120_000);

test("files the storage lost are left out, and it says how many", async () => {
  await act(`await ctx.files.write("a", "x"); await ctx.files.write("b", "x");
    await ctx.files.write("c", new Uint8Array(9 * 1024 * 1024))`);
  for (const { path, blobKey } of await a.f.db.select().from(workspaceAppStoredFiles))
    if (path !== "a") await store.delete(blobKey);
  await ask();
  await work();
  expect(await opened()).toEqual({ a: "x" });
  expect((await mine())?.files?.download).toMatchObject({ state: "ready", leftOut: 2 });
});

test("a store that breaks off is asked again, and one that stays away is tried later, then said to have failed", async () => {
  await act(`await ctx.files.write("a", "x")`);
  let left = 1;
  reading = () => {
    if (left-- > 0) throw new StorageError("network", "the bucket is out");
  };
  await ask();
  await work();
  expect(await opened()).toEqual({ a: "x" });

  await ask();
  left = 4;
  await work();
  expect((await mine())?.files?.download).toMatchObject({ state: "making" });
  await work(new Date(Date.now() + HOUR));
  expect(await opened()).toEqual({ a: "x" });

  await ask();
  store.parts.put = () => Promise.reject(new StorageError("network", "the bucket is out"));
  for (let hour = 0; hour < 5; hour++) await work(new Date(Date.now() + hour * HOUR));
  expect((await mine())?.files?.download).toMatchObject({ state: "failed" });
}, 60_000);

test("whoever manages the apps gets one too, in its audience or not, and nobody else does", async () => {
  await act(`await ctx.files.write("a", "x")`);
  const [keeper, bia] = [
    await addMember(a.f.db, a.app.orgId, "member"),
    await addMember(a.f.db, a.app.orgId, "member"),
  ];
  const role = await createRole(a.f.db, a.f.owner.id, a.app.orgId, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(a.f.db, a.f.owner.id, a.app.orgId, keeper.id, [role.id]);
  expect(ask(null, bia.id)).rejects.toMatchObject({ code: "workspace_app.not_found" });
  expect(appFolders(a.f.db, { ...a.asking, userId: bia.id })).rejects.toMatchObject({
    code: "workspace_app.not_found",
  });
  await ask(null, keeper.id);
  await work();
  expect(await opened(keeper.id)).toEqual({ a: "x" });
  // Each has their own.
  expect(appDownloadFile(a.deps, by())).rejects.toMatchObject({ code: "workspace_app.no_download" });
  // One who leaves before it is written gets none, and what was begun of it goes.
  await ask(null, keeper.id);
  await removeMember(a.f.db, a.f.owner.id, a.app.orgId, keeper.id);
  await work();
  expect(await a.f.db.select().from(workspaceAppDownloads)).toMatchObject([{ readyAt: null }]);
});

test("a hold, the days before a deletion and a database that isn't safe leave it open, a suspension doesn't", async () => {
  await act(`await ctx.files.write("a", "x")`);
  await a.f.db.update(workspaceAppDatabases).set({ broken: "its role may log in", brokenAt: new Date() });
  await stands({ standing: "hold", deletionRequestedAt: new Date(), deletionDueAt: new Date(Date.now() + 24 * HOUR) });
  await ask();
  await work();
  expect(await opened()).toEqual({ a: "x" });
  await ask();
  // Suspended while it is written: it ends there.
  reading = async () => void (await stands({ standing: "suspended" }));
  await work();
  expect(ask()).rejects.toMatchObject({ code: "org.suspended" });
  await stands({ standing: "active" });
  expect((await mine())?.files?.download).toMatchObject({ state: "failed" });
});

test("a zip stays a day though its files are gone, and goes with its app", async () => {
  await act(`await ctx.files.write("a", "x")`);
  await ask();
  await work();
  await act(`await ctx.files.delete("a")`);
  expect((await mine())?.files).toMatchObject({ count: 0, download: { state: "ready" } });
  const { key } = await appDownloadFile(a.deps, by());
  await work(new Date(Date.now() + 25 * HOUR));
  expect(await store.get(key)).toBeNull();
  expect((await mine())?.files).toBeNull();
  expect(ask()).rejects.toMatchObject({ code: "workspace_app.not_found" });
});
