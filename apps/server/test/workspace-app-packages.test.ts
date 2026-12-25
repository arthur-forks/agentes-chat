/** App packages over HTTP (ADR 0403 §11): taken out, looked at, brought in, and an answer that takes long. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { APP_PACKAGE_BYTES } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { ConflictError } from "@agenteschat/engine";
import { Hono } from "hono";
import { running } from "../../../packages/adapters/test/app-build-contract";
import { packed } from "../../../packages/engine/test/app-package";
import { slowJson } from "../src/http/slow-json";
import { type Browser, browser, createTestServer, signUp, type TestServer } from "./harness";

setDefaultTimeout(60_000);

let t: TestServer;
let owner: Browser;
let base: string;
const sandbox = createFakeAppSandbox();
beforeAll(async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, appSandbox: sandbox });
  owner = browser(t);
  await signUp(owner, "owner@example.com");
  const answer = await owner("/api/app/organizations", { json: { name: "Acme" } });
  base = `/api/app/organizations/${((await answer.json()) as { organization: { id: string } }).organization.id}`;
});
afterAll(async () => {
  await t.close();
  await sandbox.close();
});

const send = (path: string, file: Uint8Array | null, more: Record<string, string> = {}) => {
  const body = new FormData();
  if (file) body.set("file", new File([file as Uint8Array<ArrayBuffer>], "app.zip"));
  for (const [name, value] of Object.entries(more)) body.set(name, value);
  return owner(`${base}/workspace-app-packages${path}`, { method: "POST", body });
};
const codeOf = async (answer: Response) => [
  answer.status,
  ((await answer.json()) as { error?: { code: string } }).error?.code,
];

test("a file is looked at with nothing kept, brought in as a Draft, and taken out again", async () => {
  const look = await send("/look", packed());
  expect(await look.json()).toMatchObject({
    ...{ ok: true, says: { name: "One", version: 7 }, app: { name: "One" }, yours: [] },
    ...{ copy: { handle: "one", refusal: null }, files: [{ path: "index.ts", text: running("return 1;") }] },
  });
  expect(await t.db.select().from(schema.workspaceApps)).toEqual([]);

  const kept = (await (await send("", packed(), { handle: "mine" })).json()) as { app: { id: string } };
  expect(kept).toMatchObject({ ok: true, app: { handle: "mine", name: "One" }, version: 1, live: true });
  const next = await send("", packed({ "index.ts": running("return 2;") }), { into: kept.app.id });
  expect(await next.json()).toMatchObject({ ok: true, app: { handle: "mine" }, version: 2 });

  const at = `${base}/workspace-apps/mine/versions/2/package`;
  expect(await (await owner(`${at}?check=1`)).json()).toEqual({ name: "mine-v2.zip" });
  const out = await owner(at);
  expect(out.headers.get("content-disposition")).toContain("mine-v2.zip");
  const again = await send("/look", new Uint8Array(await out.arrayBuffer()));
  expect(await again.json()).toMatchObject({
    ok: true,
    says: { version: 2 },
    yours: [{ id: kept.app.id, version: 2 }],
  });
});

test("what is no package, too large a file and none at all are refused", async () => {
  expect(await codeOf(await send("/look", new Uint8Array([1, 2, 3])))).toEqual([400, "workspace_app.package_not_one"]);
  expect(await codeOf(await send("", null))).toEqual([400, "invalid_request"]);
  const large = new Uint8Array(APP_PACKAGE_BYTES + 1024 * 1024);
  expect(await codeOf(await send("/look", large))).toEqual([413, "workspace_app.package_too_large"]);
});

test("one that doesn't build says why", async () => {
  const answer = await send("", packed({ "index.ts": `${running("return 1;")}const a: number = "no";\n` }));
  expect(await answer.json()).toMatchObject({
    ok: false,
    problems: [{ kind: "types", text: expect.stringContaining("index.ts(4") }],
  });
});

const SLOWLY = { waitMs: 5, beatMs: 5 };
test("an answer that takes long is heard of all along, and ends with what it came to or with what went wrong", async () => {
  const app = new Hono();
  app.get("/ends", (c) => slowJson(c, () => Bun.sleep(60).then(() => ({ ok: true })), undefined, SLOWLY));
  app.get("/fails", (c) =>
    slowJson(
      c,
      () =>
        Bun.sleep(60).then(() => {
          throw new ConflictError("No room", "workspace_app.drafts_limit", { limit: 5 });
        }),
      undefined,
      SLOWLY,
    ),
  );
  const ends = await app.request("/ends");
  // Nothing on the way may gather it up.
  expect(ends.headers.get("cache-control")).toContain("no-transform");
  const parts: string[] = [];
  for await (const part of ends.body as unknown as AsyncIterable<Uint8Array>)
    parts.push(new TextDecoder().decode(part));
  expect(parts.filter((part) => part.trim() === "").length).toBeGreaterThan(3);
  expect(JSON.parse(parts.join(""))).toEqual({ ok: true });
  expect(await (await app.request("/fails")).json()).toEqual({
    error: { code: "workspace_app.drafts_limit", message: "No room", params: { limit: 5 } },
  });
});

test("stops the work once whoever asked is gone", async () => {
  let stopped = false;
  const app = new Hono();
  app.get("/", (c) =>
    slowJson(
      c,
      (signal) =>
        new Promise<object>(() => {
          signal.addEventListener("abort", () => {
            stopped = true;
          });
        }),
      undefined,
      SLOWLY,
    ),
  );
  const answer = await app.request("/");
  await answer.body?.cancel();
  expect(stopped).toBe(true);
});
