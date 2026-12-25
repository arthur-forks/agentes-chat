/** Runs one of a Workspace app's tools in the App sandbox, for whoever calls it: a person's page, or an agent. */
import type { AppAnswer, AppCall, AppCaller, AppCallKind, AppSandbox, BlobStoreResolver } from "@agenteschat/adapters";
import type { Executor, schema } from "@agenteschat/db";
import { type AccountsAsking, accountsAsked, type Trying } from "./accounts/service";
import { type AppAskDeps, answerApp } from "./ask";
import type { AppCallRecords } from "./call-records";
import type { AppRef } from "./database";
import { AppFilesLostError } from "./files";
import type { HandlerRef } from "./handlers";
import { declaredHosts } from "./hosts";
import type { CopyRef } from "./listeners/holds";
import { declaredMakes } from "./made/approved";
import { declaredPlaces } from "./places/approved";
import { fitWords } from "./said";
import { type AppStanding, isAppHeld, pauseReason } from "./standing";
import { ACCOUNT_CHANGED } from "./standing-sandbox";
import type { AppMeter } from "./usage/meter";
import { type AppVersion, appVersionProgram, processOf, refOf } from "./versions";
import { declaredView } from "./views/approved";

export interface AppCallDeps extends AppAskDeps {
  db: Executor;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "call"> & CountsRefusals;
}

/** What the App sandbox carries beside its calls (`standingSandbox`). Left out: nobody counts or writes down here. */
export interface CountsRefusals {
  /** Counts what is refused before the App sandbox is asked. */
  meter?: Pick<AppMeter, "refused">;
  /** Writes down what a plain call did. */
  records?: Pick<AppCallRecords, "note">;
}

type AppTool = AppVersion["declaration"]["tools"][number];
export const appToolName = (tool: AppTool) => tool.path.join(".");

/** Whether a value nests lists and objects past `most`, without going down into it by calls of its own. */
export function valueNestsPast(value: unknown, most: number): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; level.length > 0; depth++) {
    level = level.flatMap((one) => (typeof one === "object" && one !== null ? [Object.values(one)] : [])).flat();
    if (level.length > 0 && depth >= most) return true;
  }
  return false;
}

/**
 * What a Paused app answers (ADR 0401 §7): a read, called from a page with a person behind it. Everything else is refused,
 * whatever calls: a page, an agent, a schedule, an App webhook, and later a Listener. An Archived one answers nothing,
 * nor one the operator holds.
 */
const answersStill = (standing: AppStanding, kind: AppCallKind, { via, person }: AppCaller) =>
  standing.state === "paused" && !isAppHeld(standing) && kind === "read" && via === "page" && !!person;

/**
 * `version` was read from the database, and `tool` is one of its own: whoever calls has checked that the caller may. With
 * the app's standing as it is now, which this holds the call to.
 */
export async function callAppTool(
  deps: AppCallDeps,
  version: AppVersion,
  tool: AppTool,
  standing: AppStanding,
  call: {
    kind: AppCallKind;
    input: unknown;
    caller: AppCaller;
    signal?: AbortSignal;
    /** Hears the tables and views it reads. */
    reads?: (tables: string[]) => void;
    /** Hears that it showed files, whose references end by themselves. */
    shows?: () => void;
    /** Whoever calls writes it down as something of its own: a Test run by hand. */
    isKept?: true;
  },
): Promise<AppAnswer> {
  const { kind, isKept, caller, reads } = call;
  const at = new Date();
  const began = performance.now();
  const answer = await run(deps, version, standing, {
    ...call,
    name: appToolName(tool),
    // What the build kept of the tool says whether it only reads, not whoever calls nor the running code. Asking whether
    // a call needs a person changes nothing either.
    readOnly: tool.kind === "read" || kind === "approval",
  });
  // A Watch reads again by itself, as others change things: it is of interest where it says something.
  const saysNothing = answer.ok && answer.logs.length === 0;
  if (isKept || (reads && saysNothing) || (caller.via !== "page" && caller.via !== "agent")) return answer;
  deps.appSandbox.records?.note({
    ...{ app: refOf(version), versionId: version.id, name: appToolName(tool), via: caller.via, at, answer },
    kind: kind === "approval" ? "approval" : tool.kind,
    ms: Math.round(performance.now() - began),
  });
  return answer;
}

/** Asks the app's own code who an account is, with what a person filled in and before anything of it is kept (ADR 0408 §7). */
export const checkAppAccount = (
  deps: AppCallDeps,
  version: AppVersion,
  standing: AppStanding,
  trying: Trying,
  { caller, signal }: { caller: AppCaller; signal?: AbortSignal },
): Promise<AppAnswer> =>
  run(deps, version, standing, {
    kind: "check",
    name: trying.account,
    input: { key: trying.key },
    caller,
    signal,
    readOnly: false,
    trying,
  });

/**
 * Runs what an App webhook's code does with a call: its handler, or what it answers by itself. `ask` stands before what the
 * platform answers it. `id`: of the kept call, for what its handler starts.
 */
export const callAppWebhook = (
  deps: AppCallDeps,
  version: AppVersion,
  standing: AppStanding,
  call: {
    kind: "handler" | "respond";
    webhook: string;
    input: unknown;
    id?: string;
    signal?: AbortSignal;
    ask: (own: AppCall["ask"]) => AppCall["ask"];
  },
): Promise<AppAnswer> => {
  const { webhook, id, ...rest } = call;
  const caller: AppCaller = { via: "webhook" };
  return run(deps, version, standing, {
    ...rest,
    name: `webhooks.${webhook}`,
    caller,
    readOnly: false,
    handling: id ? { webhookCallId: id } : undefined,
  });
};

/** Runs a schedule's handler for one firing: `id` is its row's, for what it starts. A made-up one has none. */
export const callAppSchedule = (
  deps: AppCallDeps,
  version: AppVersion,
  standing: AppStanding,
  call: {
    schedule: string;
    id?: string;
    input: { slot: string; missed: number };
    signal: AbortSignal;
    ask: (own: AppCall["ask"]) => AppCall["ask"];
  },
): Promise<AppAnswer> => {
  const { schedule, id, ...rest } = call;
  return run(deps, version, standing, {
    ...rest,
    kind: "handler",
    name: `schedules.${schedule}`,
    caller: { via: "schedule" },
    readOnly: false,
    handling: id ? { firingId: id } : undefined,
  });
};

/** Runs one of the handlers under `on`. What it starts names no message: one that may run twice starts by a key. */
export const callAppEvent = (
  deps: AppCallDeps,
  version: AppVersion,
  standing: AppStanding,
  {
    on,
    ...call
  }: {
    on: "message" | "takenBack";
    input: unknown;
    signal: AbortSignal;
    ask: (own: AppCall["ask"]) => AppCall["ask"];
  },
): Promise<AppAnswer> =>
  run(deps, version, standing, {
    ...call,
    kind: "handler",
    name: `on.${on}`,
    caller: { via: "event" },
    readOnly: false,
  });

/**
 * Tells the app's code what became of one of its accounts, by its `onChange` (ADR 0408 §7). An app that was just deleted
 * logs out of them by it, and runs nothing else any more (ADR 0414 §6).
 */
export const callAppAccountChanged = (
  deps: AppCallDeps,
  version: AppVersion,
  standing: AppStanding,
  call: {
    account: string;
    /** As its code knows it (`keyForCode`). */
    key: string;
    state: schema.WorkspaceAppAccountState;
    signal: AbortSignal;
    ask?: (own: AppCall["ask"]) => AppCall["ask"];
  },
): Promise<AppAnswer> => {
  const { account, key, state, ...rest } = call;
  return run(deps, version, standing, {
    ...rest,
    kind: "handler",
    name: `${ACCOUNT_CHANGED}${account}`,
    input: { key, state },
    caller: { via: "event" },
    readOnly: false,
  });
};

/**
 * Runs one copy of a Listener until it ends (ADR 0407). `copy`: which it is, by which everything it asks is known. `stop`
 * tells its code to end, `signal` cuts it off.
 */
export const callAppListener = (
  deps: AppCallDeps,
  version: AppVersion,
  standing: AppStanding,
  call: {
    listener: string;
    input: { key: string; reason: string; attempt: number };
    copy: CopyRef;
    stop: AbortSignal;
    signal: AbortSignal;
    ask: (own: AppCall["ask"]) => AppCall["ask"];
  },
): Promise<AppAnswer> => {
  const { listener, ...rest } = call;
  return run(deps, version, standing, {
    ...rest,
    kind: "listener",
    name: listener,
    caller: { via: "listener" },
    readOnly: false,
  });
};

/** Why a copy stopped itself is kept and shown as its other words are. */
async function fitStop(deps: AppCallDeps, app: AppRef, asking: AccountsAsking, answer: AppAnswer): Promise<AppAnswer> {
  const { stopped } = ((answer.ok && answer.value) || {}) as { stopped?: unknown };
  if (!answer.ok || typeof stopped !== "string") return answer;
  const [said = ""] = await fitWords(deps, app, asking, [stopped]);
  return { ...answer, value: { stopped: said } };
}

async function run(
  deps: AppCallDeps,
  version: AppVersion,
  standing: AppStanding,
  call: {
    kind: AppCallKind;
    name: string;
    input: unknown;
    caller: AppCaller;
    signal?: AbortSignal;
    readOnly: boolean;
    trying?: Trying;
    reads?: (tables: string[]) => void;
    shows?: () => void;
    handling?: HandlerRef;
    copy?: CopyRef;
    stop?: AbortSignal;
    ask?: (own: AppCall["ask"]) => AppCall["ask"];
  },
): Promise<AppAnswer> {
  const { kind, name, input, caller, signal, stop, readOnly, trying, reads, shows, handling, copy } = call;
  const pause = pauseReason(standing);
  const app = refOf(version, copy);
  if (pause && !answersStill(standing, kind, caller)) {
    deps.appSandbox.meter?.refused(app, { code: "paused" });
    return { ok: false, error: { code: "paused", reason: pause, retryable: false }, logs: [] };
  }
  const accounts = accountsAsked(version.declaration, caller, trying);
  const hosts = declaredHosts(version.declaration);
  const places = declaredPlaces(version.declaration);
  const over = new AbortController();
  const own = answerApp(deps, app, {
    ...accounts,
    called: { kind, name },
    readOnly,
    hosts,
    places,
    asksViews: declaredView(version.declaration) !== null,
    makes: declaredMakes(version.declaration),
    reads,
    shows,
    handling,
    pause,
    over: over.signal,
  });
  const answer = deps.appSandbox
    .call({
      version: processOf(version),
      program: () => appVersionProgram(deps, version),
      kind,
      name,
      input,
      caller,
      signal,
      stop,
      ask: call.ask?.(own) ?? own,
    })
    .finally(() => over.abort())
    .then(async (answer) => (await deps.accounts?.clean(app, accounts, answer)) ?? answer)
    .then((answer) => (kind === "listener" ? fitStop(deps, app, accounts, answer) : answer));
  // Paused for it from now on, if it wasn't yet: also a read has nothing to run.
  return answer.catch((error) => {
    if (!(error instanceof AppFilesLostError)) throw error;
    return { ok: false, error: { code: "paused", reason: "files", retryable: false }, logs: [] };
  });
}
