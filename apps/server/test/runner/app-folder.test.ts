/** The folder an agent edits a Workspace app's source in (ADR 0412 §2), as the runner keeps it: what stands in one is hostile. */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  APP_FOLDER_LIMITS,
  APP_FOLDERS,
  type AppFolderReply,
  type AppFolderRequest,
} from "@agenteschat/adapters/app-folder";
import type { MachineRequest } from "@agenteschat/adapters/machine-protocol";
import { sealSecret, secretAad } from "@agenteschat/adapters/secret-box";
import { type HandlerContext, handleRequest, type RequestScope } from "../../runner/handlers";
import { errorCode, removeDirs, tempDir } from "./helpers";

setDefaultTimeout(60_000);
const dirs: string[] = [];
afterEach(() => removeDirs(dirs));

const posix = process.platform !== "win32";
const ANA = { id: "0193aaaa-bbbb-7ccc-8ddd-eeeeffff0000", handle: "dev", name: "Dev" };
const BIA = { id: "0194cccc-bbbb-7ccc-8ddd-eeeeffff0000", handle: "ops", name: "Ops" };
const ORDERS = "orders-1a2b3c4d";
const scope = (): RequestScope => ({ signal: new AbortController().signal, output: () => {} });
const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const b64 = (text: string) => Buffer.from(text).toString("base64");

function setup() {
  const [ws, outside, secrets] = [tempDir("ws-"), tempDir("out-"), tempDir("sec-")];
  dirs.push(ws, outside, secrets);
  const ctx = {
    ...{ workspaceReal: ws, exec: true, token: "agm_x", secretsDir: secrets, paused: () => false },
    access: () => ({ folders: [], tools: { claude: true, codex: false, commands: true } }),
  } as HandlerContext;
  const ask = (request: AppFolderRequest, { folder = ORDERS, agent = ANA } = {}) =>
    handleRequest(
      ctx,
      { op: "app.folder", folder, agent, ...request } as MachineRequest,
      scope(),
    ) as Promise<AppFolderReply>;
  const list = async (of?: Parameters<typeof ask>[1]) => {
    const { files = [], others = [], ...rest } = await ask({ action: "list" }, of);
    return { ...rest, files: files.map((one) => one.path).sort(), others };
  };
  const write = (files: Record<string, string>, of?: Parameters<typeof ask>[1]) =>
    ask(
      {
        ...{ action: "write", remove: [] },
        files: Object.entries(files).map(([at, text]) => ({ path: at, base64: b64(text), over: null })),
      },
      of,
    );
  return { ctx, ask, list, write, outside };
}
const put = (file: string, content: string | Buffer) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
};

test("what is written is listed with its hash and read back, by its place in the agent's own folder", async () => {
  const { ask, list, write, ctx } = setup();
  expect(await list()).toMatchObject({ exists: false, files: [] });
  expect(existsSync(path.join(ctx.workspaceReal, "dev-0193aaaa", APP_FOLDERS))).toBe(false);

  const { path: at, kept } = await write({ "source/index.ts": "export {};\n", "reference/app.json": "{}" });
  expect(kept).toEqual([]);
  expect(at).toBe(path.join(ctx.workspaceReal, "dev-0193aaaa", APP_FOLDERS, ORDERS));
  expect(readFileSync(path.join(at, "source/index.ts"), "utf8")).toBe("export {};\n");
  const { files } = await ask({ action: "list" });
  expect(files).toContainEqual({ path: "source/index.ts", size: 11, sha256: sha("export {};\n") });
  expect(await ask({ action: "read", paths: ["source/index.ts"] })).toMatchObject({
    read: [{ path: "source/index.ts", base64: b64("export {};\n") }],
  });
  // No half-written file stays beside them.
  expect(readdirSync(path.join(at, "source"))).toEqual(["index.ts"]);
});

test("two agents, and two apps of one agent, never share a folder; an app's new handle finds the one it had", async () => {
  const { list, write } = setup();
  const ana = await write({ "source/a.ts": "a" });
  const bia = await write({ "source/b.ts": "b" }, { agent: BIA });
  const other = await write({ "source/c.ts": "c" }, { folder: "orders-99999999" });
  expect(new Set([ana.path, bia.path, other.path]).size).toBe(3);
  expect((await list({ agent: BIA })).files).toEqual(["source/b.ts"]);
  expect(await list({ folder: "sales-1a2b3c4d" })).toMatchObject({ path: ana.path, files: ["source/a.ts"] });
});

test("a name that isn't one app's folder is refused, and so is a path that leaves it", async () => {
  const { ask, list, write, outside } = setup();
  put(path.join(outside, "secret.txt"), "secret");
  await write({ "source/index.ts": "x" });
  for (const folder of ["..", "", "orders", "../orders-1a2b3c4d", "orders-1a2b3c4d/..", "/tmp/orders-1a2b3c4d"])
    expect(await errorCode(() => list({ folder }))).toBe("bad_request");
  for (const one of ["../x.ts", "/etc/passwd", "source/../../x.ts", "", "source//x.ts", "./x.ts", "a\0b"]) {
    expect(await errorCode(() => ask({ action: "read", paths: [one] }))).toBe("bad_request");
    const files = [{ path: one, base64: b64("x"), over: null }];
    expect(await errorCode(() => ask({ action: "write", remove: [], files }))).toBe("bad_request");
    expect(await errorCode(() => ask({ action: "write", remove: [{ path: one, over: sha("x") }], files: [] }))).toBe(
      "bad_request",
    );
  }
});

test.skipIf(!posix)("links, other names of a file, devices and pipes are told by kind, and never read", async () => {
  const { ask, write, outside } = setup();
  const secret = path.join(outside, "secret.txt");
  put(secret, "secret outside\n");
  put(path.join(outside, "more", "deep.ts"), "secret outside\n");
  const { path: at } = await write({ "source/index.ts": "export {};\n" });
  const source = path.join(at, "source");
  symlinkSync(secret, path.join(source, "link.ts"));
  symlinkSync(path.join(outside, "more"), path.join(source, "folder"));
  symlinkSync(path.join(source, "index.ts"), path.join(source, "own.ts"));
  symlinkSync("/nowhere", path.join(source, "dangling.ts"));
  linkSync(secret, path.join(source, "hard.ts"));
  execFileSync("mkfifo", [path.join(source, "pipe.ts")]);
  mkdirSync(path.join(source, "closed"), { mode: 0o000 });
  const listed = await ask({ action: "list" });
  rmdirSync(path.join(source, "closed"));

  const { files, others } = listed;
  expect(files?.map((one) => one.path)).toEqual(["source/index.ts"]);
  const root = process.getuid?.() === 0;
  expect(others?.sort((a, b) => a.path.localeCompare(b.path))).toEqual(
    [
      ...(root ? [] : [{ path: "source/closed", is: "unreadable" as const }]),
      ...["dangling.ts", "folder", "hard.ts", "link.ts", "own.ts"].map((name) => ({
        ...{ path: `source/${name}`, is: "link" as const },
      })),
      { path: "source/pipe.ts", is: "special" as const },
    ].sort((a, b) => a.path.localeCompare(b.path)),
  );
  // Asked for by name all the same.
  const paths = ["link.ts", "folder/deep.ts", "own.ts", "hard.ts", "pipe.ts", "none.ts"].map((one) => `source/${one}`);
  const { read } = await ask({ action: "read", paths });
  expect(read).toEqual(paths.map((one) => ({ path: one, why: "changed" })));
});

test.skipIf(!posix)(
  "nothing is written or taken away through a link, and what is changed meanwhile stays",
  async () => {
    const { ask, write, outside } = setup();
    put(path.join(outside, "index.ts"), "theirs");
    const { path: at } = await write({ "source/index.ts": "one", "source/lib/a.ts": "one" });
    const file = (one: string, over: string | null, text = "two") => ({ path: one, base64: b64(text), over });
    // An editor's own change since the listing.
    writeFileSync(path.join(at, "source/index.ts"), "mine");
    rmSync(path.join(at, "source/lib"), { recursive: true });
    symlinkSync(outside, path.join(at, "source/lib"));
    symlinkSync(path.join(outside, "new.ts"), path.join(at, "source/new.ts"));
    const { kept } = await ask({
      action: "write",
      remove: [
        { path: "source/lib/index.ts", over: sha("theirs") },
        { path: "source/index.ts", over: sha("one") },
      ],
      files: [
        ...[file("source/index.ts", sha("one")), file("source/lib/index.ts", sha("theirs"))],
        ...[file("source/lib/b.ts", null), file("source/new.ts", null), file("source/other/c.ts", null)],
      ],
    });
    expect(kept?.sort()).toEqual(["source/index.ts", "source/lib/b.ts", "source/lib/index.ts", "source/new.ts"]);
    expect(readFileSync(path.join(at, "source/index.ts"), "utf8")).toBe("mine");
    expect(readFileSync(path.join(outside, "index.ts"), "utf8")).toBe("theirs");
    expect(readdirSync(outside)).toEqual(["index.ts"]);
    expect(readFileSync(path.join(at, "source/other/c.ts"), "utf8")).toBe("two");
  },
);

test("a file goes with the folders it leaves empty, and makes room for one in another case", async () => {
  const { ask, list, write } = setup();
  await write({ "source/lib/deep/a.ts": "a", "source/Orders.ts": "o" });
  const { kept } = await ask({
    action: "write",
    remove: [
      { path: "source/lib/deep/a.ts", over: sha("a") },
      { path: "source/Orders.ts", over: sha("o") },
    ],
    files: [{ path: "source/orders.ts", base64: b64("o2"), over: null }],
  });
  expect(kept).toEqual([]);
  const { path: at, files } = await list();
  expect(files).toEqual(["source/orders.ts"]);
  expect(existsSync(path.join(at, "source/lib"))).toBe(false);
});

test.skipIf(!posix)("an app's folder that is a link, or whose parent is one, is nobody's", async () => {
  const { ask, list, write, outside, ctx } = setup();
  const own = path.join(ctx.workspaceReal, "dev-0193aaaa");
  put(path.join(outside, ORDERS, "source/index.ts"), "theirs");
  mkdirSync(own);
  symlinkSync(outside, path.join(own, APP_FOLDERS));
  expect(await errorCode(() => list())).toBe("outside_workspace");
  expect(await errorCode(() => write({ "source/x.ts": "x" }))).toBe("outside_workspace");
  rmSync(path.join(own, APP_FOLDERS));
  mkdirSync(path.join(own, APP_FOLDERS));
  symlinkSync(path.join(outside, ORDERS), path.join(own, APP_FOLDERS, ORDERS));
  expect(await errorCode(() => list())).toBe("outside_workspace");
  expect(await errorCode(() => ask({ action: "aside" }))).toBe("outside_workspace");
  expect(readdirSync(path.join(outside, ORDERS, "source"))).toEqual(["index.ts"]);
});

test("installed packages, a repository and the system's own files are left out, but the types' packages", async () => {
  const { list, write } = setup();
  const { path: at } = await write({
    "source/index.ts": "x",
    "reference/types/node_modules/zod/index.d.ts": "x",
  });
  for (const one of ["source/node_modules/zod/index.js", "source/lib/node_modules/a.js", "node_modules/b.js"])
    put(path.join(at, one), "x");
  for (const one of [".git/config", "source/.git/config", "source/.DS_Store"]) put(path.join(at, one), "x");
  expect((await list()).files).toEqual(["reference/types/node_modules/zod/index.d.ts", "source/index.ts"]);
});

test("ten thousand files stop the listing, and a file too large is told and not read", async () => {
  const { ask, write } = setup();
  const { path: at } = await write({ "source/index.ts": "x" });
  put(path.join(at, "source/big.json"), Buffer.alloc(APP_FOLDER_LIMITS.fileBytes + 1, 120));
  const small = await ask({ action: "list" });
  expect(small.full).toBeUndefined();
  expect(small.files).toContainEqual({ path: "source/big.json", size: APP_FOLDER_LIMITS.fileBytes + 1, sha256: null });
  expect((await ask({ action: "read", paths: ["source/big.json"] })).read).toEqual([
    { path: "source/big.json", why: "changed" },
  ]);
  for (let i = 0; i < 10_000; i++) writeFileSync(path.join(at, `source/f${i}.ts`), "");
  const many = await ask({ action: "list" });
  expect(many.full).toBe(true);
  expect(many.files?.length).toBeLessThanOrEqual(APP_FOLDER_LIMITS.entries);
});

test("a file that holds one of the agent's saved secrets stays on the computer", async () => {
  const { ask, write, ctx } = setup();
  const { path: at } = await write({ "source/index.ts": "x" });
  const [requestId, name, target] = ["req-0001-aaaa", "SHOP_KEY", { kind: "env" as const }];
  const secret = (request: object) =>
    handleRequest(ctx, { op: "secret", agent: ANA, requestId, ...request } as MachineRequest, scope());
  const { publicKey } = (await secret({ action: "keypair" })) as { publicKey: string };
  const aad = secretAad({ requestId, orgId: "org-1", name, target });
  const box = await sealSecret(publicKey, "sk-very-secret-value-123", aad);
  await secret({ action: "deliver", name, target, aad, box });
  await secret({ action: "activate", order: `${new Date(1).toISOString()}|${requestId}` });
  writeFileSync(path.join(at, "source/index.ts"), `const key = "sk-very-secret-value-123";`);
  const { read } = await ask({ action: "read", paths: ["source/index.ts"] });
  expect(read).toEqual([{ path: "source/index.ts", why: "secret" }]);
});

test("put aside, the folder keeps all it held under a name no app has, and the app starts anew", async () => {
  const { ask, list, write } = setup();
  await write({ "source/index.ts": "mine" });
  const first = await ask({ action: "aside" });
  expect(readFileSync(path.join(first.path, "source/index.ts"), "utf8")).toBe("mine");
  expect(await list()).toMatchObject({ exists: false });
  await write({ "source/index.ts": "again" });
  const second = await ask({ action: "aside" });
  expect(second.path).not.toBe(first.path);
  expect(readFileSync(path.join(first.path, "source/index.ts"), "utf8")).toBe("mine");
  expect(await errorCode(() => ask({ action: "aside" }))).toBe("not_found");
});

test("where each agent is its own user, the agent's own worker keeps it", async () => {
  const asked: string[] = [];
  const run = async (req: MachineRequest) => {
    asked.push(`${req.op} ${req.agent?.handle}`);
    return { path: "/home/dev/x", exists: false };
  };
  const { ctx } = setup();
  const system = { ...ctx, systemMode: () => true, workers: { run } } as HandlerContext;
  const request = { op: "app.folder", folder: ORDERS, agent: ANA, action: "list" } as const;
  await handleRequest(system, request, scope());
  expect(asked).toEqual(["app.folder dev"]);
  expect(readdirSync(ctx.workspaceReal)).toEqual([]);
});
