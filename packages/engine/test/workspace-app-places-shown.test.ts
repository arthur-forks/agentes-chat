/** Whoever is in a place reads which apps read it, and shares one file with an app (ADR 0409 §6). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { appsInChannel, appsOfFile, changeAppAccess, shareFileWithApps } from "../src/index";
import { executionsSandbox } from "./executions-app";
import { addMember, type Fixture } from "./fixtures";
import { channel, file, join, type PlacesApp, placesApp } from "./places-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: PlacesApp;
let f: Fixture;
let [ana, bia, app] = ["", "", ""];
beforeEach(async () => {
  a = await placesApp(sandbox);
  f = a.f;
  ana = f.owner.id;
  bia = (await addMember(f.db, f.org.id, "member", "Bia")).id;
  app = a.a.app.id;
  for (const channelId of [f.general.id, a.room]) await join(f.db, f, channelId, bia);
});
afterEach(() => a?.a.close());

const here = (channelId: string, userId = bia) => appsInChannel(f.db, f.org.id, userId, channelId);
const takeBack = (...placesOut: string[]) => changeAppAccess(a.a.deps, a.a.asking, { changes: [], placesOut });
const refused = (code: string, call: Promise<unknown>) => expect(call).rejects.toMatchObject({ code });

describe("Apps here", () => {
  test("names each app that reads the channel, to people it isn't open to as well", async () => {
    expect(await here(f.general.id)).toMatchObject([
      { id: app, owner: f.owner.name, opens: false, history: true, paused: false },
    ]);
    expect(await here(f.general.id, ana)).toMatchObject([{ opens: true }]);
    await takeBack("archive");
    expect(await here(f.general.id)).toEqual([]);
  });

  test("names none once the channel turned private, and is nobody's who doesn't read the channel", async () => {
    const room = a.room;
    expect(await here(room)).toMatchObject([{ id: app, history: false }]);
    await f.db.update(schema.channels).set({ visibility: "private" }).where(eq(schema.channels.id, room));
    expect(await here(room)).toEqual([]);
    const { id } = await channel(f, { visibility: "private" });
    await expect(here(id)).rejects.toThrow();
  });

  test("says that an app is paused", async () => {
    await f.db.update(schema.workspaceApps).set({ pausedAt: new Date() }).where(eq(schema.workspaceApps.id, app));
    expect(await here(f.general.id)).toMatchObject([{ id: app, paused: true }]);
  });
});

describe("one file shared with an app", () => {
  const titles = async () =>
    ((await a.look("return (await ctx.needs.drive.list()).files.map(({ name }) => name)")) as string[]).sort();
  const share = (id: string, apps: string[], userId = ana) =>
    shareFileWithApps(f.artifactDeps, f.org.id, userId, id, apps);

  test("by whoever may share it, is read by the app until it is taken out", async () => {
    const { id, title } = await file(f, { share: "conversation" });
    expect(await titles()).not.toContain(title);
    expect(await appsOfFile(f.db, f.org.id, ana, id)).toMatchObject([{ id: app, owner: f.owner.name, shared: false }]);
    expect(await share(id, [app])).toMatchObject([{ id: app, shared: true }]);
    expect(await titles()).toContain(title);
    expect(await share(id, [])).toMatchObject([{ id: app, shared: false }]);
    expect(await titles()).not.toContain(title);
  });

  test("not by who may only open it, and not one of a confidential thread", async () => {
    const open = await file(f, {});
    await refused("artifact.sharing_forbidden", share(open.id, [app], bia));
    // Whoever opens the file reads that an app they don't see has it, and is offered none of those.
    expect(await appsOfFile(f.db, f.org.id, bia, open.id)).toEqual([]);
    await share(open.id, [app]);
    expect(await appsOfFile(f.db, f.org.id, bia, open.id)).toMatchObject([{ id: app, shared: true }]);
    const own = await file(f, { share: "conversation" });
    await expect(appsOfFile(f.db, f.org.id, bia, own.id)).rejects.toThrow("not found");
    const root = await a.said({ body: "sealed" });
    await f.db
      .insert(schema.confidentialThreads)
      .values({ orgId: f.org.id, channelId: f.general.id, rootMessageId: root.id });
    const sealed = await file(f, { share: "conversation", threadId: root.id });
    await refused("workspace_app.not_shareable", share(sealed.id, [app]));
  });

  test("only with an app that reads some of the Drive", async () => {
    const { id } = await file(f, { share: "conversation" });
    await takeBack("papers", "drive");
    expect(await appsOfFile(f.db, f.org.id, ana, id)).toEqual([]);
    await refused("workspace_app.not_in_drive", share(id, [app]));
  });
});
