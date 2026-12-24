import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createMemoryBlobStore, createMemoryRateLimiter, orgTopic, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppVersionDeps,
  arrangeWorkspaceApps,
  listWorkspaceApps,
  removeWorkspaceApp,
  setAppsOn,
  setOrgStanding,
  submitAppVersion,
} from "../src/index";
import { addMember, everyoneWithout, type Fixture, setup } from "./fixtures";

const code = (name: string) => `import { defineApp } from "@agenteschat/app";
export default defineApp({ name: ${JSON.stringify(name)}, description: "An app", language: "en" });
`;
const PAGE = "export default function Page() { return <p>Hello</p>; }\n";

const sandbox = createFakeAppSandbox();
/** One build of each source for all the tests: they are about what comes after it. */
const built = new Map<string, ReturnType<typeof sandbox.build>>();
const buildOnce: typeof sandbox.build = (build) => {
  const key = JSON.stringify(build.files.map(({ path, data }) => [path, new TextDecoder().decode(data)]));
  const made = built.get(key) ?? sandbox.build(build);
  built.set(key, made);
  return made;
};
afterAll(() => sandbox.close());

let f: Fixture;
let deps: AppVersionDeps;
beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  deps = {
    db: f.db,
    blobs: singleStoreResolver(createMemoryBlobStore()),
    appSandbox: { ...sandbox, build: buildOnce },
    rateLimiter: createMemoryRateLimiter(),
    pubsub: f.pubsub,
  };
});
afterEach(async () => {
  setAppsOn(false);
  await f.close();
});

async function version(
  app: { id: string; ownerUserId: string | null },
  base: number | null,
  files: Record<string, string>,
) {
  const by = { userId: app.ownerUserId };
  const change = { orgId: f.org.id, appId: app.id, base, files: source(files), message: "A change", by };
  const kept = await submitAppVersion(deps, change);
  if (!kept.ok) throw new Error(JSON.stringify(kept));
}
/** An app with nothing in it. */
async function empty(handle: string, ownerUserId = f.owner.id) {
  const values = { orgId: f.org.id, handle, name: handle, ownerUserId };
  const [row] = await f.db.insert(schema.workspaceApps).values(values).returning();
  if (!row) throw new Error("no app");
  return row;
}
/** One with a page, live. */
async function app(handle: string, ownerUserId?: string) {
  const row = await empty(handle, ownerUserId);
  await version(row, null, { "index.ts": code("An app"), "page.tsx": PAGE });
  return row;
}
const list = (userId = f.owner.id) => listWorkspaceApps(f.db, f.org.id, userId);
/** "a b | c | d": in sight, in More apps, hidden. */
const arranged = ({ apps }: Awaited<ReturnType<typeof list>>) =>
  ["shown", "more", "hidden"]
    .map((place) => apps.flatMap((one) => (one.place === place ? [one.handle] : [])).join(" "))
    .join(" | ");
const arrange = (apps: [{ id: string }, "shown" | "more" | "hidden"][], userId = f.owner.id) =>
  arrangeWorkspaceApps(
    f.db,
    f.org.id,
    userId,
    apps.map(([{ id }, place]) => ({ id, place })),
  );

describe("the apps a person sees", () => {
  test("a Draft shows to its owner alone, and an administrator doesn't see it", async () => {
    const { id } = await app("orders");
    const admin = await addMember(f.db, f.org.id, "admin", "carla");
    expect((await list()).apps).toEqual([
      {
        id,
        handle: "orders",
        name: "An app",
        draft: true,
        level: "edit",
        state: "live",
        place: "shown",
        waiting: 0,
        unread: 0,
        muted: false,
      },
    ]);
    expect((await list(admin.id)).apps).toEqual([]);
    await expect(list("someone-else")).rejects.toMatchObject({ code: "forbidden" });
  });

  test("an app with nothing live, or with no page, isn't among them", async () => {
    await empty("empty");
    const headless = await empty("headless");
    await version(headless, null, { "index.ts": code("headless") });
    expect((await list()).apps).toEqual([]);
    await version(headless, 1, { "index.ts": code("Now with a page"), "page.tsx": PAGE });
    expect((await list()).apps).toMatchObject([{ handle: "headless", name: "Now with a page" }]);
  });

  test("a workspace on hold has them all Paused", async () => {
    await app("orders");
    const hold = { state: "hold", reason: "unpaid", note: null, notice: "shown" } as const;
    await setOrgStanding({ db: f.db, pubsub: f.pubsub }, f.org.id, hold);
    expect((await list()).apps).toMatchObject([{ handle: "orders", state: "paused" }]);
  });

  test("where the server runs no apps there are none, and nobody is asked for one", async () => {
    await app("orders");
    setAppsOn(false);
    expect(await list()).toEqual({ on: false, ask: null, apps: [] });
  });
});

describe("each person's own arrangement", () => {
  test("the first six start in sight and the next ones in More apps, the oldest first", async () => {
    for (const handle of ["a", "b", "c", "d", "e", "g", "h", "i"]) await app(handle);
    expect(arranged(await list())).toBe("a b c d e g | h i | ");
  });

  test("they keep the places and the order the person gave them, and it is nobody else's", async () => {
    const [a, b, c] = [await app("a"), await app("b"), await app("c")];
    const carla = await addMember(f.db, f.org.id, "member", "carla");
    const hers = await app("hers", carla.id);
    const kept = await arrange([
      [c, "shown"],
      [a, "hidden"],
      [b, "more"],
    ]);
    expect(arranged(kept)).toBe("c | b | a");
    expect(arranged(await list())).toBe("c | b | a");
    // Nobody arranges an app they don't see.
    await arrange([[a, "more"]], carla.id);
    expect(arranged(await list())).toBe("c | b | a");
    expect(arranged(await list(carla.id))).toBe("hers |  | ");
    await arrange([
      [a, "shown"],
      [hers, "hidden"],
    ]);
    expect(arranged(await list(carla.id))).toBe("hers |  | ");
  });

  test("a new app comes last: in sight while fewer than six are, in More apps after", async () => {
    const [a, b] = [await app("a"), await app("b")];
    await arrange([
      [b, "shown"],
      [a, "hidden"],
    ]);
    for (const handle of ["c", "d", "e", "g", "h", "i"]) await app(handle);
    expect(arranged(await list())).toBe("b c d e g h | i | a");
  });

  test("an app that goes, and a person who leaves, leave nothing of it", async () => {
    const [a, b] = [await app("a"), await app("b")];
    await arrange([
      [b, "more"],
      [a, "hidden"],
    ]);
    await removeWorkspaceApp(deps, a);
    expect(arranged(await list())).toBe(" | b | ");
    const places = () => f.db.select().from(schema.workspaceAppPlaces);
    expect(await places()).toHaveLength(1);
    const { organizationMembers } = schema;
    await f.db
      .delete(organizationMembers)
      .where(and(eq(organizationMembers.orgId, f.org.id), eq(organizationMembers.userId, f.owner.id)));
    expect(await places()).toEqual([]);
  });
});

describe("asking an agent for an app", () => {
  const grant = (scope: string) =>
    f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: f.agent.id, scope });

  test("names the agents that build and that the person may talk to", async () => {
    const carla = await addMember(f.db, f.org.id, "member", "carla");
    expect((await list(carla.id)).ask).toEqual({ agentIds: [] });
    await grant("apps:build");
    expect((await list(carla.id)).ask).toEqual({ agentIds: [f.agent.id] });
    await f.db
      .update(schema.agents)
      .set({ audienceMode: "people", audienceUserIds: [], ownerUserId: f.owner.id })
      .where(eq(schema.agents.id, f.agent.id));
    expect((await list(carla.id)).ask).toEqual({ agentIds: [] });
    expect((await list()).ask).toEqual({ agentIds: [f.agent.id] });
    await grant("deny:create_app");
    expect((await list()).ask).toEqual({ agentIds: [] });
  });

  test("isn't offered to whoever may not own an app", async () => {
    await grant("apps:build");
    const carla = await addMember(f.db, f.org.id, "member", "carla");
    await everyoneWithout(f.db, f.org.id, "build_apps");
    expect(await list(carla.id)).toEqual({ on: true, ask: null, apps: [] });
    expect((await list()).ask).not.toBeNull();
  });
});

describe("the screens hear that a list changed", () => {
  test("when a Version goes live and when an app goes, with nothing of the app in the news", async () => {
    const heard: unknown[] = [];
    f.pubsub.subscribe(orgTopic(f.org.id), (event) => {
      if (JSON.stringify(event).includes("workspace_apps")) heard.push(event);
    });
    const orders = await app("orders");
    const news = { type: "org.broadcast", orgId: f.org.id, event: { type: "workspace_apps.changed" } };
    expect(heard).toEqual([news]);
    await version(orders, 1, { "index.ts": code("Orders of the shop"), "page.tsx": PAGE });
    expect(heard).toEqual([news, news]);
    await removeWorkspaceApp(deps, orders);
    expect(heard).toEqual([news, news, news]);
  });
});
