/** A collection of accounts that people fill in, one for each key of the app's own (ADR 0408 §1, §7). */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appAccountOfKey,
  connectAppAccount,
  createVaultItem,
  disconnectAppAccount,
  getVaultItem,
  listAccountKeys,
} from "../src/index";
import { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { type HeldApp, heldApp } from "./held-app";
import { PORTAL_TABLES, type PortalService, portalApp, portalService } from "./portals-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let portal: PortalService;
let h: HeldApp;
const opens = async (index = portalApp()) => {
  h = await heldApp(sandbox, { index, ...PORTAL_TABLES }, portal);
};
beforeEach(() => {
  portal = portalService();
  portal.doors.set("ada", "ada's password");
  portal.doors.set("bob", "bob's password");
}, 60_000);
afterEach(async () => {
  await h.close();
  portal.stop();
}, 60_000);

const typed = (user: string, password = `${user}'s password`) => ({
  user: { value: user },
  password: { value: password },
});
const connect = (key: string, fields = typed(key), over: string | null = null, userId = h.f.owner.id) =>
  connectAppAccount(h.deps, { ...h.asking, userId }, "portal", { key, over, fields });
const refused = (call: Promise<unknown>) =>
  call.then(
    () => null,
    ({ failure }) => ({ code: failure?.code, what: failure?.what, reason: failure?.reason }),
  );

describe("the accounts of a collection", () => {
  beforeEach(() => opens(), 60_000);

  test("are each connected under a key, with the app's own check of it, and used by it", async () => {
    expect(await h.view(undefined, "portal")).toMatchObject({
      state: "not_connected",
      many: { total: 0, broken: 0 },
      form: {
        over: null,
        fields: [
          { name: "user", kept: null },
          { name: "password", kept: null },
        ],
      },
    });
    expect(await connect("ada")).toBeNull();
    expect(await connect("bob")).toBeNull();
    expect(await h.account("ada", "portal")).toMatchObject({ connectedAs: "Client of ada" });
    expect(await h.call("visit", { key: "bob" })).toEqual({ status: 200, text: "Client of bob" });
    expect(await h.call("visit", { key: "ada" })).toEqual({ status: 200, text: "Client of ada" });
    expect(await h.call("list")).toEqual([
      { key: "ada", state: "connected" },
      { key: "bob", state: "connected" },
    ]);
    expect(await refused(h.call("holds", { key: "nobody" }))).toMatchObject({ code: "not_bound", what: "portal" });
    await h.settle();
    expect((await h.call("heard")).sort()).toEqual(["ada connected", "bob connected"]);
  });

  test("hold a password that its code gets a Stand-in for, which works in a later call too", async () => {
    await connect("ada");
    await connect("bob");
    const { user, password } = await h.call("holds", { key: "ada" });
    expect(user).toBe("ada");
    expect(password).toMatch(/^standin_/);
    expect(await h.call("sends", { word: password })).toBe(200);
    // Bob's isn't Ada's.
    expect(await h.call("sends", { word: (await h.call("holds", { key: "bob" })).password })).toBe(401);
  });

  test("take no key twice, none that is empty or too long, and none where there is no collection", async () => {
    await connect("ada");
    await expect(connect(" ada ")).rejects.toMatchObject({ code: "workspace_app.account_key_taken" });
    for (const key of ["", "   ", "k".repeat(201), "a\nb"])
      await expect(connect(key, typed("ada"))).rejects.toMatchObject({ code: "workspace_app.account_key_invalid" });
    await expect(
      connectAppAccount(h.deps, h.asking, "portal", { over: null, fields: typed("ada") }),
    ).rejects.toMatchObject({ code: "workspace_app.account_key_invalid" });
  });

  test("that stopped working are filled in anew by their key, and the others go on", async () => {
    await connect("ada");
    await connect("bob");
    await h.call("dead", { key: "ada" });
    expect(await refused(h.call("visit", { key: "ada" }))).toMatchObject({ code: "needs_reconnect", reason: "app" });
    expect(await h.call("visit", { key: "bob" })).toMatchObject({ status: 200 });
    const its = await appAccountOfKey(h.f.db, h.asking, "portal", "ada");
    expect(its).toMatchObject({ key: "ada", why: "app", said: "The portal wants a new password" });
    expect(its.form?.fields.map(({ kept }) => kept !== null)).toEqual([true, true]);
    portal.doors.set("ada", "a newer one");
    const fields = { user: { keep: true as const }, password: { value: "a newer one" } };
    expect(
      await connectAppAccount(h.deps, h.asking, "portal", { key: "ada", over: its.form?.over ?? null, fields }),
    ).toBeNull();
    expect(await h.call("visit", { key: "ada" })).toMatchObject({ status: 200 });
    await h.settle();
    expect((await h.call("heard")).filter((one: string) => one.startsWith("ada"))).toEqual([
      "ada connected",
      "ada needs_reconnect",
      "ada replaced",
    ]);
  });

  test("go when its code or a person lets go of one", async () => {
    await connect("ada");
    await connect("bob");
    await h.call("drop", { key: "ada" });
    await h.call("drop", { key: "ada" });
    await disconnectAppAccount(h.deps, h.asking, "portal", "bob");
    expect(await h.call("list")).toEqual([]);
    await h.settle();
    // Of one account in their order, of several in any.
    const heard: string[] = await h.call("heard");
    expect(heard.filter((one) => one.startsWith("ada"))).toEqual(["ada connected", "ada removed"]);
    expect(heard.filter((one) => one.startsWith("bob"))).toEqual(["bob connected", "bob removed"]);
  });

  test("are told apart on the Vault item that some of them point at", async () => {
    const vault = { ...h.deps, sources: {} };
    const { id } = await createVaultItem(vault, h.f.owner.id, h.f.org.id, {
      ...{ kind: "login" as const, scope: "team" as const, title: "Portal", website: "https://portal.example.com" },
      ...{ username: "ada", secret: "ada's password" },
      access: { everyone: true, roleIds: [], userIds: [], allAgents: false, agentIds: [] },
    });
    for (const key of ["north", "south"])
      expect(await connect(key, { user: { value: "ada" }, password: { item: id } } as never)).toBeNull();
    const { apps } = await getVaultItem(vault, h.f.owner.id, h.f.org.id, id);
    expect(apps.map(({ fields }) => fields.map(({ account }) => account))).toEqual([
      ["portal: north", "portal: south"],
    ]);
  });

  test("are added by who looks after the app, and by nobody else it is open to", async () => {
    const member = await addMember(h.f.db, h.f.org.id, "member");
    await expect(connect("ada", typed("ada"), null, member.id)).rejects.toMatchObject({ code: expect.any(String) });
    await connect("ada");
    expect((await listAccountKeys(h.f.db, h.asking, "portal")).keys).toMatchObject([
      { key: "ada", connectedAs: "Client of ada", mayConnect: true, mayDisconnect: true },
    ]);
  });
});

test("a password the code may read is in none of its words, whichever call it read it in", async () => {
  await opens(portalApp({ readable: true }));
  await connect("ada");
  const logs: string[] = [];
  const failed = await h.call("says", { word: "ada's password" }).catch((error: { failure: unknown }) => error.failure);
  expect(JSON.stringify([failed, logs])).not.toContain("ada's password");
});
