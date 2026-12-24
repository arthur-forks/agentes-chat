/** `ctx.durable` and `ctx.execution` as the server answers them (`packages/app/src/durable.ts` asks). */
import { createHash } from "node:crypto";
import {
  APP_EVENT_BYTES,
  APP_EXECUTION_TITLE_CHARS,
  APP_PAGE_ROUTE_CHARS,
  APP_START_KEY_CHARS,
  APP_STARTS_BYTES,
  APP_STEP_NAME_CHARS,
  type AppCaller,
} from "@agenteschat/adapters";
import { eq } from "@agenteschat/db";
import { z } from "zod";
import type { AccountsAsking } from "../accounts/service";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import type { HandlerRef } from "../handlers";
import { fitWords } from "../said";
import { decideOwn } from "./decide";
import { sendEvent, withExecution } from "./events";
import { listExecutions, readExecution } from "./read";
import { startExecutions } from "./start";
import { type AppExecutionDeps, executions, receiptOf, watchName } from "./state";

/** Which try of which Step asks, for what it does to be done once. */
export interface AskingStep extends Pick<StepWrite, "step" | "claim"> {
  execution: string;
}

/** The same for the same thing asked for the same time in a Step, on every try of it. */
export function writeOf({ step, claim }: Pick<StepWrite, "step" | "claim">, texts: unknown, nth: number): StepWrite {
  const digest = createHash("sha256")
    .update(JSON.stringify([texts, nth]))
    .digest("hex");
  const what = digest.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
  return { step, claim, what };
}

/** PostgreSQL keeps no NUL, and half of a pair is no letter. */
export const isKept = (text: string) => !text.includes("\0") && Buffer.from(text).toString() === text;
export const word = (most: number) => z.string().min(1).max(most).refine(isKept);
const title = z
  .string()
  .refine(isKept)
  .transform((text) =>
    text.length > APP_EXECUTION_TITLE_CHARS ? `${text.slice(0, APP_EXECUTION_TITLE_CHARS - 1)}…` : text,
  );
/** A path inside the app: no address a browser would read as another host's, and none that climbs out of it. */
export const link = word(APP_PAGE_ROUTE_CHARS)
  .regex(/^\/(?!\/)[^\\\p{Cc}]*$/u)
  .refine((path) => !/\/(\.|%2e){1,2}(\/|$)/i.test(path.replace(/[?#].*$/, "")));
export const nth = z.number().int().min(0).optional();
const name = word(APP_STEP_NAME_CHARS);

export const DURABLE_ASKS = {
  start: z.object({
    name,
    starts: z.array(
      z.object({
        input: z.unknown(),
        key: word(APP_START_KEY_CHARS).optional(),
        title: title.optional(),
        link: link.optional(),
        at: z.iso.datetime().optional(),
        alone: z.boolean().optional(),
        per: z.string().max(APP_START_KEY_CHARS).refine(isKept).optional(),
      }),
    ),
    nth,
  }),
  send: z.object({
    name,
    to: z.union([z.object({ id: z.uuid() }), z.object({ key: z.string().refine(isKept) })]),
    event: word(APP_STEP_NAME_CHARS),
    payload: z.unknown(),
    nth,
  }),
  list: z.object({
    name,
    state: z.enum(["running", "sleeping", "waiting", "halted", "done", "cancelled"]).optional(),
    limit: z.number().int().min(1).optional(),
    cursor: z.uuid().optional(),
  }),
  get: z.object({ name, id: z.string() }),
  retry: z.object({ name, id: z.string(), nth }),
  cancel: z.object({ name, id: z.string(), nth }),
  describe: z.object({ title: title.optional(), link: link.optional() }),
};
export type DurableAsk = keyof typeof DURABLE_ASKS;
export const isDurableAsk = (what: string): what is DurableAsk => Object.hasOwn(DURABLE_ASKS, what);
/** Written as JSON, with room around what a list of starts or an event carries. */
export const askBytes = (what: DurableAsk) =>
  what === "start" ? 2 * APP_STARTS_BYTES : what === "send" ? 2 * APP_EVENT_BYTES : 64 * 1024;

export interface DurableAsking extends AccountsAsking {
  readOnly: boolean;
  caller: AppCaller;
  step?: AskingStep;
  handling?: HandlerRef;
  reads?: (names: string[]) => void;
}

const json = (value: unknown) => JSON.stringify(value ?? null);

/** The answer as JSON. Null: the app's own code wrote what no `ctx` of ours asks. */
export async function answerDurable(
  deps: AppExecutionDeps,
  app: AppRef,
  asking: DurableAsking,
  what: DurableAsk,
  body: unknown,
): Promise<string | null> {
  const { readOnly, caller, step, handling, reads } = asking;
  /** Null: a Step asks without saying which time it is, so it couldn't be told from the same one on a later try. */
  const onceFor = (texts: unknown[], nth: number | undefined) =>
    step ? (nth === undefined ? null : writeOf(step, texts, nth)) : undefined;
  if (what === "list") {
    const asked = DURABLE_ASKS.list.safeParse(body);
    if (!asked.success) return null;
    reads?.([watchName(asked.data.name)]);
    return json(await listExecutions(deps.db, app, asked.data));
  }
  if (what === "get") {
    const asked = DURABLE_ASKS.get.safeParse(body);
    if (!asked.success) return null;
    reads?.([watchName(asked.data.name)]);
    return z.uuid().safeParse(asked.data.id).success ? readExecution(deps.db, app, asked.data) : "null";
  }
  if (readOnly) throw refusal("read_only");
  if (what === "describe") {
    const asked = DURABLE_ASKS.describe.safeParse(body);
    if (!asked.success || !step) return null;
    const { title: said, link: led } = asked.data;
    const [fitTitle, fitLink] = await fitWords(deps, app, asking, [said, led]);
    await withExecution(deps, step.execution, async (tx, ex) => {
      await receiptOf(tx, writeOf(step, "describe", 0));
      const title = said === undefined ? ex.title : (fitTitle ?? null);
      const link = led === undefined ? ex.link : (fitLink ?? null);
      await tx.update(executions).set({ title, link }).where(eq(executions.id, ex.id));
    });
    return "null";
  }
  if (what === "send") {
    const asked = DURABLE_ASKS.send.safeParse(body);
    if (!asked.success) return null;
    const { name, to, event, payload, nth } = asked.data;
    const once = onceFor(["send", name, to, event], nth);
    if (once === null) return null;
    await sendEvent(deps, app, { name, to, event, payload: json(payload), once });
    return "null";
  }
  if (what === "retry" || what === "cancel") {
    const asked = DURABLE_ASKS[what].safeParse(body);
    if (!asked.success) return null;
    const { name, id, nth } = asked.data;
    const once = onceFor([what, name, id], nth);
    if (once === null) return null;
    if (!z.uuid().safeParse(id).success) throw refusal("not_running");
    await decideOwn(deps, app, { act: what, name, id, once });
    return "null";
  }
  const asked = DURABLE_ASKS.start.safeParse(body);
  if (!asked.success) return null;
  const { name, starts, nth } = asked.data;
  const once = onceFor(["start", name, starts.map(({ key }) => key ?? null)], nth);
  if (once === null) return null;
  const words = await fitWords(
    deps,
    app,
    asking,
    starts.flatMap(({ title, link }) => [title, link]),
  );
  return json(
    await startExecutions(deps, app, {
      name,
      starts: starts.map(({ input, at, ...start }, i) => ({
        ...start,
        title: words[2 * i],
        link: words[2 * i + 1],
        input: json(input),
        at: at === undefined ? undefined : new Date(at),
      })),
      by: caller,
      handling,
      from: step && once ? { execution: step.execution, once } : undefined,
    }),
  );
}
