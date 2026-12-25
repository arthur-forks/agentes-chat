/**
 * What an app read in a person's name, for that person alone (ADR 0409 §8, ADR 0414 §8), and the messages its handler is
 * told of through the views it was lent (ADR 0406 §6).
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { APP_VIEW_READ_DAYS_KEPT } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  appAccess,
  changeAppAccess,
  changeAppState,
  decideReachRequest,
  forgetViewReads,
  indexSource,
  lendView,
  markThreadConfidential,
  openDm,
  takeBackView,
  type ViewRead,
  viewReads,
} from "../src/index";
import { startedBy } from "../src/workspace-apps/views/reads";
import { executionsApp, executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { channel, join, message } from "./places-app";
import { hearing } from "./posts-app";
import { AWAY, IN_USE, VIEW_OF, type ViewsApp, viewsApp } from "./views-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let p: ViewsApp;
beforeEach(async () => {
  p = await viewsApp(sandbox);
});
afterEach(() => p?.a.close());

const read = async (userId = p.bia, asked: Parameters<typeof viewReads>[2] = {}) =>
  (await viewReads(p.f.db, p.as(userId), asked)).reads;
const short = ({ kind, channel, reads, items, away }: ViewRead) => [
  kind,
  channel?.name ?? null,
  reads,
  items,
  away?.by,
];

describe("what it read in your name", () => {
  test("is counted by place and day, apart while they use it and while they are away, with what started that", async () => {
    await p.lend(p.bia, AWAY);
    for (const body of ["one", "two", "three"]) await p.said({ channelId: p.team, body });
    await p.page({ title: "A page" });
    const history = `await ${VIEW_OF(p.bia)}.channels.history("${p.team}");`;
    await p.by(
      p.bia,
      `${history} ${history} await ${VIEW_OF(p.bia)}.pages.list(); await ${VIEW_OF(p.bia)}.files.list();`,
    );
    const { execution } = await p.away(history);
    const all = await read();
    // Three messages three times: twice as they used it. The files' list was empty, and read nothing.
    expect(all.map(short)).toEqual([
      ["channel", "team", 1, 3, "execution"],
      ["wiki", null, 1, 1, undefined],
      ["channel", "team", 2, 6, undefined],
    ]);
    expect(all[0]?.away).toEqual({ by: "execution", name: "steps", ended: "done" });
    expect(all[0]?.day).toBe(p.a.now().toISOString().slice(0, 10));
    // What started it is gone: it says that much and no more.
    await p.f.db.delete(schema.workspaceAppExecutions).where(eq(schema.workspaceAppExecutions.id, execution));
    expect((await read())[0]?.away).toMatchObject({ by: "execution", ended: null });
  });

  test("tells a new message from the other things that the app's code is told of", () => {
    const by = (name: string) => startedBy({ caller: { via: "event" }, called: { kind: "handler", name } })?.name;
    expect(["on.message", "on.takenBack", "accounts.phones.onChange"].map(by)).toEqual([
      "",
      "takenBack",
      "phones.onChange",
    ]);
  });

  test("is found by kind and by words, a page at a time", async () => {
    await p.lend(p.bia, AWAY);
    const now = Date.now();
    const row = (nth: number, over: object) => ({
      ...{ orgId: p.f.org.id, appId: p.a.app.id, userId: p.bia, day: "2026-12-01", kind: "files" as const, place: "" },
      ...{ startedBy: "schedule" as const, startedName: `every-${nth}`, startedId: null, reads: 1, items: 1 },
      ...{ lastAt: new Date(now - nth * 1000), ...over },
    });
    await p.f.db.insert(schema.workspaceAppViewReads).values([
      ...Array.from({ length: 60 }, (_, nth) => row(nth, {})),
      row(90, { kind: "channel", place: p.team, startedBy: "", startedName: "" }),
      // One they are in no more is named to nobody, and not found by its name.
      row(91, { kind: "channel", place: p.results, startedBy: "", startedName: "" }),
    ]);
    const first = await viewReads(p.f.db, p.as(p.bia));
    expect(first.reads).toHaveLength(50);
    const second = await viewReads(p.f.db, p.as(p.bia), { after: first.next as string });
    expect(second.next).toBeNull();
    expect(new Set([...first.reads, ...second.reads].map(({ id }) => id)).size).toBe(62);
    expect(second.reads.at(-1)?.channel).toEqual({ id: p.results, name: null });
    expect((await read(p.bia, { kind: "channel" })).map(({ channel }) => channel?.name)).toEqual(["team", null]);
    expect((await read(p.bia, { search: "TEA" })).map(short)).toEqual([["channel", "team", 1, 1, undefined]]);
    expect(await read(p.bia, { search: "results" })).toEqual([]);
    expect(await read(p.bia, { search: "every-7" })).toHaveLength(1);
    expect(await read(p.bia, { search: "100%" })).toEqual([]);
    const refused = await viewReads(p.f.db, p.as(p.bia), { after: "nonsense" }).catch(({ code }) => code);
    expect(refused).toBe("workspace_app.bad_cursor");
  });

  test("is theirs alone: neither whoever owns the app and the workspace, nor any list of the app's, has a word of it", async () => {
    await p.lend(p.bia, AWAY);
    await p.away(`await ${VIEW_OF(p.bia)}.channels.list();`);
    expect(await read()).toHaveLength(1);
    for (const other of [p.f.owner.id, p.caio]) expect(await read(other)).toEqual([]);
    const { places, otherReads } = await appAccess(p.f.db, p.a.asking);
    expect([...places.flatMap(({ reads }) => reads), ...otherReads].filter((count) => count > 0)).toEqual([]);
  });

  test("stays after they take it back, for as long as it is kept", async () => {
    await p.lend(p.bia, IN_USE);
    await p.by(p.bia, `await ${VIEW_OF(p.bia)}.channels.list();`);
    await takeBackView(p.a.deps, p.as(p.bia));
    expect(await read()).toHaveLength(1);
    const later = (days: number) => new Date(p.a.now().getTime() + days * 86_400_000);
    await forgetViewReads(p.f.db, later(APP_VIEW_READ_DAYS_KEPT));
    expect(await read()).toHaveLength(1);
    await forgetViewReads(p.f.db, later(APP_VIEW_READ_DAYS_KEPT + 1));
    expect(await read()).toEqual([]);
  });
});

describe("a message of a channel that whoever lends their view is in", () => {
  const told = async () => (await p.told()).map(({ text, ways, gap }) => ({ text, ways, ...(gap ? { gap } : {}) }));

  test("is told once, with everybody whose view it came through, and counts as read in each one's name", async () => {
    await p.join(p.team, p.caio);
    await p.lend(p.bia, AWAY);
    await p.lend(p.caio, AWAY);
    await p.said({ channelId: p.team, body: "Two lamps are missing" });
    // In a channel that only one of them is in.
    await p.said({ channelId: (await p.channel({})).id, body: "Nobody lends this" });
    await p.settle();
    await p.settle();
    const [one, ...more] = await told();
    if (!one) throw new Error("it was told of nothing");
    expect(more).toEqual([]);
    expect(one.text).toBe("Two lamps are missing");
    expect((one.ways as { person: string }[]).map(({ person }) => person).sort()).toEqual([p.bia, p.caio].sort());
    for (const who of [p.bia, p.caio])
      expect((await read(who)).map(short)).toEqual([["channel", "team", 1, 1, "event"]]);
  });

  test("isn't, of a view lent only while they use it, nor of a direct conversation or a confidential thread", async () => {
    await p.lend(p.caio, IN_USE);
    await p.join(p.team, p.caio);
    await p.said({ channelId: p.team, body: "to one who isn't away" });
    await p.lend(p.bia, AWAY);
    const { id: dm } = await openDm(p.f.db, p.bia, p.f.org.id, { userId: p.f.owner.id });
    await p.said({ channelId: dm, body: "between us" });
    const root = await p.said({ channelId: p.team, body: "a root" });
    await p.f.db.transaction((tx) =>
      markThreadConfidential(tx, { orgId: p.f.org.id, channelId: p.team, rootId: root.id }),
    );
    await p.said({ channelId: p.team, threadId: root.id, body: "sealed" });
    await p.settle();
    expect(JSON.stringify(await told())).not.toMatch(/between us|sealed|isn't away/);
  });

  test("that waited is told to nobody's handler once the view was taken back, and its code is told whose", async () => {
    await p.lend(p.bia, AWAY);
    await p.said({ channelId: p.team, body: "too late" });
    await takeBackView(p.a.deps, p.as(p.bia));
    await p.said({ channelId: p.team, body: "after" });
    await p.settle();
    expect(await told()).toEqual([]);
    expect(await p.lost()).toEqual([{ person: p.bia }]);
    expect(await read()).toEqual([]);
  });

  test("lent again while its code never took the loss: nothing comes in their name until it does", async () => {
    await p.lend(p.bia, AWAY);
    await p.clears(false);
    await takeBackView(p.a.deps, p.as(p.bia));
    await p.settle();
    await p.lend(p.bia, AWAY);
    await p.said({ channelId: p.team, body: "held" });
    await p.settle();
    expect(await told()).toEqual([]);
    await p.clears(true);
    await p.later(86_400_000);
    await p.settle();
    expect(await p.lost()).toEqual([{ person: p.bia }]);
    expect((await told()).map(({ text }) => text)).toEqual(["held"]);
  });

  test("names of its files the ones that one of them has the app read, and all where the channel itself was given", async () => {
    const old = await p.file({ title: "old.txt", createdAt: new Date(Date.now() - 60_000) });
    const fresh = await p.file({ title: "new.txt" });
    const said = { channelId: p.team, meta: { artifacts: [{ id: old.id }, { id: fresh.id }] } };
    const files = async () =>
      (await p.told()).map((one) => (one.files as { name: string }[]).map(({ name }) => name).sort());
    await p.lend(p.bia, { away: true, history: false });
    await p.f.db
      .update(schema.artifacts)
      .set({ createdAt: new Date(Date.now() + 1000) })
      .where(eq(schema.artifacts.id, fresh.id));
    await p.said({ ...said, body: "from now on" });
    await p.settle();
    expect(await files()).toEqual([["new.txt"]]);
    // Somebody else lends it with its history.
    await p.join(p.team, p.caio);
    await p.lend(p.caio, AWAY);
    await p.said({ ...said, body: "with its history" });
    await p.settle();
    expect((await files()).sort((a, b) => a.length - b.length)).toEqual([["new.txt"], ["new.txt", "old.txt"]]);
  });

  test("of a blocked person waits, and is told once they aren't", async () => {
    await p.lend(p.bia, AWAY);
    const blocked = (blockedAt: Date | null) =>
      p.f.db.update(schema.users).set({ blockedAt }).where(eq(schema.users.id, p.bia));
    await blocked(new Date());
    await p.said({ channelId: p.team, body: "while blocked" });
    await p.settle();
    expect(await told()).toEqual([]);
    await blocked(null);
    await p.said({ channelId: p.team, body: "back" });
    await p.settle();
    expect((await told()).map(({ text }) => text).sort()).toEqual(["back", "while blocked"]);
  });

  test("said while the app was paused is told after", async () => {
    await p.lend(p.bia, AWAY);
    const change = (what: "pause" | "resume") =>
      changeAppState({ ...p.a.deps, pubsub: p.f.pubsub } as never, p.a.asking, what);
    await change("pause");
    await p.said({ channelId: p.team, body: "meanwhile" });
    await p.settle();
    expect(await p.waiting()).toHaveLength(1);
    await change("resume");
    await p.settle();
    expect((await told()).map(({ text }) => text)).toEqual(["meanwhile"]);
  });
});

test("the Building guide's own example gives each person what came through their own view, and lets go of it", async () => {
  const guide = await Bun.file(new URL("../../app/skills/views.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, tables = ""] = /```sql\n([\s\S]*?)```/.exec(guide) ?? [];
  const a = await executionsApp(sandbox, { "index.ts": index, "migrations/0001_questions.sql": tables });
  const { f } = a;
  const { settle } = hearing(a);
  const [ana, rui] = [(await addMember(f.db, f.org.id, "member")).id, (await addMember(f.db, f.org.id, "member")).id];
  const changes = [ana, rui].map((id) => ({ who: { type: "person" as const, id }, level: "use" as const }));
  const { request } = await changeAppAccess(a.deps, a.asking, { changes });
  const pieces = request?.pieces.map(({ id }) => ({ id })) ?? [];
  await decideReachRequest(a.deps, { ...a.asking, request: request?.id ?? "" }, pieces);
  const team = await channel(f, { name: "team" });
  await join(f.db, f, team.id, ana);
  for (const userId of [ana, rui]) await lendView(a.deps, { ...a.asking, userId }, AWAY);
  await settle();
  const said = await message(f, { channelId: team.id, body: "Who has the ladder?" });
  await message(f, { channelId: team.id, body: "Good morning" });
  await settle();
  const asked = async (who: string) =>
    ((await a.call("questions", {}, who)) as { text: string }[]).map((one) => one.text);
  expect([await asked(ana), await asked(rui)]).toEqual([["Who has the ladder?"], []]);
  await indexSource(
    { db: f.db, search: f.search, gateway: f.gateway },
    { orgId: f.org.id, kind: "message", sourceId: said.id },
  );
  const find = (who: string) => a.call("find", { words: "ladder" }, who);
  expect(await find(ana)).toMatchObject([{ channel: "team" }]);
  expect(await find(rui)).toEqual([]);
  await takeBackView(a.deps, { ...a.asking, userId: ana });
  await settle();
  expect(await asked(ana)).toEqual([]);
  expect(await find(ana).catch((error) => error.failure)).toMatchObject({ code: "not_lent", reason: "view" });
  await a.close();
});
