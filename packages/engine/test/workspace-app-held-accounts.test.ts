/**
 * An account the app signs in to by itself (ADR 0408 §8, ADR 0407 §9): a person pairs a phone on the app's own page, the app
 * keeps the sign-in, and the platform keeps the record of it.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, isNull, schema } from "@agenteschat/db";
import {
  appActivity,
  changeAppAccess,
  decideReachRequest,
  deleteWorkspaceApp,
  disconnectAppAccount,
  listAccountKeys,
  type ReachPieceView,
} from "../src/index";
import { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { type HeldApp, heldApp, type PhoneService, phoneService } from "./held-app";
import { PHONES } from "./phones-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let service: PhoneService;
let h: HeldApp;
/** What a person was asked before the app went live. */
let asked: ReachPieceView[] = [];
beforeEach(async () => {
  service = phoneService();
  h = await heldApp(sandbox, PHONES, service, (_, pieces) => {
    asked = pieces;
    return pieces.map(({ id }) => ({ id }));
  });
});
afterEach(async () => {
  await h.close();
  service.stop();
});

/** Somebody of the team who may use the app, and no more. */
async function teammate(name: string) {
  const { id } = await addMember(h.f.db, h.f.org.id, "member", name);
  const who = { type: "person" as const, id };
  const { request } = await changeAppAccess(h.deps, h.asking, { changes: [{ who, level: "use" }] });
  if (!request) throw new Error("nobody has to approve it");
  const pieces = request.pieces.map(({ id }) => ({ id }));
  await decideReachRequest(h.deps, { ...h.asking, request: request.id }, pieces);
  return id;
}
/** What waits in the inboxes about the app's accounts. */
const notices = async () => {
  const { notifications } = schema;
  const open = and(eq(notifications.kind, "workspace_app_account"), isNull(notifications.doneAt));
  const rows = await h.f.db.select().from(notifications).where(open);
  return rows.map(({ userId, source, latest }) => ({ userId, source, latest }));
};
const shown = async (key: string) => (await h.call("numbers")).find((one: { id: string }) => one.id === key);
/** A person pairs a phone: they ask on the page, read the code there and scan it. */
async function pair(key: string, phone: string, by = h.f.owner.id) {
  await h.call("pair", { id: key }, by);
  await h.settle();
  await h.until(async () => (await shown(key))?.code, "a code");
  service.scan((await shown(key)).code, phone);
  await h.until(async () => (await h.account(key))?.broken === null, "the sign-in");
  await h.settle();
}

describe("a phone paired on the app's page", () => {
  test("is connected as the phone, by whoever paired it, and the app keeps its line", async () => {
    await pair("sales", "+1 555 0100");
    expect(await h.account("sales")).toMatchObject({
      connectedAs: "+1 555 0100",
      connectedByUserId: h.f.owner.id,
      broken: null,
    });
    expect((await h.row("sales")).stoppedAt).toBeNull();
    expect(service.signedIn.size).toBe(1);
  });

  test("disconnected: logs out at the service, stops the Listener and removes the rows", async () => {
    await pair("sales", "+1 555 0100");
    await pair("support", "+1 555 0101");
    await disconnectAppAccount(h.deps, h.asking, "phone", "sales");
    // Nobody is connected by it from this moment on, whatever the service answers.
    expect(await h.account("sales")).toBeUndefined();
    await h.settle();
    await h.down("sales");
    expect(service.loggedOut).toEqual(["+1 555 0100"]);
    expect((await h.row("sales")).stoppedBy).toBe("app");
    expect((await h.call("numbers")).map(({ id }: { id: string }) => id)).toEqual(["support"]);
    expect(await h.changesLeft()).toEqual([]);
    expect(await h.account("support")).toMatchObject({ broken: null });
  });
});

describe("a phone that the service signs out", () => {
  test("needs pairing again: whoever paired it is told, with the page to do it on, until it is", async () => {
    const bia = await teammate("Bia");
    await pair("sales", "+1 555 0100", bia);
    service.remove("+1 555 0100");
    await h.until(async () => (await h.account("sales"))?.broken === "app", "the app to say so");
    await h.settle();
    expect(await notices()).toEqual([
      {
        userId: bia,
        source: { workspaceAppId: h.app.id, label: "Phones", appHandle: "long-work", appRoute: "/phones" },
        latest: { title: "phone", reason: "app", accounts: 1, accountKey: "+1 555 0100" },
      },
    ]);
    expect(await h.view(bia)).toMatchObject({
      state: "needs_reconnect",
      held: { at: "/phones" },
      many: { total: 1, broken: 1 },
      mayConnect: true,
      form: null,
    });
    expect((await h.row("sales")).stoppedAt).not.toBeNull();

    await pair("sales", "+1 555 0100", bia);
    expect(await notices()).toEqual([]);
    expect((await h.row("sales")).stoppedAt).toBeNull();
  });
});

describe("the phones the app keeps", () => {
  test("are listed for whoever looks after it, the ones to pair again first, and to others only theirs", async () => {
    const bia = await teammate("Bia");
    await pair("sales", "+1 555 0100");
    await pair("support", "+1 555 0101", bia);
    const keys = async (userId: string, search?: string) =>
      (await listAccountKeys(h.f.db, { ...h.asking, userId }, "phone", { search })).keys.map(({ key }) => key);
    expect(await keys(h.f.owner.id)).toEqual(["sales", "support"]);
    expect(await keys(bia)).toEqual(["support"]);
    expect(await keys(h.f.owner.id, "0101")).toEqual(["support"]);
    service.remove("+1 555 0101");
    await h.until(async () => (await h.account("support"))?.broken === "app", "the app to say so");
    const { keys: shown } = await listAccountKeys(h.f.db, h.asking, "phone");
    expect(shown).toMatchObject([
      { key: "support", why: "app", said: "The phone was removed from the service", connectedBy: { name: "Bia" } },
      { key: "sales", why: null, connectedAs: "+1 555 0100", mayDisconnect: true },
    ]);
    expect(await h.view()).toMatchObject({ many: { total: 2, broken: 1 }, connectedAs: null });
  });

  test("go with the word of whoever approved that the app holds them, which is asked for apart", async () => {
    await pair("sales", "+1 555 0100");
    expect(asked.find(({ kind }) => kind === "account")).toMatchObject({
      ...{ account: "phone", held: true, hosts: ["phones.example.com"], readable: [], fields: [] },
    });
    await changeAppAccess(h.deps, h.asking, { changes: [], accountsOut: ["phone"] });
    await h.settle();
    expect(await h.view()).toMatchObject({ state: "not_connected", approved: false, mayConnect: false });
    await h.down("sales");
    // The app stopped its line. It may not reach the service any more to log out, and a person hears that it couldn't.
    expect((await h.row("sales")).stoppedBy).toBe("app");
    expect(service.loggedOut).toEqual([]);
    expect(await h.changesLeft()).toMatchObject([{ account: "phone", key: "sales", state: "removed" }]);
  });
});

describe("a service that doesn't answer the log-out", () => {
  test("keeps nobody connected, and the log-out waits for a person once the app gave up", async () => {
    await pair("sales", "+1 555 0100");
    service.answers(false);
    await disconnectAppAccount(h.deps, h.asking, "phone", "sales");
    expect(await h.account("sales")).toBeUndefined();
    // Tried at once, and after 10 s, a minute, 5 and 15 minutes.
    for (const wait of [0, 10, 60, 5 * 60, 15 * 60]) {
      h.later(wait * 1000);
      await h.settle();
    }
    expect(service.loggedOut).toEqual([]);
    const { needs } = await appActivity(h.deps, h.asking);
    const error = { appCode: "still_signed_in", message: "The service answered 503" };
    expect(needs.rows).toMatchObject([{ kind: "account", account: "phone", count: 1, failure: { error } }]);
    const { notifications } = schema;
    const told = await h.f.db.select().from(notifications).where(eq(notifications.kind, "workspace_app_halted"));
    expect(told).toMatchObject([{ userId: h.f.owner.id, waiting: true, latest: { account: "phone", halted: 1 } }]);

    service.answers(true);
    expect(await h.changes.decide(h.asking, { account: "phone", act: "retry" })).toEqual({ count: 1 });
    await h.settle();
    expect(service.loggedOut).toEqual(["+1 555 0100"]);
    expect(await h.changesLeft()).toEqual([]);
    expect(await h.call("numbers")).toEqual([]);
    expect((await appActivity(h.deps, h.asking)).needs.rows).toEqual([]);
  });

  test("is paired again as another phone: the one before is signed out first, and the new one stays", async () => {
    await pair("sales", "+1 555 0100");
    service.answers(false);
    await disconnectAppAccount(h.deps, h.asking, "phone", "sales");
    await h.settle();
    // Nobody is connected by it, so the page offers to pair it, though it is still signed in there.
    expect(await shown("sales")).toMatchObject({ paired: false, phone: null });
    service.answers(true);
    await pair("sales", "+1 555 0199");
    expect(service.loggedOut).toEqual(["+1 555 0100"]);
    expect([...service.signedIn.values()]).toEqual(["+1 555 0199"]);
    expect(await h.account("sales")).toMatchObject({ connectedAs: "+1 555 0199", broken: null });
    expect(await h.changesLeft()).toEqual([]);
  });
});

test("a phone paired again before its log-out was told stays, with the one before signed out", async () => {
  await pair("sales", "+1 555 0100");
  await disconnectAppAccount(h.deps, h.asking, "phone", "sales");
  // The service fails for a moment and the copy starts anew, before the app hears that somebody disconnected the phone.
  service.answers(false);
  await h.down("sales");
  service.answers(true);
  await h.after(2000);
  await h.until(async () => (await shown("sales")).code, "a code");
  expect(service.loggedOut).toEqual(["+1 555 0100"]);
  service.scan((await shown("sales")).code, "+1 555 0100");
  await h.until(async () => (await h.account("sales"))?.broken === null, "the sign-in");
  await h.settle();
  expect(await h.changesLeft()).toEqual([]);
  expect(await shown("sales")).toMatchObject({ paired: true });
  expect((await h.row("sales")).stoppedAt).toBeNull();
  expect(service.signedIn.size).toBe(1);
});

test("deleting the app signs its phones out, which stops their Listener first as ever", async () => {
  await pair("sales", "+1 555 0100");
  await pair("support", "+1 555 0101");
  expect(await deleteWorkspaceApp(h.deps as never, h.asking)).toEqual({ notLoggedOut: [] });
  expect(service.loggedOut.sort()).toEqual(["+1 555 0100", "+1 555 0101"]);
});
