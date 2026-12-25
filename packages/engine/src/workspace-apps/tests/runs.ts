/**
 * Drives a Version's code by hand, for whoever builds it (ADR 0412 §2, §5): one piece of it, once, and tells what came of it.
 * Nothing starts one by itself. What a firing, a call from outside or a message is given here was made up by the builder, and
 * leaves no row where the app's real ones are kept.
 */
import { createHmac } from "node:crypto";
import {
  APP_TEST_RECORD_CHARS,
  type AppAnswer,
  type AppCaller,
  type AppCallKind,
  AppRefusal,
  webhookBodyBytes,
} from "@agenteschat/adapters";
import { and, asc, type Database, eq, schema } from "@agenteschat/db";
import { UUID } from "../../authority";
import { cutMarked, pgSafeText } from "../../format";
import { type JsonSchema, validateJson } from "../../tools/json-schema";
import { accountsAsked } from "../accounts/service";
import { editsApp } from "../apps";
import { type AppCallDeps, appToolName, callAppEvent, callAppSchedule, callAppTool, callAppWebhook } from "../call";
import { refusal } from "../database/answers";
import { decideOwn } from "../executions/decide";
import { sendEvent, withExecution } from "../executions/events";
import { type AppExecutionDeps, endOps, executions, steps } from "../executions/state";
import { isUpdating, onceUpdated } from "../migrations";
import type { AppOutbound } from "../outbound";
import { fitWords } from "../said";
import { pauseReason, stateColumns, stateOf } from "../standing";
import { type AppVersion, refOf } from "../versions";
import { weighAnswer } from "../webhooks/answer";
import { webhookOf } from "../webhooks/approved";
import { handing, type ToldCall } from "../webhooks/receive";
import type { Signed } from "../webhooks/signature";
import { whileAllowed } from "../while-allowed";
import { isTestGoing, requireApproved, testOver } from "./reach";
import { type RunSaid, recordRow } from "./records";

const { organizations, workspaceApps } = schema;

/** One thing of a Version's code that is to run, by the name its source gives it. */
export type Drive =
  | { does: "tool"; tool: string; input: unknown; as?: "person" | "agent" }
  | { does: "schedule"; schedule: string; slot?: string; missed?: number }
  | {
      does: "webhook";
      webhook: string;
      signature: "valid" | "invalid" | "missing";
      call: {
        method: string;
        path?: string;
        query?: Record<string, string>;
        headers?: Record<string, string>;
        body?: string;
      };
    }
  | { does: "message"; message: { text: string; need?: string; thread?: string | null; change?: "edited" | "deleted" } }
  | { does: "listener"; listener: string; key?: string; act: "start" | "stop" | "restart" }
  | {
      does: "execution";
      execution: string;
      act: "wake" | "answer" | "retry" | "cancel";
      event?: string;
      payload?: unknown;
    };

/** What a page's call of a tool needs, and what a test runs beside it. */
export interface TestRunDeps extends Omit<AppCallDeps, "db" | "executions" | "outbound"> {
  db: Database;
  /** Null: this server runs no app's code by itself. */
  executions?: AppExecutionDeps | null;
  /** `settled`: once every call that ended is written down. */
  outbound?: (Pick<AppOutbound, "answer"> & Partial<Pick<AppOutbound, "settled">>) | null;
}

/** Who tries it: an agent, for the person who asked. */
export interface Tries {
  person: { id: string; name: string };
  agent: { id: string; name: string };
  signal?: AbortSignal;
}

export interface Tried {
  /** Null: it was no call of the app's code, or the platform answered in its place, as `note` says. */
  answer: AppAnswer | null;
  /** What the platform did or answered, in words for the builder. */
  note?: string;
  ms: number;
}

/** Runs one piece of a Version, live or in its test (`openTest`), and writes a test's down under `run`. */
export async function drive(
  deps: TestRunDeps,
  version: AppVersion,
  run: string,
  its: Drive,
  tries: Tries,
): Promise<Tried> {
  const began = performance.now();
  const tried = await whyNot(() => driven(deps, version, its, tries));
  const ms = Math.round(performance.now() - began);
  if (version.test) await writeDown(deps, version, run, its, tries, { ...tried, ms });
  return { ...tried, ms };
}

/** What the platform refuses before any of the app's code runs is an answer too. */
const whyNot = (run: () => Promise<Omit<Tried, "ms">>): Promise<Omit<Tried, "ms">> =>
  run().catch((error) => {
    if (error instanceof AppRefusal) return { answer: { ok: false, error: error.failure, logs: [] } };
    throw error;
  });

async function driven(
  deps: TestRunDeps,
  version: AppVersion,
  its: Drive,
  { person, agent, signal }: Tries,
): Promise<Omit<Tried, "ms">> {
  const { db } = deps;
  const { declaration } = version;
  const app = refOf(version);
  const found = await onceUpdated(async () => {
    const [row] = await db
      .select({ ...stateColumns(), updating: isUpdating, runs: workspaceApps.liveVersionId })
      .from(workspaceApps)
      .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
      .where(eq(workspaceApps.id, app.id));
    if (!row) throw testOver();
    return row;
  }, signal);
  // On the app's own data runs only what is live by now.
  if (found.updating || found.runs !== version.id) throw refusal("updating", { retryable: found.updating });
  const standing = stateOf(found);
  /** For as long as the test stands and the person may have the app changed. */
  const stands = async () => {
    if (version.test && !(await isTestGoing(db, app))) return testOver();
    const asked = { orgId: app.orgId, userId: person.id, app: version.test?.of ?? app.id };
    return (await editsApp(db, asked)) ? null : refusal("denied");
  };
  const call = async (run: (signal: AbortSignal) => Promise<AppAnswer>): Promise<AppAnswer> => {
    const answer = await whileAllowed(stands, signal, run);
    // Whatever runs of a test that ended is cut off, which may be seen before what became of the test is (`stands`).
    const wasCut = !answer.ok && answer.error.reason === "suspended" && version.test && !(await isTestGoing(db, app));
    return wasCut ? { ok: false, error: testOver().failure, logs: answer.logs } : answer;
  };

  switch (its.does) {
    case "tool": {
      const tool = declaration.tools.find((one) => appToolName(one) === its.tool);
      if (!tool) throw refusal("unknown_tool", { what: its.tool });
      const input = its.input ?? {};
      const [wrong] = validateJson(tool.input as JsonSchema, input);
      if (wrong) throw refusal("invalid_input", { what: wrong });
      const caller: AppCaller =
        its.as === "agent" ? { via: "agent", agent, person } : { via: "page", person: { ...person, level: "edit" } };
      // The test's own record of the run holds it (`writeDown`).
      const isKept = true as const;
      const run = (kind: AppCallKind) =>
        call((signal) =>
          callAppTool(deps, version, tool, standing, { kind, input, caller, signal, ...(version.test && { isKept }) }),
        );
      if (its.as !== "agent") return { answer: await run(tool.kind === "read" ? "read" : "action") };
      if (tool.approval !== "code") return { answer: await run("tool") };
      // What decides whether an agent's call asks a person is the app's code too, and here nobody is asked.
      const says = await run("approval");
      if (!says.ok) return { answer: says, note: "That was the code that decides whether the call asks a person." };
      if (says.value === "denied") throw refusal("denied");
      const asks = says.value === "approved" ? "asks nobody" : "asks a person first";
      return { answer: await run("tool"), note: `By its own code, an agent's call like this ${asks}.` };
    }
    case "schedule": {
      if (!Object.hasOwn(declaration.schedules, its.schedule)) throw refusal("unknown_tool", { what: its.schedule });
      const input = { slot: its.slot ?? new Date().toISOString(), missed: its.missed ?? 0 };
      return {
        answer: await call((signal) =>
          callAppSchedule(deps, version, standing, { schedule: its.schedule, input, signal, ask: (own) => own }),
        ),
      };
    }
    case "webhook":
      return calledFromOutside(deps, version, standing, its, call);
    case "message": {
      const { text, thread = null, change } = its.message;
      const need = its.message.need ?? declaration.messages[0];
      if (need !== undefined && !declaration.messages.includes(need)) throw refusal("unknown_tool", { what: need });
      const input = {
        id: crypto.randomUUID(),
        ways: need === undefined ? [{ person: person.id }] : [{ need }],
        author: { type: "person", id: person.id, name: person.name },
        ...{ thread, text: change === "deleted" ? "" : text, replyTo: null, files: [], at: new Date().toISOString() },
        ...(change ? { change } : {}),
      };
      const on = "message" as const;
      return {
        answer: await call((signal) => callAppEvent(deps, version, standing, { on, input, signal, ask: (own) => own })),
      };
    }
    case "listener":
      return { answer: null, note: await moveListener(deps, version, its, person.id) };
    case "execution":
      return { answer: null, note: await moveExecution(deps, version, its, pauseReason(standing)) };
  }
}

/* A call from outside, that never went through the public address. */

/** What a service that has the secret sends with a call. The secret is made up too: no code of the app's checks it. */
function signed(scheme: Signed, body: string): Record<string, string> {
  const secret = crypto.randomUUID();
  if (scheme.signature === "hmac")
    return { [scheme.header]: `${scheme.prefix ?? ""}${createHmac("sha256", secret).update(body).digest("hex")}` };
  const [id, at] = [`msg_${crypto.randomUUID()}`, String(Math.floor(Date.now() / 1000))];
  const digest = createHmac("sha256", secret).update(`${id}.${at}.${body}`).digest("base64");
  return { "webhook-id": id, "webhook-timestamp": at, "webhook-signature": `v1,${digest}` };
}

async function calledFromOutside(
  deps: TestRunDeps,
  version: AppVersion,
  standing: ReturnType<typeof stateOf>,
  { webhook, signature, call: made }: Extract<Drive, { does: "webhook" }>,
  call: (run: (signal: AbortSignal) => Promise<AppAnswer>) => Promise<AppAnswer>,
): Promise<Omit<Tried, "ms">> {
  const declared = webhookOf(version.declaration, webhook);
  if (!declared) throw refusal("unknown_tool", { what: webhook });
  const method = made.method.toUpperCase();
  const as = method === "HEAD" ? "GET" : method;
  const answered = (status: number, why: string) => ({
    answer: null,
    note: `The platform answers ${status} by itself, and none of the app's code runs: ${why}.`,
  });
  // In the order of `webhooks/receive.ts`, but for what counts calls.
  if (!(declared.methods as string[]).includes(as))
    return answered(405, `the webhook takes ${declared.methods.join(", ")}`);
  const body = new TextEncoder().encode(made.body ?? "");
  const most = webhookBodyBytes(declared);
  if (body.byteLength > most) return answered(413, `its body is over ${most} bytes`);
  const scheme = declared.signature;
  if (scheme.signature !== "none" && as !== "GET" && signature !== "valid")
    return answered(401, `its signature is ${signature}`);
  const proof = scheme.signature !== "none" && as !== "GET" ? signed(scheme, made.body ?? "") : {};
  const { cookie: _, ...headers } = Object.fromEntries(new Headers({ ...made.headers, ...proof }));
  const told: ToldCall = {
    ...{ method, path: made.path ?? "", query: made.query ?? {}, headers },
    receivedAt: new Date().toISOString(),
    deliveryId: (declared.deliveryId && headers[declared.deliveryId.header.toLowerCase()]) || null,
  };
  const responds = (declared.respond as string[]).includes(as);
  const answer = await call((signal) =>
    callAppWebhook(deps, version, standing, {
      ...{ kind: responds ? "respond" : "handler", webhook, signal },
      input: { ...told, bytes: body.byteLength },
      ask: handing(async () => body),
    }),
  );
  if (!responds || !answer.ok)
    return { answer, ...(responds ? {} : { note: "The service hears 200 before the handler runs." }) };
  const weighed = weighAnswer(answer.value);
  if ("wrong" in weighed)
    return { answer, note: `The service would hear 502, for the answer can't go out: ${weighed.wrong}.` };
  return { answer, note: `The service would hear ${weighed.status}.` };
}

/* What runs by itself once it was started. */

async function moveListener(
  deps: TestRunDeps,
  version: AppVersion,
  { listener: name, key = "", act }: Extract<Drive, { does: "listener" }>,
  by: string,
): Promise<string> {
  const { db } = deps;
  const door = deps.executions?.listeners;
  const app = refOf(version);
  const declared = version.declaration.listeners[name];
  if (!declared) throw refusal("unknown_tool", { what: name });
  if (declared.keyed !== key.length > 0)
    throw refusal("invalid_input", {
      what: declared.keyed ? "this Listener needs a key" : "this Listener has no keys",
    });
  if (!door) throw refusal("unreachable", { reason: "server", retryable: true });
  const which = { name, key };
  if (act === "stop") {
    await door.stop(app, which);
    return "It is told to stop.";
  }
  await requireApproved(db, app, "listener", name);
  await door.startByHand(app, which, by, act === "restart");
  return "It is told to start, and the platform stops it in 15 minutes. Look again in a moment for how it runs.";
}

async function moveExecution(
  { db, executions: deps }: TestRunDeps,
  version: AppVersion,
  { execution: id, act, event, payload }: Extract<Drive, { does: "execution" }>,
  pause: string | null,
): Promise<string> {
  const app = refOf(version);
  if (!deps) throw refusal("unreachable", { reason: "server", retryable: true });
  if (pause && act !== "cancel") throw refusal("paused", { reason: pause });
  const [ex] = UUID.test(id)
    ? await db
        .select({ id: executions.id, name: executions.name })
        .from(executions)
        .where(and(eq(executions.id, id), eq(executions.appId, app.id)))
    : [];
  if (!ex) throw refusal("not_running", { what: "execution" });
  if (act === "retry" || act === "cancel") {
    await decideOwn(deps, app, { act, ...ex });
    return act === "retry" ? "It goes on from where it halted." : "It is cancelled.";
  }
  if (act === "answer") {
    if (!event) throw refusal("invalid_input", { what: "`event`, as `step.waitFor` names it, is missing" });
    await sendEvent(deps, app, { name: ex.name, to: { id }, event, payload: JSON.stringify(payload ?? null) });
    return `The event "${event}" is sent. A body that doesn't wait for it yet gets it once it does.`;
  }
  let woke = false;
  await withExecution(deps, id, async (tx, held) => {
    const [sleep] = await tx
      .select({ id: steps.id })
      .from(steps)
      .where(and(eq(steps.executionId, id), eq(steps.state, "open"), eq(steps.kind, "sleep")))
      .orderBy(asc(steps.dueAt), asc(steps.nth))
      .limit(1);
    if (!sleep) return;
    await endOps(tx, held, [sleep], deps.now?.() ?? new Date());
    woke = true;
  });
  if (!woke) throw refusal("not_running", { what: "sleep" });
  return "Its sleep is over now, and its body goes on.";
}

/* The record. */

/** What it ran, by the name its source gives it. An execution goes by its id, which names nothing to a person. */
const nameOfDrive = (its: Drive): string | null => {
  switch (its.does) {
    case "tool":
      return its.tool;
    case "schedule":
      return its.schedule;
    case "webhook":
      return its.webhook;
    case "message":
      return its.message.need ?? null;
    case "listener":
      return its.listener;
    case "execution":
      return null;
  }
};
const short = (value: unknown) => {
  const text = pgSafeText(JSON.stringify(value) ?? "null");
  return text.length > APP_TEST_RECORD_CHARS ? cutMarked(text, APP_TEST_RECORD_CHARS) : text;
};
async function writeDown(
  deps: TestRunDeps,
  version: AppVersion,
  run: string,
  its: Drive,
  { person, agent }: Tries,
  { answer, note, ms }: Tried,
): Promise<void> {
  const app = refOf(version);
  // The answer went to whoever asked for it. What is kept of it holds no secret of the app's accounts.
  const asked = accountsAsked(version.declaration, { via: "page", person: { ...person, level: "edit" } });
  const words = [short(its), answer?.ok ? short(answer.value) : null];
  const [did, value] = await fitWords(deps, app, asked, words);
  const said: RunSaid = {
    ...{ does: its.does, name: nameOfDrive(its), did, by: { userId: person.id, agentId: agent.id }, note, ms },
    ...(answer && { ...(answer.ok ? { value } : { error: answer.error }), logs: short(answer.logs) }),
  };
  await deps.db.transaction(async (tx) => {
    const there = eq(workspaceApps.id, app.id);
    const [row] = await tx.select({ id: workspaceApps.id }).from(workspaceApps).where(there).for("key share");
    if (row) await recordRow(tx, app, { id: run, what: "run", said, at: new Date() });
  });
}
