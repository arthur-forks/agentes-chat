/**
 * Durable functions inside an app's process (ADR 0405): `ctx.durable`, and how a body is run again. Each pass runs the
 * body from the top and hands it what was recorded, in the order it ended, until it comes to something with no record: a
 * pass then says what that is, and a Step's own call runs that one Step.
 */
import { PLATFORM_URL } from "./sql";
import type { Durable, Duration, StepCtx, StepOptions } from "./types";

/** What the runtime part lends (`runtime.js`), for no app's code to hold. */
export interface DurableRuntime {
  PlatformError: new (about: { code: string; what?: string; reason?: string; retryable?: boolean }) => Error;
  closed<T>(run: () => T, how: { quiet: boolean }): T;
  turn(ms?: number): Promise<void>;
}

/** Something a body came to: its kind, its name, and how many of that name came before it. */
export type OpRef = [kind: "do" | "sleep" | "wait", name: string, nth: number];
/** The Step that a function's clean-up runs as, after a cancel (ADR 0405 §7): no body comes to it. */
export type CleanupRef = [kind: "cleanup", name: string, nth: number];
export interface ReachedOp {
  op: OpRef;
  /** A Step's own retries and time, in milliseconds. */
  retries?: { limit?: number; delayMs?: number; backoff?: string };
  timeoutMs?: number;
  /** The Need of the agent that the page a Step fails on goes to, and what the Step does there. */
  failure?: { to: string; doing: string };
  /** A sleep's length, or the moment it ends. */
  ms?: number;
  until?: string;
  /** The execution whose end a wait is for. */
  execution?: string;
  /** The work of an agent whose answer it is for. */
  assignment?: string;
  /** The page a person was asked to come to, whose end it is for. */
  handOff?: string;
}
/** What is known of a Step, sleep or wait that ended. */
export interface RecordedOp {
  op: OpRef;
  value?: unknown;
  failed?: {
    code: string;
    what?: string;
    appCode?: string;
    message?: string;
    handedTo?: { assignment: string; visit: string };
  };
}
/** A page of what a pass is handed. `records` in the order they ended. */
export interface HistoryPage {
  records: RecordedOp[];
  /** Null: this was the last one. */
  after: number | null;
  /** With the first page. */
  input?: unknown;
  /** What the body came to before and has not ended. */
  open?: OpRef[];
  /** The Step this call runs. Left out: a pass. */
  step?: { op: OpRef | CleanupRef; key: string; attempt: number };
  execution?: string;
}
/** What a pass came to. `off`: it never came to this, though it is recorded. `failed`: the body didn't catch it. */
export type PassAnswer = { ended: unknown } | { reached: ReachedOp[] } | { off: OpRef } | { failed: OpRef };
/** What a Step's call came to: its result, or how the body ended before it. */
export type StepAnswer = { result: unknown } | PassAnswer;

const UNITS = { second: 1000, minute: 60_000, hour: 3_600_000, day: 86_400_000 };
export function milliseconds(duration: Duration): number {
  if (typeof duration === "number" && duration >= 0) return duration;
  const [, many, unit] = /^(\d+(?:\.\d+)?) (second|minute|hour|day)s?$/.exec(String(duration)) ?? [];
  if (!many) throw new TypeError(`${JSON.stringify(duration)} is no duration: write "30 seconds", or milliseconds`);
  return Number(many) * UNITS[unit as keyof typeof UNITS];
}
const moment = (date: Date | string): string => {
  const at = new Date(date);
  if (Number.isNaN(at.getTime())) throw new TypeError(`${JSON.stringify(date)} is no date`);
  return at.toISOString();
};

async function ask<T>(what: string, body: unknown): Promise<T> {
  const response = await fetch(`${PLATFORM_URL}/durable/${what}`, { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new TypeError(`the platform doesn't take this for ${what}`);
  return (await response.json()) as T;
}

/** An input as it is started with: checked by the function's own schema, and the key of its turn read off it. */
async function starting(name: string, { input: schema, atOnce }: Durable, one: { input: unknown; at?: Date | string }) {
  const { input, at, ...options } = one;
  const given = await schema.safeParseAsync(input);
  if (!given.success) {
    const where = given.error.issues[0]?.path.join(".");
    throw new TypeError(`${where ? `the input's ${where}` : "the input"} is not what ${name} takes`);
  }
  const per = (atOnce?.per as ((input: unknown) => unknown) | undefined)?.(given.data);
  return {
    ...options,
    input: given.data ?? null,
    at: at === undefined ? undefined : moment(at),
    per: per === undefined ? undefined : String(per),
  };
}

/** `ctx.durable.<name>`. `nthOf`: counts what a Step asks for, so that asking again on a retry is no second start. */
export function durableHandle(name: string, durable: Durable, nthOf?: (what: string) => number) {
  const startAll = async (list: { input: unknown; key?: string; at?: Date | string }[]) => {
    const starts = await Promise.all(list.map((one) => starting(name, durable, one)));
    const nth = nthOf?.(JSON.stringify(["start", name, ...list.map(({ key }) => key ?? null)]));
    return ask<{ id: string; started: boolean }[]>("start", { name, starts, nth });
  };
  const decide = (what: "retry" | "cancel") => async (id: string) => {
    await ask(what, { name, id, nth: nthOf?.(JSON.stringify([what, name, id])) });
  };
  return {
    start: async (input: unknown, options: object = {}) => (await startAll([{ ...options, input }]))[0],
    startMany: startAll,
    send: async (to: { key?: string; id?: string }, event: string, payload?: unknown) => {
      const nth = nthOf?.(JSON.stringify(["send", name, to.id ?? null, to.key ?? null, event]));
      await ask("send", { name, to: { id: to.id, key: to.key }, event, payload: payload ?? null, nth });
    },
    list: (options: object = {}) => ask("list", { ...options, name }),
    get: (id: string) => ask("get", { name, id }),
    retry: decide("retry"),
    cancel: decide("cancel"),
  };
}

export const describe = (what: { title?: string; link?: string }) =>
  ask<void>("describe", { title: what.title, link: what.link });

/** How long a pass waits for a body that came to nothing yet, though it did before: it may be computing a digest. */
const GRACE_MS = 2000;
const WAIT_MS = 10;
const idOf = (op: OpRef) => JSON.stringify(op);

interface Pending extends ReachedOp {
  run?: (ctx: StepCtx) => unknown;
  ended: boolean;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** The `step` a body gets: each thing it asks for is noted in `reached` and waits there for its record. */
function stepOf(reached: Map<string, Pending>) {
  const met = new Map<string, number>();
  const reach = (kind: OpRef[0], name: string, more: Partial<Pending> = {}) => {
    if (typeof name !== "string" || name === "") throw new TypeError("a Step, a sleep and a wait each need a name");
    const before = met.get(`${kind} ${name}`) ?? 0;
    met.set(`${kind} ${name}`, before + 1);
    const op: OpRef = [kind, name, before];
    const promise = new Promise<unknown>((resolve, reject) => {
      reached.set(idOf(op), { ...more, op, ended: false, resolve, reject });
    });
    // One that lost a race may fail with nobody waiting for it any more.
    promise.catch(() => {});
    return promise;
  };
  const inMs = (duration: Duration | undefined) => (duration === undefined ? undefined : milliseconds(duration));
  return {
    do(name: string, ...rest: [StepOptions, Pending["run"]] | [Pending["run"]]) {
      const [options, run] =
        rest.length > 1 ? (rest as [StepOptions, Pending["run"]]) : [{}, rest[0] as Pending["run"]];
      if (typeof run !== "function") throw new TypeError(`the Step ${name} has nothing to run`);
      const { retries, timeout, failure } = options ?? {};
      if (failure && ![failure.to, failure.doing].every((text) => typeof text === "string" && text.trim() !== ""))
        throw new TypeError(`the Step ${name}: failure takes { to, doing }, an agent's Need and what the Step does`);
      return reach("do", name, {
        run,
        retries: retries && { limit: retries.limit, delayMs: inMs(retries.delay), backoff: retries.backoff },
        timeoutMs: inMs(timeout),
        failure: failure && { to: failure.to, doing: failure.doing },
      });
    },
    sleep: (name: string, duration: Duration) => reach("sleep", name, { ms: milliseconds(duration) }),
    sleepUntil: (name: string, date: Date | string) => reach("sleep", name, { until: moment(date) }),
    waitFor(
      what: string | { id?: unknown; assignment?: unknown; handOff?: unknown },
      { timeout }: { timeout?: Duration } = {},
    ) {
      if (typeof what === "string") return reach("wait", what, { timeoutMs: inMs(timeout) });
      if (typeof what?.assignment === "string")
        return reach("wait", `assignment ${what.assignment}`, {
          timeoutMs: inMs(timeout),
          assignment: what.assignment,
        });
      if (typeof what?.handOff === "string")
        return reach("wait", `hand_off ${what.handOff}`, { timeoutMs: inMs(timeout), handOff: what.handOff });
      if (typeof what?.id !== "string")
        throw new TypeError("a body waits for an event by its name, or for what a Step started");
      return reach("wait", `execution ${what.id}`, { timeoutMs: inMs(timeout), execution: what.id });
    },
  };
}

async function history(): Promise<HistoryPage> {
  const first = await ask<HistoryPage>("history", { after: 0 });
  for (let { after } = first; after !== null; ) {
    const page: HistoryPage = await ask("history", { after });
    first.records.push(...page.records);
    after = page.after;
  }
  return first;
}

/**
 * One pass of a body, or with a `step` in what the server hands it that one Step, whose `ctx` is `ctxOf`'s. The body
 * reaches nothing by itself, and neither does what of it goes on beside the Step.
 */
export async function runDurable(
  durable: Durable,
  runtime: DurableRuntime,
  ctxOf: (step: NonNullable<HistoryPage["step"]>, execution: string) => StepCtx,
): Promise<StepAnswer> {
  const { records, open = [], input, step, execution = "" } = await history();
  if (step?.op[0] === "cleanup") {
    const given = await durable.input.parseAsync(input);
    await ask("begin", {});
    const cleanup = durable.cleanup as ((ctx: StepCtx, input: unknown) => unknown) | undefined;
    return { result: (await cleanup?.(ctxOf(step, execution), given)) ?? null };
  }
  const reached = new Map<string, Pending>();
  /** What the body was handed for its failed Steps, to tell one it didn't catch from an error of its own. */
  const failures = new Map<unknown, OpRef>();
  const body = durable.body as (step: ReturnType<typeof stepOf>, input: unknown) => unknown;
  let over: { value: unknown } | { error: unknown } | undefined;
  runtime
    .closed(async () => body(stepOf(reached), await durable.input.parseAsync(input)), { quiet: step !== undefined })
    .then(
      (value) => {
        over = { value };
      },
      (error) => {
        over = { error };
      },
    );

  const comesTo = async (op: OpRef): Promise<Pending | undefined> => {
    const id = idOf(op);
    await runtime.turn();
    for (let waited = 0; !reached.has(id) && !over && waited < GRACE_MS; waited += WAIT_MS) await runtime.turn(WAIT_MS);
    return reached.get(id);
  };
  const ending = (): PassAnswer => {
    if (!over || "value" in over) return { ended: over?.value ?? null };
    const failed = failures.get(over.error);
    if (failed) return { failed };
    throw over.error;
  };
  /** Where the body threw on the way there, that says more. */
  const wentOff = (op: OpRef): PassAnswer => (over && "error" in over ? ending() : { off: op });

  // One at a time, each once the one before had its whole effect: of two that race, the one that ended first wins again.
  for (const { op, value, failed } of records) {
    const pending = await comesTo(op);
    if (!pending) return wentOff(op);
    pending.ended = true;
    if (!failed) {
      pending.resolve(value);
      continue;
    }
    const error = new runtime.PlatformError({
      code: "step_failed",
      what: op[1],
      reason: failed.appCode ?? failed.code,
    });
    if (failed.handedTo) Object.assign(error, { handedTo: failed.handedTo });
    failures.set(error, op);
    pending.reject(error);
  }
  if (step) {
    const op = step.op as OpRef;
    const mine = await comesTo(op);
    if (!mine) return wentOff(op);
    // Until now the server answered this call as a body's, with nothing but what was recorded.
    await ask("begin", {});
    return { result: (await mine.run?.(ctxOf(step, execution))) ?? null };
  }
  for (const op of open) if (!(await comesTo(op))) return wentOff(op);
  for (;;) {
    await runtime.turn();
    if (over) return ending();
    const next = [...reached.values()].filter(({ ended }) => !ended);
    if (next.length > 0)
      return { reached: next.map(({ run: _, ended: __, resolve: ___, reject: ____, ...one }) => one) };
    await runtime.turn(WAIT_MS);
  }
}
