/** A person gives an app the places it reads, one by one, and takes them back (ADR 0409 §6, ADR 0401 §3 to §5). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  appAccess,
  changeAppAccess,
  createRole,
  decideReachRequest,
  joinAppAudience,
  type ReachApproval,
  setMemberRoles,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox } from "./executions-app";
import { addMember, type Fixture } from "./fixtures";
import { channel, folder, join, message, placesSource } from "./places-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

const ROOM = 'room: need.channel({ label: "Requests", read: "from_now" }),';
const PAST = 'room: need.channel({ label: "Requests", read: "history" }),';
let a: ExecutionsApp;
let f: Fixture;
/** Bia manages the workspace's apps. Max is an administrator. Ana owns the app and the workspace. */
let [ana, bia, max] = ["", "", ""];
const open = async (needs: string) => {
  a = await executionsApp(sandbox, placesSource(needs), undefined, undefined, null);
  f = a.f;
  ana = f.owner.id;
  bia = (await addMember(f.db, f.org.id, "member", "Bia")).id;
  max = (await addMember(f.db, f.org.id, "admin", "Max")).id;
  const keepers = await createRole(f.db, ana, f.org.id, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(f.db, ana, f.org.id, bia, [keepers.id]);
};
afterEach(() => a?.close());

const as = (userId: string) => ({ ...a.asking, userId });
const access = (userId = ana) => appAccess(f.db, as(userId));
const change = (userId: string, what: Partial<Parameters<typeof changeAppAccess>[2]>) =>
  changeAppAccess(a.deps, as(userId), { changes: [], ...what });
const decide = async (userId: string, approve: ReachApproval[]) => {
  const { request } = await access();
  if (!request) throw new Error("nothing is asked");
  return decideReachRequest(a.deps, { ...as(userId), request: request.id }, approve);
};
const give = (userId: string, place: ReachApproval["place"], need = "room") =>
  decide(userId, [{ id: `place:${need}`, place }]);
/** As the card sends it where it said that the channel is private. */
const givePrivate = (userId: string, id: string) =>
  decide(userId, [{ id: "place:room", place: { channel: id }, knowsPrivate: true }]);
const secret = async (...members: string[]) => {
  const { id } = await channel(f, { name: `board-${crypto.randomUUID().slice(0, 8)}`, visibility: "private" });
  for (const one of members) await join(f.db, f, id, one);
  return id;
};
const look = (code: string) => a.call("look", { code });
/** What a call that is refused says. Not `expect(…).rejects`: it holds the loop the stand-in's worker answers on. */
const refusal = (call: Promise<unknown>) =>
  call.then(
    () => "answered",
    (error: Error) => error.message,
  );
const texts = () => look("return (await ctx.needs.room.history()).messages.map(({ text }) => text)");

describe("a place is given", () => {
  beforeEach(() => open(ROOM));

  test("by whoever manages apps, who chooses it, and the Version goes live with it", async () => {
    const { request } = await access();
    expect(request?.pieces).toEqual([
      { id: "place:room", kind: "place", need: "room", is: "channel", label: "Requests" },
    ]);
    await expect(decide(bia, [{ id: "place:room" }])).rejects.toMatchObject({ code: "workspace_app.no_such_place" });
    // What it never may: a direct conversation, a routine's room, one that is archived, another workspace's.
    for (const over of [
      { kind: "dm" as const, dmKey: "x", visibility: "private" as const },
      { kind: "task" as const },
      { archivedAt: new Date() },
    ]) {
      const { id } = await channel(f, over);
      await join(f.db, f, id, bia);
      await expect(give(bia, { channel: id })).rejects.toMatchObject({ code: "workspace_app.no_such_place" });
    }
    await expect(give(bia, { channel: crypto.randomUUID() })).rejects.toMatchObject({
      code: "workspace_app.no_such_place",
    });
    // It never gets more than its source asks for.
    await expect(give(bia, { channel: f.general.id, history: true })).rejects.toThrow();
    await message(f, { body: "before", createdAt: new Date(Date.now() - 60_000) });
    await give(bia, { channel: f.general.id });
    await message(f, { body: "after" });
    expect(await texts()).toEqual(["after"]);
    expect((await access()).places).toMatchObject([
      { need: "room", label: "Requests", place: { id: f.general.id }, history: false, private: false, used: true },
    ]);
    const [entry] = await f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "workspace_app.reach_approved"));
    expect(entry).toMatchObject({
      actorId: bia,
      details: { kind: "place", need: "room", place: f.general.name, history: false },
    });
  });

  test("a private channel by a member of it alone, administrator or not", async () => {
    const id = await secret(bia);
    await expect(givePrivate(max, id)).rejects.toMatchObject({ code: "workspace_app.not_in_channel" });
    // Public as they picked it, it turned private before they approved: nothing had told them who may come to see it.
    await expect(give(bia, { channel: id })).rejects.toMatchObject({ code: "workspace_app.private_channel" });
    await givePrivate(bia, id);
    await message(f, { channelId: id, body: "between us" });
    expect(await texts()).toEqual(["between us"]);
    // Whoever approved it may leave: that changes nothing.
    await f.db.delete(schema.channelMembers).where(eq(schema.channelMembers.userId, bia));
    expect(await texts()).toEqual(["between us"]);
    // Its name is for who may know of it.
    const names = async (userId: string) =>
      (await access(userId)).places.map(({ place, private: isPrivate }) => [place !== null, isPrivate]);
    expect(await names(bia)).toEqual([[false, true]]);
    expect(await names(max)).toEqual([[true, true]]);
  });
});

describe("the history", () => {
  test("is a choice, and from now on where nothing was said", async () => {
    await open(PAST);
    await message(f, { body: "before", createdAt: new Date(Date.now() - 60_000) });
    await give(bia, { channel: f.general.id });
    expect(await texts()).toEqual([]);
    // Whoever gave less than was asked isn't asked again by the next Version.
    const next = { ...placesSource(PAST), "notes.md": "More" };
    expect(await a.submit(next, 1)).toMatchObject({ ok: true, live: true });
  });

  test("is asked for where a later Version wants it, and given over the place it had", async () => {
    await open(ROOM);
    await message(f, { body: "before", createdAt: new Date(Date.now() - 60_000) });
    await give(bia, { channel: f.general.id });
    expect(await a.submit(placesSource(PAST), 1)).toMatchObject({ live: false, waits: "approval" });
    const { request } = await access();
    expect(request?.pieces).toMatchObject([{ id: "place:room", adds: ["history"], now: f.general.id }]);
    // Until then the live one reads as it did.
    expect(await texts()).toEqual([]);
    await give(bia, { channel: f.general.id, history: true });
    expect(await texts()).toEqual(["before"]);
  });
});

describe("a channel that turns private", () => {
  test("stops the app until a member who manages apps lets it read again", async () => {
    await open(ROOM);
    const { id } = await channel(f, {});
    await join(f.db, f, id, bia);
    await give(bia, { channel: id });
    await message(f, { channelId: id, body: "one" });
    const since = await look("return (await ctx.needs.room.history()).since");
    await f.db.update(schema.channels).set({ visibility: "private" }).where(eq(schema.channels.id, id));
    expect(await refusal(texts())).toContain("not_bound");
    expect((await access(bia)).places).toMatchObject([{ stopped: "private", again: true, private: true }]);
    expect((await access(max)).places).toMatchObject([{ stopped: "private", again: false }]);
    // It isn't asked for again as if nobody had approved it.
    expect((await access()).placesMissing).toEqual([]);
    for (const userId of [ana, max])
      await expect(change(userId, { placesOn: ["room"] })).rejects.toMatchObject({
        code: "workspace_app.not_in_channel",
      });
    await change(bia, { placesOn: ["room"] });
    expect(await texts()).toEqual(["one"]);
    expect(await look(`return ctx.needs.room.changes(${JSON.stringify(since)})`)).toEqual({ startOver: true });
  });

  test("a channel that is archived ends it, and another can be asked for", async () => {
    await open(ROOM);
    const { id } = await channel(f, {});
    await give(bia, { channel: id });
    await f.db.update(schema.channels).set({ archivedAt: new Date() }).where(eq(schema.channels.id, id));
    expect(await access()).toMatchObject({
      places: [{ stopped: "gone" }],
      placesMissing: [{ need: "room", asked: false }],
    });
    const { request } = await change(ana, { placesAgain: ["room"] });
    expect(request?.pieces).toMatchObject([{ id: "place:room" }]);
    await give(bia, { channel: f.general.id });
    await message(f, { body: "here now" });
    expect(await texts()).toEqual(["here now"]);
  });
});

describe("opening it to more people, once it reads a private channel", () => {
  const everyone = { who: { type: "everyone" as const }, level: "use" as const };
  let id = "";
  beforeEach(async () => {
    await open(ROOM);
    id = await secret(bia);
    await givePrivate(bia, id);
  });

  test("says which and how many more people, and takes a member's word", async () => {
    await change(ana, { changes: [everyone] });
    const asked = async (userId: string) => (await access(userId)).request?.pieces;
    const [{ name } = { name: "" }] = await f.db.select().from(schema.channels).where(eq(schema.channels.id, id));
    // Bia, Max: Ana, who owns the app, sees it already.
    expect(await asked(bia)).toMatchObject([{ privately: { places: [name], more: 2, member: true } }]);
    expect(await asked(ana)).toMatchObject([{ privately: { places: [name], more: 2, member: false } }]);
    const piece = { id: "audience:everyone" };
    await expect(decide(max, [{ ...piece, knowsPrivate: true }])).rejects.toMatchObject({
      code: "workspace_app.not_in_channel",
    });
    await expect(decide(bia, [piece])).rejects.toMatchObject({ code: "workspace_app.private_places" });
    expect((await access()).audience).toEqual([]);
    await decide(bia, [{ ...piece, knowsPrivate: true }]);
    expect((await access()).audience).toHaveLength(1);
    // The same people at another level see no more of it.
    await change(ana, { changes: [{ ...everyone, level: "edit" }] });
    expect((await asked(bia))?.[0]).not.toHaveProperty("privately");
    await decide(max, [piece]);
    expect((await access()).audience).toMatchObject([{ level: "edit" }]);
  });

  test("nobody lets themselves in who isn't a member of it", async () => {
    await expect(joinAppAudience(a.deps, as(max))).rejects.toMatchObject({ code: "workspace_app.not_in_channel" });
    await joinAppAudience(a.deps, as(bia));
    expect((await access()).audience).toHaveLength(1);
  });

  test("a private channel given in the same decision is told of on its own row", async () => {
    await a.close();
    await open(ROOM);
    const other = await secret(bia);
    await change(ana, { changes: [everyone] });
    await decide(bia, [
      { id: "place:room", place: { channel: other }, knowsPrivate: true },
      { id: "audience:everyone" },
    ]);
    expect(await access()).toMatchObject({ audience: [{ level: "use" }], places: [{ private: true }] });
  });
});

describe("a place is taken back", () => {
  test("at once, by its owner too, and asked for again", async () => {
    await open(`${ROOM} papers: need.folder({ label: "Invoices" }), handbook: need.wiki({ label: "How we work" }),`);
    const { id: papers } = await folder(f, "Invoices");
    await decide(bia, [
      { id: "place:room", place: { channel: f.general.id } },
      { id: "place:papers", place: { folder: papers } },
      { id: "place:handbook" },
    ]);
    await look("await ctx.needs.papers.list(); await ctx.workspace.search('x')");
    const has = await access();
    expect(has.places.map(({ need, reads }) => [need, reads.length, reads.at(-1)]).sort()).toEqual([
      ["handbook", 14, 0],
      ["papers", 14, 1],
      ["room", 14, 0],
    ]);
    expect(has.otherReads.at(-1)).toBe(1);
    const now = await change(ana, { placesOut: ["papers", "handbook"] });
    expect(now.places.map(({ need }) => need)).toEqual(["room"]);
    expect(now.placesMissing.map(({ need }) => need).sort()).toEqual(["handbook", "papers"]);
    expect(await refusal(look("return ctx.needs.papers.list()"))).toContain("not_bound");
    const { request } = await change(ana, { placesAgain: ["papers"] });
    expect(request?.pieces.map(({ id }) => id)).toEqual(["place:papers"]);
  });

  test("a folder that is deleted ends it", async () => {
    await open('papers: need.folder({ label: "Invoices" }),');
    const { id } = await folder(f, "Invoices");
    await give(bia, { folder: id }, "papers");
    await f.db.delete(schema.driveFolders).where(eq(schema.driveFolders.id, id));
    expect(await refusal(look("return ctx.needs.papers.list()"))).toContain("not_bound");
    expect(await access()).toMatchObject({
      places: [{ stopped: "gone", place: null }],
      placesMissing: [{ need: "papers" }],
    });
  });
});

test("what this server can't give yet isn't asked for, and its Version waits", async () => {
  await open(`${ROOM} helper: need.directory({ label: "Who works here" }),`);
  expect((await access()).request).toBeNull();
});
