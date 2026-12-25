import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  APP_BUILDS_AN_HOUR,
  APP_ORG_BUILDS_AN_HOUR,
  type AppSourceFile,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { eq, schema } from "@agenteschat/db";
import { APP, running, source } from "../../adapters/test/app-build-contract";
import { npmRegistry } from "../../adapters/test/npm-registry";
import {
  type AppSubmission,
  type AppSubmissionAnswer,
  type AppVersion,
  appVersionFiles,
  appVersionProgram,
  removeMember,
  requestReset,
  resetWorkspace,
  storageUsage,
  submitAppVersion,
  sweepStoredFiles,
} from "../src/index";
import { addMember, type Fixture, setup } from "./fixtures";

const registry = await npmRegistry([
  {
    name: "left",
    files: { "index.js": "exports.left = 'from the package';", "index.d.ts": "export const left: string;" },
    more: { types: "index.d.ts" },
  },
  { name: "asks", version: "2.0.0", files: { "index.js": 'require("inherits");' }, dependencies: { inherits: "*" } },
  { name: "inherits", version: "2.0.4" },
]);
const sandbox = createFakeAppSandbox({ npmRegistry: registry.url });
afterAll(async () => {
  await sandbox.close();
  await registry.stop();
});

let f: Fixture;
let store: ReturnType<typeof createMemoryBlobStore>;
let limiter: ReturnType<typeof createMemoryRateLimiter>;
let appId: string;
const newApp = async (handle: string) => {
  const [app] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle, name: handle, ownerUserId: f.owner.id })
    .returning();
  if (!app) throw new Error("no app");
  return app.id;
};
const deps = () => ({ db: f.db, blobs: singleStoreResolver(store), appSandbox: sandbox, rateLimiter: limiter });
beforeEach(async () => {
  f = await setup();
  store = createMemoryBlobStore();
  limiter = createMemoryRateLimiter();
  appId = await newApp("orders");
});
afterEach(async () => {
  sandbox.noMemoryForBuilds(false);
  await f.close();
});

const submit = (files: Record<string, string>, more: Partial<AppSubmission> = {}) =>
  submitAppVersion(deps(), {
    orgId: f.org.id,
    appId,
    base: null,
    files: source(files),
    message: "It starts",
    by: { userId: f.owner.id },
    ...more,
  });
const kept = (answer: AppSubmissionAnswer): AppVersion => {
  if (!answer.ok) throw new Error(JSON.stringify(answer.problems, null, 2));
  return answer.version;
};
const problemsOf = (answer: AppSubmissionAnswer) => {
  if (answer.ok) throw new Error("it was built");
  return answer.problems;
};
const texts = (files: AppSourceFile[]) =>
  Object.fromEntries(files.map(({ path, data }) => [path, new TextDecoder().decode(data)]));
const nothingKept = async () => {
  expect(await f.db.select().from(schema.workspaceAppVersions)).toEqual([]);
  expect(await f.db.select().from(schema.workspaceAppFiles)).toEqual([]);
  expect(await store.list("")).toEqual([]);
};

describe("a source that builds", () => {
  test("is a Version: its Declaration, what it was made with, and every file as it was", async () => {
    const files = {
      ...APP,
      "skills/closing/SKILL.md": "---\nname: closing\ndescription: How a day is closed\n---\nAdd it up.",
      "package.json": JSON.stringify({ dependencies: { left: "1.0.0" } }),
    };
    const version = kept(await submit(files, { by: { userId: f.owner.id, agentId: f.agent.id } }));
    expect(version).toMatchObject({
      number: 1,
      base: null,
      declaration: {
        name: "Orders",
        language: "en",
        skills: [{ name: "closing", description: "How a day is closed" }],
      },
      pieces: ["table"],
      madeWith: { protocol: 1, app: "1.0.0", kit: 1 },
      message: "It starts",
      by: { userId: f.owner.id, agentId: f.agent.id },
    });
    const of = { orgId: f.org.id, id: version.id };
    const { "bun.lock": lockfile, ...written } = texts(await appVersionFiles(deps(), of, "source"));
    expect(written).toEqual(files);
    expect(lockfile).toContain('"left"');
    expect((await appVersionFiles(deps(), of, "package")).map(({ path }) => path)).toEqual(["left/-/left-1.0.0.tgz"]);
    expect(Object.keys(texts(await appVersionFiles(deps(), of, "page")))).toEqual(["page.js"]);
    // Another workspace's reader finds none of it.
    expect(await appVersionFiles(deps(), { ...of, orgId: crypto.randomUUID() }, "source")).toEqual([]);
  });

  test("keeps which of its packages the platform replaced, and for whom", async () => {
    const files = {
      "index.ts": running("return 1;", 'import "asks";'),
      "package.json": JSON.stringify({ dependencies: { asks: "2.0.0" } }),
    };
    expect(kept(await submit(files)).replaced).toEqual([
      { name: "inherits", version: "2.0.4", askedBy: ["asks 2.0.0"] },
    ]);
  });

  test("runs from what was stored", async () => {
    const version = kept(await submit({ "index.ts": running('return "stored";') }));
    const answer = await sandbox.call({
      kind: "tool",
      name: "run",
      input: {},
      caller: { via: "agent" },
      version,
      program: () => appVersionProgram(deps(), version),
      ask: () => new Response(null, { status: 404 }),
    });
    expect(answer).toMatchObject({ ok: true, value: "stored" });
  });

  test("goes with its workspace, whether that is emptied or deleted", async () => {
    const rows = async () => [
      await f.db.select().from(schema.workspaceApps),
      await f.db.select().from(schema.workspaceAppVersions),
      await f.db.select().from(schema.workspaceAppVersionFiles),
      await f.db.select().from(schema.workspaceAppFiles),
    ];
    const blobs = singleStoreResolver(store);
    kept(await submit(APP));
    await requestReset(f.db, f.owner.id, f.org.id);
    expect(await resetWorkspace({ db: f.db, pubsub: f.pubsub, blobs }, f.org.id)).toBe(true);
    expect(await rows()).toEqual([[], [], [], []]);
    await sweepStoredFiles({ db: f.db, blobs });
    expect(await store.list("")).toEqual([]);

    appId = await newApp("orders");
    kept(await submit(APP));
    await f.db.delete(schema.organizations).where(eq(schema.organizations.id, f.org.id));
    expect(await rows()).toEqual([[], [], [], []]);
  });

  test("shares with the Versions before it every file that didn't change", async () => {
    const first = kept(await submit(APP));
    const before = await store.list("");
    const files = { ...APP, "lib/total.ts": "export const total = (of: number[]) => of.length;\n" };
    const second = kept(await submit(files, { base: 1, message: "It counts" }));
    expect(second).toMatchObject({ number: 2, base: 1, message: "It counts" });

    const paths = async ({ id }: AppVersion) => {
      const rows = await f.db
        .select({
          role: schema.workspaceAppVersionFiles.role,
          path: schema.workspaceAppVersionFiles.path,
          file: schema.workspaceAppVersionFiles.fileId,
        })
        .from(schema.workspaceAppVersionFiles)
        .where(eq(schema.workspaceAppVersionFiles.versionId, id));
      return new Map(rows.map(({ role, path, file }) => [`${role} ${path}`, file]));
    };
    const [one, two] = [await paths(first), await paths(second)];
    expect(
      [...two]
        .filter(([path, file]) => one.get(path) !== file)
        .map(([path]) => path)
        .sort(),
    ).toEqual(["map app.js.map", "program app.js", "source lib/total.ts"]);
    expect(await store.list("")).toHaveLength(before.length + 3);
    // The first is as it was, and each byte counts once.
    expect(texts(await appVersionFiles(deps(), first, "source"))).toEqual(APP);
    const stored = await Promise.all(
      (await store.list("")).map(async (key) => (await store.get(key))?.body.byteLength ?? 0),
    );
    const bytes = stored.reduce((sum, size) => sum + size, 0);
    expect(await storageUsage(f.db, f.org.id)).toEqual({ usedBytes: bytes, uploadBytes24h: bytes });
  });
});

describe("a change that is refused keeps nothing", () => {
  test("with the compiler's own words for a type error", async () => {
    const [problem] = problemsOf(
      await submit({ ...APP, "lib/total.ts": "export const total = (of: number[]) => of.size;\n" }),
    );
    expect(problem?.kind).toBe("types");
    expect(problem?.text).toContain(
      "lib/total.ts(1,43): error TS2339: Property 'size' does not exist on type 'number[]'.",
    );
    await nothingKept();
  });

  test("what looks like a secret is refused by its line, and not said again", async () => {
    const key = `sk-${"a1b2".repeat(6)}`;
    const refused = problemsOf(
      await submit({
        "index.ts": running("return 1;", `const key = "${key}";`),
        "lib/portal.ts": 'export const portal = {\n  user: "ana",\n  clientSecret: "k3yboardCat",\n};\n',
        "lib/typed.ts": "const token: string = 'k3yboardCat';\nexport default token;\n",
        "notes/setup.txt": "Portal\nPORTAL_PASSWORD=k3yboardCat\n",
      }),
    );
    expect(refused.map(({ kind, file, line }) => [kind, file, line])).toEqual([
      ["secret", "index.ts", 2],
      ["secret", "lib/portal.ts", 3],
      ["secret", "lib/typed.ts", 1],
      ["secret", "notes/setup.txt", 2],
    ]);
    expect(JSON.stringify(refused)).not.toMatch(/k3yboardCat|a1b2/);
    await nothingKept();
  });

  test("a byte that is no letter hides no secret from the build", async () => {
    const data = Buffer.concat([Buffer.from("PORTAL_PASSWORD=k3yboardCat\n"), Buffer.from([0xff])]);
    const files = [...source({ "index.ts": running("return 1;") }), { path: "setup.txt", data }];
    expect(problemsOf(await submit({}, { files }))).toMatchObject([{ kind: "secret", file: "setup.txt", line: 1 }]);
  });

  test("code about secrets that holds none is no secret", async () => {
    const code = [
      "type Login = { password: string; token?: string };",
      'const labels = { password: "Password", token: "The token from step 2" };',
      'const login: Login = { password: labels.password, token: "YOUR_TOKEN_1" };',
      'const secretName = "PORTAL_TOKEN_2";',
      "const next = { token: `$" + "{secretName}-1` };",
    ].join("\n");
    const readme = "password: whoever connects the account types it in\ntoken: your-token-123\n";
    kept(await submit({ "index.ts": running("return [login, next];", code), "README.md": readme }));
  });

  test("a skill that agents could not be told of", async () => {
    const refused = problemsOf(
      await submit({
        ...APP,
        "skills/closing/SKILL.md": "Add it up.",
        "skills/opening/SKILL.md": "---\nname: start\ndescription: How a day starts\n---\nCount.",
        "skills/long/SKILL.md": `---\nname: long\ndescription: Too much\n---\n${"x".repeat(50_001)}`,
        "skills/empty/notes.md": "Nothing says what this is.",
      }),
    );
    expect(refused.map(({ kind, file }) => [kind, file])).toEqual([
      ["declaration", "skills/closing/SKILL.md"],
      ["declaration", "skills/empty/SKILL.md"],
      ["limit", "skills/long/SKILL.md"],
      ["declaration", "skills/opening/SKILL.md"],
    ]);
    await nothingKept();
  });

  test("one made from a Version that is no longer the newest", async () => {
    await expect(submit(APP, { base: 1 })).rejects.toMatchObject({ code: "workspace_app.stale_base" });
    kept(await submit(APP));
    await expect(submit(APP)).rejects.toMatchObject({ code: "workspace_app.stale_base", params: { newest: 1 } });
    // Another app's Versions, and another workspace's, are no Versions of this one.
    expect(kept(await submit(APP, { appId: await newApp("other") })).number).toBe(1);
  });

  test("the slower of two made from the same Version at once, with its files gone from the storage", async () => {
    const other = { ...APP, "lib/total.ts": "export const total = (of: number[]) => of.length;\n" };
    const both = await Promise.allSettled([submit(APP), submit(other)]);
    expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(both.find((one) => one.status === "rejected")).toMatchObject({
      reason: { code: "workspace_app.stale_base", params: { newest: 1 } },
    });
    const rows = await f.db.select({ key: schema.workspaceAppFiles.blobKey }).from(schema.workspaceAppFiles);
    expect((await store.list("")).sort()).toEqual(rows.map(({ key }) => key).sort());
  });

  test("one the workspace has no room for", async () => {
    await f.db
      .update(schema.organizations)
      .set({ limitStorageBytes: 1000 })
      .where(eq(schema.organizations.id, f.org.id));
    await expect(submit(APP)).rejects.toMatchObject({ code: "storage.full" });
    await nothingKept();
  });
});

describe("no build is made, and the source isn't blamed", () => {
  test("where the server had no memory for it", async () => {
    sandbox.noMemoryForBuilds(true);
    await expect(submit(APP)).rejects.toMatchObject({
      name: "UnavailableError",
      code: "workspace_app.no_memory",
      message: "The server has no memory free for builds. Nothing is wrong with the app: submit it again later.",
    });
    await nothingKept();
  });

  test("where the App sandbox is down", async () => {
    sandbox.down();
    await expect(submit(APP)).rejects.toMatchObject({ code: "workspace_app.not_building" });
    sandbox.up();
  });

  test("in a workspace on hold", async () => {
    await f.db
      .update(schema.organizations)
      .set({ standing: "hold", standingReason: "operator" })
      .where(eq(schema.organizations.id, f.org.id));
    await expect(submit(APP)).rejects.toMatchObject({ name: "OrgPausedError" });
  });

  test("in one put on hold while it was built", async () => {
    const appSandbox = {
      ...sandbox,
      build: async (asked: Parameters<typeof sandbox.build>[0]) => {
        const answer = await sandbox.build(asked);
        await f.db
          .update(schema.organizations)
          .set({ standing: "hold", standingReason: "operator" })
          .where(eq(schema.organizations.id, f.org.id));
        return answer;
      },
    };
    const change = { orgId: f.org.id, appId, base: null, message: "It starts", by: { userId: f.owner.id } };
    const submitted = submitAppVersion({ ...deps(), appSandbox }, { ...change, files: source(APP) });
    await expect(submitted).rejects.toMatchObject({ name: "OrgPausedError" });
    await nothingKept();
  });

  test("for someone who left the workspace while it was built", async () => {
    const asker = await addMember(f.db, f.org.id, "member", "bia");
    const appSandbox = {
      ...sandbox,
      build: async (asked: Parameters<typeof sandbox.build>[0]) => {
        const answer = await sandbox.build(asked);
        await removeMember(f.db, f.owner.id, f.org.id, asker.id);
        return answer;
      },
    };
    const change = { orgId: f.org.id, appId, base: null, message: "It starts", by: { userId: asker.id } };
    const submitted = submitAppVersion({ ...deps(), appSandbox }, { ...change, files: source(APP) });
    await expect(submitted).rejects.toMatchObject({ code: "workspace_app.not_found" });
    await nothingKept();
  });

  test("past an app's builds in an hour, and past its workspace's", async () => {
    const hour = { windowMs: 3_600_000 };
    const spend = async (key: string, limit: number) => {
      for (let i = 0; i < limit; i++) await limiter.consume(`workspace-app-build:${key}`, { limit, ...hour });
    };
    await spend(`app:${appId}`, APP_BUILDS_AN_HOUR);
    await expect(submit(APP)).rejects.toMatchObject({ name: "TooManyError", code: "rate_limited" });
    const other = { appId: await newApp("other") };
    kept(await submit({ "index.ts": running("") }, other));
    await spend(`org:${f.org.id}`, APP_ORG_BUILDS_AN_HOUR - 1);
    await expect(submit(APP, { ...other, base: 1 })).rejects.toMatchObject({ code: "rate_limited" });
  });
});
