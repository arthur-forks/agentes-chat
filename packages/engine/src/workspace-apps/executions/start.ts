/** Starting executions of a Durable function (ADR 0405 §4): the one way there is, whatever starts them. */
import {
  APP_EXECUTION_MS,
  APP_EXECUTIONS_IN_FLIGHT,
  APP_INPUT_BYTES,
  APP_STARTS_A_MINUTE,
  APP_STARTS_AT_ONCE,
  APP_STARTS_BYTES,
  type AppCaller,
} from "@agenteschat/adapters";
import { and, eq, inArray, sql, type Transaction } from "@agenteschat/db";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { isOfAppSql } from "../database/records";
import type { HandlerRef } from "../handlers";
import { addUse, dayOf } from "../usage/store";
import { versionOf } from "../versions";
import { feedLine } from "./line";
import {
  type AppExecutionDeps,
  beginTurns,
  executions,
  holdApp,
  inBatches,
  keepReceipt,
  liveVersion,
  lockStarts,
  receiptOf,
  steps,
  watchName,
  work,
} from "./state";

export interface AppStart {
  /** As JSON, and what the function's own schema made of what it was given. */
  input: string;
  /** Its start key: a second start with it does nothing, for as long as the first one's row is kept. */
  key?: string;
  title?: string;
  /** A path inside the app. */
  link?: string;
  /** Not before then. */
  at?: Date;
  /** It goes on when the execution that started it is cancelled. */
  alone?: boolean;
  /** The app's own key of which one runs at a time, where its function declares one. */
  per?: string;
}
export interface AppStarts {
  /** The Durable function. */
  name: string;
  starts: AppStart[];
  /** Who or what is behind the call that starts them. */
  by: AppCaller;
  /** What the handler that starts them was given. */
  handling?: HandlerRef;
  /** A Step starts them: which one's, and how the same start is known when the Step runs again. */
  from?: { execution: string; once: StepWrite };
}
/** `started` false: one with this key was there already, ended or not, and the id is that one's. */
export interface AppStarted {
  id: string;
  started: boolean;
}

/** Starts all of them or none, on the app's live Version. Throws the `AppRefusal` the app's code meets. */
export async function startExecutions(
  deps: AppExecutionDeps,
  app: AppRef,
  { name, starts, by, handling, from }: AppStarts,
): Promise<AppStarted[]> {
  if (starts.length === 0) return [];
  if (starts.length > APP_STARTS_AT_ONCE) throw refusal("limit_reached", { what: "starts_at_once" });
  const sizes = starts.map(({ input }) => Buffer.byteLength(input));
  if (sizes.some((size) => size > APP_INPUT_BYTES) || sizes.reduce((a, b) => a + b, 0) > APP_STARTS_BYTES)
    throw refusal("message_too_large");
  const now = deps.now?.() ?? new Date();
  const latest = now.getTime() + APP_EXECUTION_MS;
  if (starts.some(({ at }) => at && at.getTime() > latest)) throw refusal("limit_reached", { what: "a_year_ahead" });

  const { answers, made } = await deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held) throw refusal("paused");
    if (held.pause) throw refusal("paused", { reason: held.pause });
    await lockStarts(tx, app.id);
    const kept = from && (await receiptOf(tx, from.once));
    if (typeof kept === "string") return { answers: JSON.parse(kept) as AppStarted[], made: 0 };
    if (from && starts.some(({ alone }) => !alone)) await requireGoing(tx, from);

    const keys = starts.flatMap(({ key }) => key ?? []);
    const known = new Map<string | null, string>();
    if (keys.length > 0)
      for (const one of await tx
        .select({ id: executions.id, key: executions.key })
        .from(executions)
        .where(and(eq(executions.appId, app.id), eq(executions.name, name), inArray(executions.key, keys))))
        known.set(one.key, one.id);
    const fresh: (AppStart & { id: string })[] = [];
    const answers = starts.map((start): AppStarted => {
      const there = start.key === undefined ? undefined : known.get(start.key);
      if (there) return { id: there, started: false };
      const id = Bun.randomUUIDv7();
      if (start.key !== undefined) known.set(start.key, id);
      fresh.push({ ...start, id });
      return { id, started: true };
    });
    if (fresh.length > 0) {
      await requireRoom(tx, app, fresh.length, now);
      await make(tx, app, { name, by, handling, from }, fresh, now);
      const { id: appId, orgId } = app;
      await addUse(tx, [{ appId, orgId, day: dayOf(now), measure: "executions", amount: fresh.length }]);
    }
    if (from) await keepReceipt(tx, app.orgId, from.once, JSON.stringify(answers));
    return { answers, made: fresh.length };
  });
  if (made > 0) {
    deps.appDatabases?.changed(app, [watchName(name)]);
    await feedLine(deps, app);
  }
  return answers;
}

/** Refuses what would be cancelled at once: started by a Step whose execution is, but for its clean-up's. */
async function requireGoing(tx: Transaction, from: NonNullable<AppStarts["from"]>) {
  const [step] = await tx
    .select({ state: executions.state, kind: steps.kind })
    .from(steps)
    .innerJoin(executions, eq(executions.id, steps.executionId))
    .where(eq(steps.id, from.once.step));
  if (step?.state === "cancelled" && step.kind !== "cleanup") throw refusal("not_running", { reason: "cancelled" });
}

async function make(
  tx: Transaction,
  app: AppRef,
  { name, by, handling, from }: Omit<AppStarts, "starts">,
  fresh: (AppStart & { id: string })[],
  now: Date,
) {
  const row = await liveVersion(tx, app);
  const declared = row && versionOf(row).declaration.durable[name];
  // Asked for by the code of a Version that isn't live any more.
  if (!row || !declared) throw refusal("failed", { what: name, reason: "no_such_function" });
  const atOnce = declared.atOnce?.total ?? null;
  const startedBy = {
    via: by.via,
    ...(by.agent && { agent: { id: by.agent.id, name: by.agent.name } }),
    ...(by.person && { person: { id: by.person.id, name: by.person.name } }),
    ...(app.test?.run && { run: app.test.run }),
  };
  let inLine = false;
  const rows = fresh.map(({ id, input, key, title, link, at, alone, per }) => {
    const later = at !== undefined && at > now;
    const waits = atOnce !== null || (declared.atOnce?.per === true && per !== undefined);
    if (!later && waits) inLine = true;
    return {
      id,
      orgId: app.orgId,
      appId: app.id,
      versionId: row.id,
      name,
      key,
      title,
      link,
      input,
      startedBy,
      parentId: from?.execution,
      ...handling,
      alone: alone ?? false,
      atOnce,
      per: declared.atOnce?.per ? per : undefined,
      state: later ? ("sleeping" as const) : waits ? ("waiting" as const) : ("running" as const),
      createdAt: now,
      startsAt: later ? at : now,
      beganAt: later || waits ? null : now,
    };
  });
  await inBatches(rows, (some) => tx.insert(executions).values(some));
  const begun = rows.filter(({ beganAt }) => beganAt);
  await inBatches(begun, (some) =>
    tx
      .insert(work)
      .values(some.map(({ id }) => ({ id, orgId: app.orgId, appId: app.id, executionId: id, dueAt: now }))),
  );
  if (inLine) await beginTurns(tx, app, name, now);
}

/** Refuses more executions than an app, its tests among it, may have in flight or start in a minute. The caller holds its starts. */
async function requireRoom(tx: Transaction, app: AppRef, more: number, now: Date) {
  const its = isOfAppSql(executions.appId, app);
  const inFlight = await tx.$count(executions, and(its, sql`${executions.endedAt} is null`));
  if (inFlight + more > APP_EXECUTIONS_IN_FLIGHT) throw refusal("limit_reached", { what: "executions_in_flight" });
  const minuteAgo = new Date(now.getTime() - 60_000);
  const lately = and(its, sql`${executions.createdAt} > ${minuteAgo.toISOString()}::timestamptz`);
  const over = (await tx.$count(executions, lately)) + more - APP_STARTS_A_MINUTE;
  if (over <= 0) return;
  // The minute of the last one that has to be out of it first.
  const [last] = await tx
    .select({ at: executions.createdAt })
    .from(executions)
    .where(lately)
    .orderBy(executions.createdAt)
    .limit(1)
    .offset(over - 1);
  const ms = (last?.at ?? now).getTime() + 60_000 - now.getTime();
  throw refusal("rate_limited", { seconds: Math.max(1, Math.ceil(ms / 1000)), retryable: true });
}
