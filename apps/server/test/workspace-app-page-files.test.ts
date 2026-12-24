/** The files of an app's page over HTTP (ADR 0415 §5, §6): how they are served, and one that a person adds. */
import { afterEach, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, ORIGIN, signUp, type TestServer } from "./harness";

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const FILES = {
  "index.ts": `import { defineApp, mutation, query, z } from "@agenteschat/app";
export default defineApp({ name: "Front desk", description: "What came in", language: "en", tools: {
  write: mutation({ description: "Writes", input: z.object({ path: z.string(), text: z.string() }) }, (ctx, { path, text }) => ctx.files.write(path, text)),
  show: query({ description: "Shows", input: z.object({ path: z.string() }) }, (ctx, { path }) => ctx.files.show(path)),
  to: query({ description: "Where to", input: z.object({}) }, (ctx) => ctx.files.folder("in/")),
} });`,
};

async function frontDesk() {
  const sandbox = createFakeAppSandbox();
  const { appDatabases, start } = fakeAppDatabases();
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, appSandbox: sandbox, appDatabases });
  await start(t);
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { organization: org } = (await (await owner("/api/app/organizations", { json: { name: "Acme" } })).json()) as {
    organization: { id: string };
  };
  const [user] = await t.db.select().from(schema.users);
  const [app] = await t.db
    .insert(schema.workspaceApps)
    .values({ orgId: org.id, handle: "front-desk", name: "Front desk", ownerUserId: user?.id })
    .returning();
  const blobs = singleStoreResolver(t.adapters.platformBlobs);
  const kept = await submitAppVersion(
    { db: t.db, blobs, appSandbox: sandbox, rateLimiter: t.adapters.rateLimiter },
    { orgId: org.id, appId: app?.id ?? "", base: null, files: source(FILES), message: "First", by: { userId: null } },
  );
  expect(kept).toMatchObject({ ok: true });
  const page = `/api/app/organizations/${org.id}/workspace-apps/front-desk/page`;
  const call = async (tool: string, input: object = {}) => {
    const answer = await owner(`${page}/call`, { json: { tool, input, watch: false } });
    const { value } = (await answer.json()) as { value: unknown };
    return value;
  };
  const show = async (path: string) => ((await call("show", { path })) as { ref: string }).ref;
  return { owner, page, call, show };
}

test("whatever a file holds, it is a download that no browser runs", async () => {
  const { owner, page, call, show } = await frontDesk();
  const script = "<script>alert(document.domain)</script>";
  const holds = {
    "a.html": script,
    "a.svg": `<svg xmlns="http://www.w3.org/2000/svg">${script}</svg>`,
    "a.xhtml": script,
  };
  for (const [path, text] of Object.entries(holds)) {
    await call("write", { path, text });
    const answer = await owner(`${page}/files/${await show(path)}`);
    expect([path, answer.status, await answer.text()]).toEqual([path, 200, text]);
    const { headers } = answer;
    expect(headers.get("content-disposition")).toStartWith("attachment;");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("content-security-policy")).toStartWith("sandbox;");
    expect(headers.get("cache-control")).toBe("private, no-store");
    const small = await owner(`${page}/files/${await show(path)}/picture?width=960`);
    expect(await small.json()).toEqual({ webp: null });
  }
  const ref = await show("a.html");
  // What a viewer asks before it draws anything, and nothing of where the file is.
  expect(await (await owner(`${page}/files/${ref}/about`)).json()).toEqual({
    name: "a.html",
    type: "text/html; charset=utf-8",
    size: script.length,
  });
  const part = await owner(`${page}/files/${ref}`, { headers: { range: "bytes=1-6" } });
  expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([
    206,
    `bytes 1-6/${script.length}`,
    "script",
  ]);
  expect((await owner(`${page}/files/${ref}`, { headers: { range: "bytes=999-" } })).status).toBe(416);
  // Nobody who isn't signed in, and none of another person's.
  if (!t) return;
  expect((await browser(t)(`${page}/files/${ref}`)).status).toBe(401);
  const other = browser(t);
  await signUp(other, "other@example.com");
  expect((await other(`${page}/files/${ref}`)).status).toBeGreaterThanOrEqual(403);
});

test("a file a person adds goes to the app in parts", async () => {
  const { owner, page, call } = await frontDesk();
  const to = await call("to");
  const file = new TextEncoder().encode("a letter");
  const start = (json: object) => owner(`${page}/uploads`, { json });
  const started = await start({ to, name: "letter.txt", size: file.length, contentType: "text/plain" });
  const up = (await started.json()) as { id: string; parts: number };
  expect([started.status, up.parts]).toEqual([201, 1]);
  const put = (body: Uint8Array<ArrayBuffer>, origin = ORIGIN) =>
    owner(`${page}/uploads/${up.id}/parts/1`, {
      method: "PUT",
      body,
      origin,
      headers: { "content-type": "application/octet-stream" },
    });
  expect((await put(new Uint8Array(file.length + 1))).status).toBe(400);
  expect((await put(file, "https://evil.example.com")).status).toBe(403);
  expect((await put(file)).status).toBe(204);
  const done = await owner(`${page}/uploads/${up.id}/finish`, { json: {} });
  expect(await done.json()).toMatchObject({ path: "in/letter.txt", name: "letter.txt", size: file.length });

  const large = await start({ to, name: "film.mp4", size: 256 * 2 ** 20 + 1 });
  expect([large.status, await large.json()]).toMatchObject([400, { error: { code: "workspace_app.file_too_large" } }]);
});
