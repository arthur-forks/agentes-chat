/** A Workspace app is given places of the workspace over HTTP, and whoever is in one reads it (ADR 0409 §6). */
import { afterEach, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { type AppDatabases, submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const FILES = {
  "index.ts": `import { defineApp, need, query, z } from "@agenteschat/app";
export default defineApp({ name: "Front desk", description: "What came in", language: "en",
  needs: { room: need.channel({ label: "Requests", read: "history" }), papers: need.folder({ label: "Invoices" }) },
  tools: { read: query({ description: "Reads", input: z.object({}), output: z.number() }, async () => 1) },
});`,
};

test("each place is chosen as it is approved, shown where people are, and taken back", async () => {
  const sandbox = createFakeAppSandbox();
  t = await createTestServer({
    env: { ALLOW_SIGNUP: "true" },
    appSandbox: sandbox,
    appDatabases: { status: () => ({ state: "on" }) } as Partial<AppDatabases> as AppDatabases,
  });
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

  const path = `/api/app/organizations/${org.id}`;
  const access = `${path}/workspace-apps/front-desk/access`;
  const post = async (to: string, json: object) => (await owner(to, { json })).json();
  const channel = (await post(`${path}/channels`, { name: "requests", visibility: "private" })) as {
    id: string;
  };
  const { request } = (await (await owner(access)).json()) as { request: { id: string; pieces: object[] } };
  expect(request.pieces).toEqual([
    { id: "place:room", kind: "place", need: "room", is: "channel", label: "Requests", history: true },
    { id: "place:papers", kind: "place", need: "papers", is: "folder", label: "Invoices" },
  ]);
  const decide = (id: string, approve: object[]) => post(`${path}/workspace-app-requests/${id}/decide`, { approve });
  expect(await decide(request.id, [{ id: "place:room" }])).toMatchObject({
    error: { code: "workspace_app.no_such_place" },
  });
  expect(
    await decide(request.id, [
      { id: "place:room", place: { channel: channel.id, history: true }, knowsPrivate: true },
      { id: "place:papers", place: { folder: "everyone" } },
    ]),
  ).toMatchObject({ status: "approved" });
  const place = { id: channel.id, name: "requests" };
  expect(await (await owner(access)).json()).toMatchObject({
    places: [
      { need: "papers", everywhere: true, stopped: null },
      { need: "room", place, history: true, private: true, member: true, reads: { length: 14 } },
    ],
    placesMissing: [],
  });
  const here = `${path}/channels/${channel.id}/workspace-apps`;
  expect(await (await owner(here)).json()).toEqual({
    apps: [
      {
        id: app?.id,
        handle: "front-desk",
        name: "Front desk",
        owner: user?.name,
        opens: true,
        messages: true,
        history: true,
        posts: false,
        lentBy: [],
        paused: false,
      },
    ],
  });

  // Opened to more people, whoever decides says that they know of the private channel.
  const wider = (await post(access, { changes: [{ who: { type: "everyone" }, level: "use" }] })) as {
    request: { id: string };
  };
  expect(wider).toMatchObject({
    request: { pieces: [{ kind: "audience", privately: { places: ["requests"], member: true } }] },
  });
  const everyone = { id: "audience:everyone" };
  expect(await decide(wider.request.id, [everyone])).toMatchObject({ error: { code: "workspace_app.private_places" } });
  expect(await decide(wider.request.id, [{ ...everyone, knowsPrivate: true }])).toMatchObject({ status: "approved" });

  const [file] = await t.db
    .insert(schema.artifacts)
    .values({
      ...{ orgId: org.id, kind: "file", title: "plan.txt", createdByType: "person", createdById: user?.id ?? "" },
      ...{ updatedByType: "person", updatedById: user?.id ?? "" },
    })
    .returning();
  const its = `${path}/artifacts/${file?.id}/workspace-apps`;
  expect(await (await owner(its)).json()).toMatchObject({ apps: [{ id: app?.id, shared: false }] });
  const shared = await owner(its, { method: "PUT", json: { apps: [app?.id] } });
  expect(await shared.json()).toMatchObject({ apps: [{ id: app?.id, shared: true }] });

  expect(await post(access, { placesOut: ["room"] })).toMatchObject({ places: [{ need: "papers" }] });
  expect(await (await owner(here)).json()).toEqual({ apps: [] });
  await sandbox.close();
});
