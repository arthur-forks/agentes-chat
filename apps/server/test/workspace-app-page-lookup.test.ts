/** The names an app's page draws for the ids it holds, over HTTP (ADR 0410 §3), asked as the apps' own client does. */
import { afterEach, expect, test } from "bun:test";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import type { AppPageThing } from "@agenteschat/client";
import { createHttpApi } from "@agenteschat/client/api/http-client";
import { schema } from "@agenteschat/db";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

test("the host of a page is told who somebody in the audience is, and of anything else nothing", async () => {
  const { appDatabases, start } = fakeAppDatabases();
  t = await createTestServer({
    env: { ALLOW_SIGNUP: "true" },
    appSandbox: createFakeAppSandbox(),
    appDatabases,
  });
  await start(t);
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { organization: org } = (await (await owner("/api/app/organizations", { json: { name: "Acme" } })).json()) as {
    organization: { id: string };
  };
  const [user] = await t.db.select().from(schema.users);
  const me = user as NonNullable<typeof user>;
  await t.db
    .insert(schema.workspaceApps)
    .values({ orgId: org.id, handle: "front-desk", name: "Front desk", ownerUserId: me.id });
  const [channel] = await t.db.select().from(schema.channels);
  const as = (ask: typeof owner) =>
    createHttpApi({
      fetch: ((path: string, init: RequestInit = {}) =>
        ask(path, {
          method: init.method,
          body: init.body,
          headers: Object.fromEntries(new Headers(init.headers)),
        })) as typeof fetch,
    }).workspaceApps;
  const api = as(owner);

  const things: AppPageThing[] = [
    { kind: "channel", id: channel?.id ?? "" },
    { kind: "person", id: me.id },
  ];
  expect(await api.names(org.id, "front-desk", things)).toEqual([null, { name: me.name }]);
  expect(await api.people(org.id, "front-desk", me.name.slice(0, 3))).toEqual({
    people: [{ id: me.id, name: me.name }],
    more: false,
  });
  const many = Array.from({ length: 51 }, () => ({ kind: "person" as const, id: me.id }));
  await expect(api.names(org.id, "front-desk", many)).rejects.toMatchObject({ status: 400 });

  const stranger = browser(t);
  await signUp(stranger, "stranger@example.com");
  await expect(as(stranger).names(org.id, "front-desk", things)).rejects.toMatchObject({ status: 403 });
  await expect(as(browser(t)).people(org.id, "front-desk", "")).rejects.toMatchObject({ status: 401 });
});
