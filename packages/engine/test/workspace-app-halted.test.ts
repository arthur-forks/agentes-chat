/** Who hears of Halted executions, and what becomes of one nobody decides on (ADR 0405 §6). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, inArray, isNull, schema } from "@agenteschat/db";
import {
  APP_HALTED_JOB,
  appChanged,
  appNoticeCounts,
  changeAppState,
  decideExecutions,
  drainOutbox,
  EXECUTION_JOB,
  markNotificationDone,
  muteApp,
  registerPushDevice,
  tellOfHaltedNow,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { DAY, type ExecutionsApp, executionsApp, executionsSandbox, MINUTE, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";

const INDEX = `${PRELUDE}
const once = { retries: { limit: 0 } };
const functions = {
  asks: durable({ input: any, cleanup: (ctx: Any, input: Any) => note(ctx, "tidied " + input.n) }, async (step, input) => {
    await step.do(input.step ?? "asks", once, async (ctx) => {
      if (!(await isNoted(ctx, "open"))) throw new AppError("closed", "It is closed");
    });
  }),
};
export default app(functions);
`;

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
beforeEach(async () => {
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES });
});
afterEach(() => a.close());

const inbox = () => ({ db: a.f.db, pubsub: a.f.pubsub, now: a.now });
/** All there is to do, the inboxes too. */
async function settle() {
  for (let i = 0; i < 20; i++) {
    await a.settle();
    a.later(3000);
    const done = await drainOutbox(
      a.f.db,
      {
        [EXECUTION_JOB]: a.executions.run,
        [APP_HALTED_JOB]: ({ payload, orgId }) =>
          tellOfHaltedNow(inbox(), { id: String(payload.appId), orgId: String(orgId) }, payload),
        [APP_CHANGED_JOB]: ({ payload, orgId }) =>
          appChanged(inbox(), { id: String(payload.appId), orgId: String(orgId) }, { state: payload.state === true }),
      },
      { now: a.now() },
    );
    if (done === 0) return;
  }
  throw new Error("it never came to rest");
}
const { notifications } = schema;
const KINDS = ["workspace_app_halted", "workspace_app_halted_over"];
const open = (userId = a.f.owner.id) =>
  a.f.db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), inArray(notifications.kind, KINDS), isNull(notifications.doneAt)))
    .orderBy(notifications.groupKey);
const starts = async (n: number, input: object = {}) => {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(await a.start("asks", { n: i, ...input }));
  return ids;
};
const decide = (act: "retry" | "cancel", which: object) =>
  decideExecutions(a.executions.deps, a.asking, { act, which: which as { id: string } });
const ASKS = { name: "asks", why: "step_failed", op: "asks" };

describe("the notice", () => {
  test("forty on one Step are one, which says how many are left and goes with the last of them", async () => {
    const ids = await starts(40);
    const [other] = await starts(1, { step: "another" });
    await settle();
    const [one, forty, ...rest] = await open();
    expect(rest).toEqual([]);
    expect(forty).toMatchObject({
      kind: "workspace_app_halted",
      waiting: true,
      source: { workspaceAppId: a.app.id, label: "Long work" },
      latest: { function: "asks", reason: "step_failed", step: "asks", halted: 40 },
    });
    // Of one alone it names the execution, whose page it opens.
    expect(one).toMatchObject({ latest: { step: "another", halted: 1, execution: other } });
    expect(forty?.latest.execution).toBeUndefined();

    await decide("cancel", { id: ids[0] });
    await settle();
    expect((await open())[1]).toMatchObject({ id: forty?.id, latest: { halted: 39 } });

    await a.call("note", { what: "open" });
    expect(await decide("retry", ASKS)).toEqual({ count: 39 });
    await settle();
    expect(await open()).toMatchObject([{ id: one?.id }]);
  });

  test("read, it comes back as another one halts. Put away, it stays away until then", async () => {
    await starts(1);
    await settle();
    const [first] = await open();
    await a.f.db
      .update(notifications)
      .set({ readAt: a.now() })
      .where(eq(notifications.id, first?.id as string));
    await starts(1);
    await settle();
    expect(await open()).toMatchObject([{ id: first?.id, readAt: null, latest: { halted: 2 } }]);

    await markNotificationDone(inbox(), a.f.owner.id, a.app.orgId, first?.id as string, true);
    await a.executions.sweep();
    await settle();
    expect(await open()).toEqual([]);
    await starts(1);
    await settle();
    expect(await open()).toMatchObject([{ latest: { halted: 3 } }]);
  });

  test("it counts in red beside the app until it is decided, and muting the app silences none of it", async () => {
    // Somebody whose phone hears of what waits.
    await registerPushDevice(a.f.db, a.f.owner.id, {
      token: "ExponentPushToken[made-up]",
      platform: "ios",
      locale: "en",
    });
    const red = async () => (await appNoticeCounts(inbox(), a.app.orgId, a.f.owner.id))?.[a.app.id]?.waiting ?? 0;
    const pushes = () => a.f.db.$count(schema.outbox, eq(schema.outbox.kind, "push.send"));
    await muteApp(inbox(), a.asking, true);
    expect(await red()).toBe(0);
    await starts(3);
    await settle();
    expect(await red()).toBe(1);
    expect(await pushes()).toBe(1);
    await decide("cancel", ASKS);
    await settle();
    expect(await red()).toBe(0);
  });

  test("it follows the app: to its next owner, away as it is archived, and back as it is restored", async () => {
    const bea = await addMember(a.f.db, a.app.orgId, "member", "Bea");
    await starts(2);
    await settle();
    await a.f.db.update(schema.workspaceApps).set({ ownerUserId: bea.id }).where(eq(schema.workspaceApps.id, a.app.id));
    await appChanged(inbox(), a.app, { state: true });
    expect(await open()).toEqual([]);
    expect(await open(bea.id)).toMatchObject([{ latest: { halted: 2 } }]);

    await changeAppState({ db: a.f.db }, a.asking, "archive");
    await settle();
    expect(await open(bea.id)).toEqual([]);
    await changeAppState({ db: a.f.db }, a.asking, "restore");
    await settle();
    expect(await open(bea.id)).toMatchObject([{ latest: { halted: 2, step: "asks" } }]);
  });

  test("what a server that ended left untold is told within a minute", async () => {
    await starts(1);
    await a.settle();
    await a.f.db.delete(schema.outbox).where(eq(schema.outbox.kind, APP_HALTED_JOB));
    await a.executions.sweep();
    await settle();
    expect(await open()).toHaveLength(1);
  });
});

describe("nobody decides", () => {
  const after = async (ms: number) => {
    a.later(ms);
    await a.executions.sweep();
    await settle();
  };

  test("one reminder after a day for all of them, and after 30 days they are cancelled, cleaned up and told", async () => {
    const ids = await starts(1);
    await settle();
    a.later(DAY / 2);
    ids.push(...(await starts(1)));
    await settle();
    const read = () => a.f.db.update(notifications).set({ readAt: a.now() });
    await read();
    await after(DAY / 2 + MINUTE);
    expect(await open()).toMatchObject([{ readAt: null, latest: { halted: 2, reminder: true } }]);
    await read();
    await after(DAY);
    await after(27 * DAY);
    const [reminded] = await open();
    expect(reminded?.readAt).not.toBeNull();
    expect(await a.states(ids)).toEqual(["halted", "halted"]);

    await after(2 * DAY);
    expect(await a.states(ids)).toEqual(["cancelled", "cancelled"]);
    expect((await a.notes()).sort()).toEqual(["tidied 0", "tidied 0"]);
    expect(await open()).toMatchObject([
      {
        kind: "workspace_app_halted_over",
        waiting: false,
        source: { label: "Long work" },
        latest: { function: "asks", halted: 2 },
      },
    ]);
  });

  test("the time an app was Paused ends nothing before a day after the reminder", async () => {
    const [id] = await starts(1);
    await settle();
    await changeAppState({ db: a.f.db }, a.asking, "pause");
    await after(40 * DAY);
    expect((await open())[0]?.latest.reminder).toBeUndefined();
    await changeAppState({ db: a.f.db }, a.asking, "resume");
    await after(MINUTE);
    expect(await open()).toMatchObject([{ latest: { reminder: true } }]);
    expect(await a.states([id as string])).toEqual(["halted"]);
    await after(DAY + MINUTE);
    expect(await a.states([id as string])).toEqual(["cancelled"]);
  });
});
