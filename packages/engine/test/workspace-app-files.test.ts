/** A Workspace app whose files the storage lost, as after a restore of the database alone (ADR 0404 §13). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  type BlobStoreResolver,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, isNull, like, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import { SealedValueError } from "../src/crypto";
import {
  type AppPageDeps,
  type AppVersionDeps,
  appChanged,
  BusyJobError,
  callFromPage,
  checkAppFiles,
  createAppWatchers,
  drainOutbox,
  managedApps,
  openAppPage,
  setAppsOn,
  submitAppVersion,
  sweepLostAppFiles,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { APP_FILES_JOB } from "../src/workspace-apps/files";
import { type Fixture, setup } from "./fixtures";

const { auditLog, notifications, workspaceAppFiles, workspaceApps, workspaceAppVersionFiles } = schema;
const APP = {
  "index.ts": `import { defineApp, query, z } from "@agenteschat/app";
export default defineApp({ name: "Orders", description: "Keeps the orders", language: "en", tools: {
  list: query({ description: "Reads", input: z.object({}) }, async () => ["one"]),
} });
`,
  "page.tsx": "export default function Page() { return <p>Hello</p>; }\n",
};

const sandbox = createFakeAppSandbox();
let built: ReturnType<typeof sandbox.build> | undefined;
afterAll(() => sandbox.close());

let f: Fixture;
let store: ReturnType<typeof createMemoryBlobStore>;
let deps: AppPageDeps & AppVersionDeps & { pubsub: Fixture["pubsub"] };
/** What stands in the way of a build, if anything. */
let builds: AppVersionDeps["appSandbox"]["build"] | null;
let id: string;
const asking = () => ({ orgId: f.org.id, userId: f.owner.id, app: "orders" });
beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  store = createMemoryBlobStore();
  builds = null;
  deps = {
    db: f.db,
    blobs: singleStoreResolver(store),
    // A process of its own for each call: none has the Version's code already.
    appSandbox: {
      ...sandbox,
      call: async (call) => {
        await call.program();
        return sandbox.call(call);
      },
      build: (build) => {
        if (builds) return builds(build);
        built ??= sandbox.build(build);
        return built;
      },
    },
    rateLimiter: createMemoryRateLimiter(),
    watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
    pubsub: f.pubsub,
  };
  const [row] = await f.db
    .insert(workspaceApps)
    .values({ orgId: f.org.id, handle: "orders", name: "Orders", ownerUserId: f.owner.id })
    .returning();
  id = row?.id as string;
  const by = { userId: f.owner.id };
  const kept = await submitAppVersion(deps, {
    orgId: f.org.id,
    appId: id,
    base: null,
    files: source(APP),
    message: "First",
    by,
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  await settle();
});
afterEach(async () => {
  setAppsOn(false);
  await f.close();
});

/** What the jobs do once something is kept. */
const settle = () =>
  drainOutbox(f.db, {
    [APP_CHANGED_JOB]: ({ payload, orgId }) =>
      appChanged(deps, { id: String(payload.appId), orgId: String(orgId) }, payload),
    [APP_FILES_JOB]: ({ payload, orgId }) =>
      checkAppFiles({ ...deps, haltOn: async () => {} }, { id: String(payload.appId), orgId: String(orgId) }),
  });
const keysOf = async (...roles: schema.WorkspaceAppFileRole[]) =>
  (
    await f.db
      .select({ key: workspaceAppFiles.blobKey, role: workspaceAppVersionFiles.role })
      .from(workspaceAppFiles)
      .innerJoin(workspaceAppVersionFiles, eq(workspaceAppVersionFiles.fileId, workspaceAppFiles.id))
  ).flatMap(({ key, role }) => (roles.includes(role) ? [key] : []));
/** Takes files of these roles out of the storage; what puts them back. */
async function lose(...roles: schema.WorkspaceAppFileRole[]) {
  const kept: [string, Uint8Array][] = [];
  for (const key of await keysOf(...roles)) {
    kept.push([key, (await store.get(key))?.body as Uint8Array]);
    await store.delete(key);
  }
  return async () => {
    for (const [key, body] of kept) await store.put(key, body, { contentType: "application/octet-stream" });
  };
}
const call = async () => {
  const answer = await callFromPage(deps, asking(), { tool: "list", input: {}, watch: false });
  return answer.ok ? answer.value : answer.error;
};
const paused = { code: "paused", reason: "files", retryable: false };
const standing = async () => (await managedApps(f.db, { orgId: f.org.id, userId: f.owner.id }))[0]?.standing.state;
const inbox = async () =>
  (
    await f.db
      .select({ latest: notifications.latest })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, f.owner.id),
          isNull(notifications.doneAt),
          like(notifications.kind, "workspace_app%"),
        ),
      )
  ).map(({ latest }) => (latest as { reason?: string }).reason);

describe("a live app whose code the storage lost", () => {
  test("is built again from its source, and goes on by itself", async () => {
    await lose("program", "page", "map");
    expect(await call()).toEqual(paused);
    expect(await standing()).toBe("paused");
    await settle();
    expect(await call()).toEqual(["one"]);
    expect(await standing()).toBe("live");
    expect((await openAppPage(deps, asking())).page?.script).toContain("agentesPage");
    expect(await inbox()).toEqual([]);
    const audited = await f.db
      .select({ action: auditLog.action, details: auditLog.details })
      .from(auditLog)
      .where(like(auditLog.action, "workspace_app.%"))
      .orderBy(auditLog.createdAt, auditLog.id);
    expect(audited.map(({ action, details }) => [action, details.reason]).slice(-2)).toEqual([
      ["workspace_app.paused", "files"],
      ["workspace_app.resumed", "files"],
    ]);
  });

  test("with its source gone too is Paused, says why on its page and to its owner, until the files are back", async () => {
    const back = await lose("source", "program", "page", "map");
    expect(await openAppPage(deps, asking())).toMatchObject({
      page: null,
      without: "files_lost",
      standing: { state: "paused", reason: "files", resumable: false },
    });
    await settle();
    expect(await call()).toEqual(paused);
    expect(await inbox()).toEqual(["files"]);
    await sweepLostAppFiles(f.db);
    await settle();
    expect(await standing()).toBe("paused");
    await back();
    await sweepLostAppFiles(f.db);
    await settle();
    expect(await standing()).toBe("live");
    expect(await call()).toEqual(["one"]);
    expect(await inbox()).toEqual([]);
  });

  test("waits for an App sandbox that is away, and stays Paused where its source builds to something else by now", async () => {
    await lose("program");
    expect(await call()).toEqual(paused);
    builds = async () => ({ ok: false, error: { code: "unreachable", retryable: true } });
    const mend = () => checkAppFiles({ ...deps, haltOn: async () => {} }, { id, orgId: f.org.id });
    await expect(mend()).rejects.toBeInstanceOf(BusyJobError);
    builds = async () => ({ ok: false, problems: [{ stage: "types", text: "no such thing" }] }) as never;
    await mend();
    expect(await standing()).toBe("paused");
    builds = null;
    await mend();
    expect(await standing()).toBe("live");
  });
});

test("a file of an app that somebody changed in the storage never runs", async () => {
  let changed = 0;
  for (const key of await keysOf("program")) {
    const text = new TextDecoder().decode((await store.get(key))?.body);
    if (!text.includes('"one"')) continue;
    changed++;
    const planted = new TextEncoder().encode(text.replace('"one"', '"planted"'));
    await store.put(key, planted, { contentType: "application/octet-stream" });
  }
  expect(changed).toBe(1);
  expect(await call()).toEqual(paused);
  await settle();
  expect(await call()).toEqual(["one"]);
});

test("an app in a workspace's own bucket is Paused while the server can't open the bucket's key, and goes on once it is connected again", async () => {
  const its = Bun.randomUUIDv7();
  await f.db.update(workspaceAppFiles).set({ storageConfigId: its });
  // Restored without the server's secret: the bucket is there, its key is sealed by another.
  let connected: string | null = null;
  const resolver: BlobStoreResolver = {
    async forOrg() {
      if (!connected) throw new SealedValueError("sealed by another key");
      return { store, prefix: "", storageConfigId: connected };
    },
    async forConfig(_org, config) {
      if (config !== connected) throw new SealedValueError("sealed by another key");
      return store;
    },
  };
  deps.blobs = resolver;
  expect(await call()).toEqual(paused);
  await settle();
  expect(await standing()).toBe("paused");
  connected = Bun.randomUUIDv7();
  await sweepLostAppFiles(f.db);
  await settle();
  expect(await standing()).toBe("live");
  expect(await call()).toEqual(["one"]);
});

test("a storage that doesn't answer pauses nothing", async () => {
  const { get } = store;
  store.get = async () => {
    throw new Error("connection refused");
  };
  await expect(callFromPage(deps, asking(), { tool: "list", input: {}, watch: false })).rejects.toThrow("refused");
  await expect(checkAppFiles({ ...deps, haltOn: async () => {} }, { id, orgId: f.org.id })).rejects.toThrow("refused");
  store.get = get;
  expect(await standing()).toBe("live");
});
