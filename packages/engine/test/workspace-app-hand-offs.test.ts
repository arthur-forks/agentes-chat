import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  appExecution,
  appExecutionSteps,
  changeAppAccess,
  changeAppState,
  createRole,
  deleteWorkspaceApp,
  setMemberRoles,
} from "../src/index";
import { executionsSandbox, MINUTE } from "./executions-app";
import { addMember, everyoneWithout } from "./fixtures";
import { DOING, type HandOffsApp, handOffsApp, LONG } from "./hand-offs-app";
import { guideOf, SHOP, standInComputer } from "./visits-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
let computer = standInComputer();
let app: HandOffsApp;
beforeEach(async () => {
  computer = standInComputer();
  app = await handOffsApp(sandbox, computer);
}, 60_000);
afterEach(() => app?.a.close());

const HOUR = 60 * MINUTE;
const result = async (id: string) => (await app.a.row(id)).result;

describe("a page left to a person", () => {
  test("its card says what it waits for, on which computer and until when, and asks the channel's members", async () => {
    const id = await app.fills();
    const [card, more] = await app.cards();
    expect(more).toBeUndefined();
    expect(card).toMatchObject({
      body: DOING,
      card: {
        ...{ state: "waiting", doing: DOING, computer: "Studio", executionId: id, controller: null, endedAt: null },
        app: { handle: "long-work", name: "Long work" },
      },
    });
    const { createdAt, dueAt } = card?.card ?? { createdAt: "", dueAt: "" };
    expect(Date.parse(dueAt) - Date.parse(createdAt)).toBe(24 * HOUR);
    expect((await app.asked()).sort()).toEqual([app.f.owner.id, app.ana, app.rui].sort());
    expect(computer.holds).toEqual(["nobody"]);
    expect((await app.a.row(id)).state).not.toBe("done");
  });

  test("whoever takes it is the only one, and the code goes on in the same browser once they are done", async () => {
    const id = await app.fills();
    const [ana, rui] = [await app.by(id, app.ana), await app.by(id, app.rui)];
    expect(await app.people.take(ana)).toMatchObject({ state: "held", mine: true, controller: { name: "Ana" } });
    expect(await app.people.take(ana)).toMatchObject({ mine: true });
    await expect(app.people.take(rui)).rejects.toMatchObject({ code: "workspace_app.hand_off_taken" });
    for (const tries of [
      () => app.people.look(rui),
      () => app.people.use(rui, { events: [] }),
      () => app.people.end(rui, "done"),
      () => app.people.leave(rui),
    ])
      await expect(tries()).rejects.toMatchObject({ code: "workspace_app.hand_off_taken" });
    await app.settle();
    expect((await app.cards())[0]?.card).toMatchObject({ state: "held", controller: { id: app.ana } });
    expect(await app.asked()).toEqual([]);

    expect(await app.people.look(ana)).toMatchObject({ look: { host: SHOP } });
    const events = [{ kind: "mouse" as const, type: "mouseMoved" as const, x: 1, y: 2 }];
    expect(await app.people.use(ana, { events })).toEqual({ kept: false });
    expect(computer.handed).toEqual(events);
    expect(await app.people.end(ana, "done")).toMatchObject({ state: "done", mine: false });
    await expect(app.people.end(ana, "given_up")).rejects.toMatchObject({ code: "workspace_app.hand_off_over" });
    await app.settle();
    expect(await result(id)).toEqual({ after: "handed_over", how: { status: "done" }, total: "R$ 912,00" });
    expect(computer.holds).toEqual(["nobody", "person", "person", "code"]);
    expect((await app.cards())[0]?.card).toMatchObject({ state: "done", controller: { name: "Ana" } });
    expect(await app.taken()).toEqual([
      expect.objectContaining({ actorId: app.ana, appId: app.a.app.id, channelId: app.desk }),
    ]);
  });

  test("one who gives up is heard, and the browser is the code's again", async () => {
    const id = await app.fills();
    await app.people.take(await app.by(id, app.rui));
    await app.people.end(await app.by(id, app.rui), "given_up");
    await app.settle();
    expect(await result(id)).toEqual({ after: "handed_over", how: { status: "given_up" }, total: "R$ 912,00" });
  });

  test("nobody comes in a day, or in the time its code gives: the execution hears it, and the browser closes", async () => {
    const [day, hour] = [await app.fills(), await app.fills({ timeout: "1 hour" })];
    expect((await app.row(hour)).dueAt.getTime()).toBe((await app.row(hour)).createdAt.getTime() + HOUR);
    expect((await app.cards()).map(({ card }) => card.dueAt)).toContain((await app.row(hour)).dueAt.toISOString());
    await app.later(HOUR + MINUTE);
    expect(await result(hour)).toEqual({
      ...{ after: "handed_over", how: { status: "out_of_time" }, total: "visit_expired" },
    });
    expect((await app.row(day)).state).toBe("waiting");
    await app.later(24 * HOUR);
    expect((await result(day)).how).toEqual({ status: "out_of_time" });
    expect(computer.open.size).toBe(0);
    expect((await app.cards()).map(({ card }) => card.state)).toEqual(["out_of_time", "out_of_time"]);
    expect(await app.asked()).toEqual([]);
    await expect(app.people.take(await app.by(day, app.ana))).rejects.toMatchObject({
      code: "workspace_app.hand_off_over",
    });
  });

  test("whoever has it and goes away leaves it to the others, and keeps it while they look", async () => {
    const id = await app.fills();
    const ana = await app.by(id, app.ana);
    await app.people.take(ana);
    for (let i = 0; i < 4; i++) {
      await app.later(MINUTE);
      await app.people.look(ana);
    }
    expect((await app.row(id)).state).toBe("held");
    await app.later(3 * MINUTE);
    expect(await app.row(id)).toMatchObject({ state: "waiting", controllerUserId: null });
    expect(computer.holds.at(-1)).toBe("nobody");
    await expect(app.people.look(ana)).rejects.toMatchObject({ code: "workspace_app.hand_off_taken" });
    expect(await app.asked()).toContain(app.rui);
    await app.people.take(await app.by(id, app.rui));
    await app.people.leave(await app.by(id, app.rui));
    expect((await app.row(id)).state).toBe("waiting");
    expect((await app.taken()).map(({ actorId }) => actorId)).toEqual([app.ana, app.rui]);
  });

  test("a Step tried again hands the same page over, once", async () => {
    const id = await app.fills({ fails: crypto.randomUUID() });
    await app.later(MINUTE);
    expect(await app.rows()).toHaveLength(1);
    expect(await app.cards()).toHaveLength(1);
    await app.people.take(await app.by(id, app.ana));
    await app.people.end(await app.by(id, app.ana), "done");
    await app.settle();
    expect(await result(id)).toMatchObject({ how: { status: "done" }, total: "R$ 912,00" });
  });
});

describe("one person asked by name", () => {
  test("hears of it in their inbox, with no card, and nobody else may come", async () => {
    const id = await app.fills({ to: "helper" });
    expect(await app.cards()).toEqual([]);
    expect(await app.asked()).toEqual([app.ana]);
    await expect(app.people.take(await app.by(id, app.rui))).rejects.toMatchObject({
      code: "workspace_app.no_hand_off",
    });
    await app.people.take(await app.by(id, app.ana));
    await app.people.end(await app.by(id, app.ana), "done");
    await app.settle();
    expect(await result(id)).toMatchObject({ how: { status: "done" } });
    expect(await app.asked()).toEqual([]);
  });

  test("who isn't in the channel finds nothing there", async () => {
    const id = await app.fills();
    const leo = await app.by(id, app.leo);
    for (const tries of [() => app.people.read(leo), () => app.people.take(leo), () => app.people.look(leo)])
      await expect(tries()).rejects.toMatchObject({ code: "workspace_app.no_hand_off" });
  });
});

describe("one ending is heard, once", () => {
  test("over a restart of the server: what it had left to do is done by the next, and never twice", async () => {
    const id = await app.fills();
    await app.people.take(await app.by(id, app.ana));
    // The server ends as they are done, with nothing of what follows done yet.
    const other = app.server();
    await other.end(await app.by(id, app.ana), "done");
    const jobs = await app.f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, "workspace_app.hand_off"));
    for (let i = 0; i < 2; i++) for (const job of jobs) await other.run(job as never);
    await app.a.executions.sweep();
    await app.a.executions.sweep();
    await app.settle();
    await app.later(LONG);
    expect(await result(id)).toMatchObject({ how: { status: "done" } });
    const waited = (await app.a.stepRows(id)).filter(({ waitsForHandOff }) => waitsForHandOff);
    expect(waited).toHaveLength(1);
    expect((await app.row(id)).state).toBe("done");
  });

  test("the first counts: done at the moment its time runs out", async () => {
    const id = await app.fills({ timeout: "1 hour" });
    await app.people.take(await app.by(id, app.ana));
    app.a.later(HOUR + MINUTE);
    const ends = [app.people.end(await app.by(id, app.ana), "done"), app.a.visits.tick()];
    await Promise.allSettled(ends);
    await app.settle();
    const { state } = await app.row(id);
    expect((await result(id)).how).toEqual({ status: state });
  });

  test("the computer started again and knows the browser no more", async () => {
    const id = await app.fills();
    computer.restart();
    await app.later(MINUTE);
    expect(await result(id)).toMatchObject({ how: { status: "stopped" }, total: "visit_expired" });
    expect((await app.cards())[0]?.card.state).toBe("stopped");
  });

  test("another execution can't wait for it", async () => {
    const id = await app.fills();
    const other = await app.a.start("steals", { handOff: (await app.row(id)).id });
    await app.settle();
    expect((await app.a.row(other)).halt).toMatchObject({ error: { reason: "no_such_hand_off" } });
  });
});

describe("while a card stands", () => {
  const stands = async () => {
    const id = await app.fills();
    await app.people.take(await app.by(id, app.ana));
    await app.settle();
    return id;
  };
  const asks = () => ({ ...app.a.asking, app: "long-work" });
  const isOver = async (id: string) => {
    await app.settle();
    await app.later(MINUTE);
    const [card] = await app.cards();
    expect(card?.card).toMatchObject({ state: "stopped", endedAt: expect.any(String) });
    expect(await app.asked()).toEqual([]);
    expect(computer.open.size).toBe(0);
    await expect(app.people.look({ orgId: app.f.org.id, userId: app.ana, handOff: id })).rejects.toThrow();
  };

  test.each(["pause", "archive"] as const)("the app is stopped: %s", async (act) => {
    const { id } = await app.row(await stands());
    await changeAppState(app.a.deps as never, asks(), act);
    await isOver(id);
  });

  test("the app is deleted: its card in the channel says so", async () => {
    const { id } = await app.row(await stands());
    await deleteWorkspaceApp(app.a.deps as never, asks());
    await isOver(id);
  });

  test("its channel is taken back", async () => {
    const { id } = await app.row(await stands());
    await changeAppAccess(app.a.deps, asks(), { changes: [], placesOut: ["desk"] });
    await isOver(id);
  });

  test("the person it asks is taken back, or leaves the workspace", async () => {
    const id = await app.fills({ to: "helper" });
    await changeAppAccess(app.a.deps, asks(), { changes: [], peopleOut: ["helper"] });
    await app.settle();
    expect(await result(id)).toMatchObject({ how: { status: "stopped" } });
  });

  test("whoever has it leaves the channel: it waits for the others", async () => {
    const id = await stands();
    const { channelMembers } = schema;
    await app.f.db.delete(channelMembers).where(eq(channelMembers.userId, app.ana));
    await expect(app.people.look(await app.by(id, app.ana))).rejects.toMatchObject({
      code: "workspace_app.no_hand_off",
    });
    await app.later(1000);
    expect((await app.row(id)).state).toBe("waiting");
  });
});

describe("watching", () => {
  const watches = (userId: string, visit: string, not?: string) =>
    app.people.watch({ ...app.a.asking, userId, visit }, not);

  test("its owner sees what the browser shows, but not while a person has it, and the execution says who does", async () => {
    const id = await app.fills();
    const { visitId } = await app.row(id);
    const owner = app.f.owner.id;
    expect(await watches(owner, visitId)).toMatchObject({ look: { host: SHOP } });
    expect(await watches(owner, visitId, "1")).toEqual({ same: true });
    const reads = () => appExecution(app.a.deps as never, app.a.asking, id);
    expect(await reads()).toMatchObject({
      watch: true,
      browsers: [{ id: visitId, computer: "Studio", held: "waiting" }],
    });
    const { steps } = await appExecutionSteps(app.a.deps as never, app.a.asking, id, {});
    expect(steps.at(-1)).toMatchObject({ forPerson: true, name: null, dueAt: (await app.row(id)).dueAt });
    await app.people.take(await app.by(id, app.ana));
    expect(await watches(owner, visitId)).toEqual({ hidden: true });
    expect((await reads()).browsers).toMatchObject([{ held: "person" }]);
    await app.people.end(await app.by(id, app.ana), "done");
    await app.settle();
    await app.later(20 * MINUTE);
    await expect(watches(owner, visitId)).rejects.toMatchObject({ code: "workspace_app.hand_off_over" });
  });

  test("of the others only who manages the apps and may drive browsers too", async () => {
    const { visitId } = await app.row(await app.fills());
    const { f } = app;
    const admin = (await addMember(f.db, f.org.id, "admin", "Bia")).id;
    expect(await watches(admin, visitId)).toMatchObject({ look: {} });
    await expect(watches(app.ana, visitId)).rejects.toThrow();
    const keepers = await createRole(f.db, f.owner.id, f.org.id, { name: "Keepers", permissions: ["manage_apps"] });
    await setMemberRoles(f.db, f.owner.id, f.org.id, app.rui, [keepers.id]);
    await everyoneWithout(f.db, f.org.id, "control_browsers");
    await expect(watches(app.rui, visitId)).rejects.toMatchObject({ code: "workspace_app.no_visit" });
  });
});

test("the Building guide's own example leaves the captcha to the channel, and reads the statement once it is solved", async () => {
  const [statement] = await guideOf("const statement");
  const index = `import { defineApp, durable, mutation, need, z } from "@agenteschat/app";
${statement}
export default defineApp({
  name: "Statements", description: "Reads each client's statement.", language: "en",
  needs: {
    shop: need.browser({ label: "Reads each client's statement", sites: ["${SHOP}"] }),
    desk: need.channel({ label: "Solves captchas", post: true }),
  },
  durable: { statement },
  tools: {
    read: mutation({ description: "Reads one", input: z.object({ client: z.string() }) }, async (ctx, { client }) =>
      (await ctx.durable.statement.start({ client })).id),
  },
});
`;
  await app.a.close();
  computer = standInComputer();
  app = await handOffsApp(sandbox, computer, { files: { "index.ts": index } });
  let captchas = 1;
  computer.does = ({ verb }) => ({
    value: verb === "all" ? { rows: Array(captchas).fill({ text: "", attributes: {} }), cut: false } : "Nothing to pay",
  });
  const read = async () => {
    const id = (await app.a.call("read", { client: "ana" })) as string;
    await app.settle();
    return id;
  };
  const id = await read();
  expect((await app.cards())[0]?.card.doing).toBe("Solve the captcha that asks before the statement of ana");
  await app.people.take(await app.by(id, app.ana));
  await app.people.end(await app.by(id, app.ana), "done");
  await app.settle();
  expect(await result(id)).toEqual({ read: "Nothing to pay", status: "done" });
  const left = await read();
  await app.later(5 * HOUR);
  expect(await result(left)).toEqual({ read: null, status: "out_of_time" });
  captchas = 0;
  expect(await result(await read())).toEqual({ read: "Nothing to pay", status: "done" });
  expect(await app.cards()).toHaveLength(2);
});
