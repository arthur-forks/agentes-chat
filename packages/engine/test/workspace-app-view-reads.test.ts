/**
 * What an app read in a person's name, for that person alone (ADR 0409 §8, ADR 0414 §8), and the messages its handler is
 * told of through the views it was lent (ADR 0406 §6).
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { APP_VIEW_READ_DAYS_KEPT } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  appAccess,
  changeAppState,
  forgetViewReads,
  listAppAudit,
  markThreadConfidential,
  openDm,
  takeBackView,
  type ViewRead,
  viewReads,
} from "../src/index";
import { executionsSandbox } from "./executions-app";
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
const short = ({ kind, channel, reads, items, away }: ViewRead) => [kind, channel?.name ?? null, reads, items, away?.by];

describe("what it read in your name", () => {
  test("is counted by place and day, apart while they use it and while they are away, with what started that", async () => {
    await p.lend(p.bia, AWAY);
    for (const body of ["one", "two", "three"]) await p.said({ channelId: p.team, body });
    await p.page({ title: "A page" });
    const history = `await ${VIEW_OF(p.bia)}.channels.history("${p.team}");`;
    await p.by(p.bia, `${history} ${history} await ${VIEW_OF(p.bia)}.pages.list(); await ${VIEW_OF(p.bia)}.files.list();`);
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
    const { rows } = await listAppAudit(p.f.db, p.a.asking);
    expect(rows.filter(({ action }) => action.includes("view"))).toEqual([]);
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
    expect(more).toEqual([]);
    expect(one?.text).toBe("Two lamps are missing");
    expect((one?.ways as { person: string }[]).map(({ person }) => person).sort()).toEqual([p.bia, p.caio].sort());
    for (const who of [p.bia, p.caio]) expect((await read(who)).map(short)).toEqual([["channel", "team", 1, 1, "event"]]);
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

  test("of a blocked person isn't told, and what was said meanwhile isn't after", async () => {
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
    expect((await told()).map(({ text }) => text)).toContain("back");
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
