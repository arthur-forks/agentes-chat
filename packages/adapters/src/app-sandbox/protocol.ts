/**
 * What the server and the App sandbox's supervisor say to each other (ADR 0402 §6), over HTTP and both ways:
 *
 * - The server calls `POST /call` (`CallMessage`) and reads `GET /status` (`SandboxFacts`) at the App sandbox's address.
 * - While a call runs, the server says with `POST /held` (`HeldMessage`) what it hands that call whole.
 * - It has a call in flight stopped with `POST /stop` (`StopMessage`).
 * - It reads with `POST /used` (`UsedKept`, or null) what apps used since the last batch that was kept (`UsedBatch`).
 * - Once a Version is live, it says with `POST /retire` (`RetireMessage`) which of the app's Versions still run.
 * - The supervisor asks for a Version's program (`AppProgram`) at a call's own listener, with that call's ticket and
 *   `PROGRAM_HEADER`, when it starts a process: it keeps no code.
 * - What the code of a call asks for arrives at the calling process's own listener (`CallMessage.callback`) as the
 *   request the code made, whole, with the call's ticket in a header. The supervisor copies its bytes, and reads of it
 *   only the headers that are the platform's own (`INTERNAL_HEADERS`).
 * - A WebSocket's opening goes to another port of that process (`CallMessage.sockets`), and its bytes the same way: what
 *   a message that hasn't all come takes can be counted there.
 *
 * - The server has a Version built with `POST /build`: a line of JSON (`BuildMessage`), then the source's files one after the
 *   other. The answer is a line of JSON (`BuildReply`), then the files built, the same way (`build/wire.ts`). The build's
 *   npm packages come from the building process's own listener, under `/npm/<ticket>/`.
 *
 * Nothing here reaches people or agents: `app-sandbox.ts` is the adapter the server uses.
 */
import { APP_ANSWER_BYTES, type APP_CALL_MS, APP_COPY_STOP_MS, APP_LOG_BYTES, APP_STEP_STOP_MS } from "../app-guards";

/** The port the App sandbox answers on. A constant and no setting: its container gets no environment (ADR 0402 §1). */
export const APP_SANDBOX_PORT = 3200;

/** The ticket of the call that a request belongs to. */
export const TICKET_HEADER = "x-agentes-ticket";
/**
 * Set on an answer to code that the platform refused: `AppFailure` as JSON. Never let through from outside. On a
 * process's reply it is what the supervisor refused in that call, having found no server to ask.
 */
export const REFUSED_HEADER = "x-agentes-refused";
/** Set on an answer to code where the service it asked gave none: the system's code for why, such as `ECONNREFUSED`. */
export const UNANSWERED_HEADER = "x-agentes-unanswered";
/** The key of a process, on kernels where Landlock doesn't cover Unix sockets (ADR 0402 §4). */
export const KEY_HEADER = "x-agentes-key";
/** Set on the supervisor's own request for the program of a call's Version. An app's request with it is refused. */
export const PROGRAM_HEADER = "x-agentes-program";
/**
 * Why a call has to stop (`AppStopReason`). To a process: the call whose ticket comes with it is told. On a process's
 * reply: this one was told, so its end is no ending of its own (ADR 0407 §7).
 */
export const STOP_HEADER = "x-agentes-stop";
/** Headers between the platform's parts: taken off whatever comes from or goes to anybody else. */
export const INTERNAL_HEADERS = [
  TICKET_HEADER,
  REFUSED_HEADER,
  UNANSWERED_HEADER,
  KEY_HEADER,
  PROGRAM_HEADER,
  STOP_HEADER,
] as const;

/**
 * Who wrote the answer to `POST /call`, for the server believes each differently. `process`: the app's process, so
 * perhaps the app's own code, and nothing in it is taken as the platform's word. `supervisor`: the App sandbox itself,
 * where the process gave no reply. An answer without it comes from no App sandbox.
 */
export const REPLY_HEADER = "x-agentes-reply";
export type ReplyFrom = "process" | "supervisor";

/** The most of a reply that is read: an answer and its log at their limits, the log's text escaped. */
export const REPLY_BYTES = APP_ANSWER_BYTES + 6 * APP_LOG_BYTES + 64 * 1024;

/** One Version, as the App sandbox tells them apart. */
export interface AppVersionRef {
  /** The Version's id. Its code never changes, so one process serves every call of it. */
  id: string;
  appId: string;
  orgId: string;
}

/** What a Version's process runs: the modules its build made, and the runtime's date they were built for. */
export interface AppProgram {
  /** `YYYY-MM-DD`, kept with the Version (ADR 0402 §13). */
  compatibilityDate: string;
  /** The runtime's compatibility flags, named with the Version as its date is. */
  compatibilityFlags: string[];
  /** The module the runtime starts from: its default export answers the calls (`runtime.js`). */
  main: string;
  /** Source by module name, `main` among them. ES modules, named as a flat list of files. */
  modules: Record<string, string>;
}

/** What a call is for: its time limit comes with it (`APP_CALL_MS`). */
export type AppCallKind = keyof typeof APP_CALL_MS;

/** Who is behind a call, as the code reads it (ADR 0403 §2). */
export interface AppCaller {
  via: "page" | "agent" | "schedule" | "webhook" | "execution" | "listener" | "event";
  agent?: { id: string; name: string };
  person?: { id: string; name: string; level?: "use" | "edit" };
}

/** What the runtime part hands to the app's code. */
export interface AppRequest {
  kind: AppCallKind;
  /** The tool, handler or function called. */
  name: string;
  input: unknown;
  caller: AppCaller;
}

export interface AppLogLine {
  level: "debug" | "info" | "warn" | "error";
  text: string;
  /** Milliseconds since the epoch, by the App sandbox's clock. */
  at: number;
}

/** A refusal: `code` is one of the platform's closed list (ADR 0410 §4, ADR 0403 §3). */
export interface AppFailure {
  code: string;
  /** What it is about, where the code takes one. */
  what?: string;
  /** Why, as a word of a list in the code. */
  reason?: string;
  /** With `app_error`: the app's own code and its own words, as it wrote them. */
  appCode?: string;
  message?: string;
  /** With `rate_limited`: how many seconds to wait before the next try. */
  seconds?: number;
  /** The same call may work if made again. */
  retryable: boolean;
}

/** What a process is killed for: a limit its app passed (ADR 0402 §8). */
export const APP_KILL_REASONS = ["memory", "computing"] as const;
export type AppKillReason = (typeof APP_KILL_REASONS)[number];
/**
 * Why a call's process ended under it, as the `reason` of its `unreachable`: a kill, or `server_memory`, the App sandbox
 * short of memory and no fault of this app's (ADR 0402 §9). None: the process vanished, the platform's fault.
 */
export type AppEndReason = AppKillReason | "server_memory";

/** What `limit_reached` names in its `what`: the limits kept here (ADR 0402 §7). */
export type AppLimitInFlight = "calls_in_flight" | "bytes_in_flight";

/**
 * Why a Listener's copy is stopped, which its code reads (ADR 0407 §7). `new_process`: its app moves to one, for the old
 * had grown, or its server ends. `new_version`: another Version went live. `paused`: its app was, or archived.
 * `workspace_hold`: its workspace is on hold or waits to be deleted. `person`: somebody stopped it, or took back that it
 * may run. `app`: the app's own code did.
 */
export const APP_COPY_STOPS = ["new_version", "new_process", "paused", "workspace_hold", "person", "app"] as const;
export type AppCopyStop = (typeof APP_COPY_STOPS)[number];
/**
 * Why the platform stops a call: a Listener's copy, or a Step, whose execution was `cancelled` (ADR 0405 §7). Any call, with
 * no word to its code before: `suspended`, its workspace was, or the app alone was ended at once (ADR 0414 §3, §6).
 */
export type AppStopReason = AppCopyStop | "cancelled" | "suspended";

/** What the App sandbox counts of an app whose process it has killed. */
export interface AppKills {
  appId: string;
  orgId: string;
  /** Kills with no process of the app lasting 5 minutes since the first of them (`APP_KILLS_IN_A_ROW`). */
  inARow: number;
  /** The last one's. */
  reason: AppKillReason;
  /** When the last of them were, at most `APP_KILLS_IN_A_ROW`, in milliseconds since the epoch. */
  times: number[];
}

/** `POST /call`. */
export interface CallMessage {
  version: AppVersionRef;
  kind: AppCallKind;
  ticket: string;
  /** Where the code's requests go: the calling server's listener, or `:port` for "the address this came from". */
  callback: string;
  /** The port, at the same address, that takes the code's WebSockets. */
  sockets: number;
  /** Milliseconds the whole call may take, the start of its process included. Null: no limit. */
  timeoutMs: number | null;
  /** The `AppRequest`, already JSON. */
  request: string;
}

/**
 * `POST /held`: what a call in flight is handed whole, such as a database statement's answer. Answered 204, or with the
 * `AppFailure` the statement is refused with.
 */
export interface HeldMessage {
  ticket: string;
  /** The answer's size, once there is one. Without it: whether there is room for one more. */
  bytes?: number;
}

/**
 * `POST /stop`: a call in flight is told why it has to stop, and cut off `stopMs` of it later. Answered 204, also where it
 * is over by then.
 */
export interface StopMessage {
  ticket: string;
  reason: AppStopReason;
}
/** What a call has from being told until it is cut off. */
export const stopMs = (reason: AppStopReason) => (reason === "cancelled" ? APP_STEP_STOP_MS : APP_COPY_STOP_MS);

/** `POST /retire`: an app's Versions but these take no new calls, and their processes end with their last. Answered 204. */
export interface RetireMessage {
  appId: string;
  /** The ids of the Versions that go on. */
  keep: string[];
}

/**
 * `POST /suspend`: every process of these workspaces, and of these apps, ends at once, one that is starting too, and
 * their calls answer `stopping` with the reason `suspended`. Answered 204 once they are gone.
 */
export interface SuspendMessage {
  orgIds: string[];
  /** Left out: none beside the workspaces'. */
  appIds?: string[];
}

/** What a call comes to: the body of the answer to `POST /call`, and what the adapter gives. */
export type AppAnswer =
  | { ok: true; value: unknown; logs: AppLogLine[] }
  | { ok: false; error: AppFailure; logs: AppLogLine[] };

/** `GET /status`: which case of the kernel floor the App sandbox runs under (ADR 0402 §4). */
export interface SandboxFacts {
  /** The kernel's release, such as `6.12.4`. */
  kernel: string;
  /** Its Landlock ABI, 0 where there is none. */
  landlockAbi: number;
  /**
   * What keeps apps off each other's sockets: `landlock` from Linux 7.1, `key` from 6.7. `none`: the kernel is below the
   * floor, and no app's code runs.
   */
  sockets: "landlock" | "key" | "none";
  /** workerd's version, as its package's (`1.20261209.1`): the newest compatibility date it knows. */
  runtime: string;
  /** Processes running now. */
  processes: number;
  /** Processes that ended with nobody ending them, since the App sandbox started (ADR 0402 §8). */
  vanished: number;
  /** The apps with kills in a row, since the App sandbox started. */
  killed: AppKills[];
}

/** What an app used of the App sandbox since the batch before: ids and numbers alone. */
export interface AppUsed {
  appId: string;
  orgId: string;
  /** Processor time of its processes and of its builds, but for a rebuild the platform began. */
  cpuMs: number;
  /** Processes started for it. */
  starts: number;
  kills: Partial<Record<AppKillReason, number>>;
  /** The most memory that one process of it held meanwhile. */
  memoryBytes: number;
}
/** The answer of `POST /used`. A batch is given again, the same, until it is said to be kept. */
export interface UsedBatch {
  /** Names this start of the App sandbox. */
  boot: string;
  batch: number;
  /** An app at most once. */
  apps: AppUsed[];
}
/** `POST /used`: the last batch that whoever asks knows to be kept. */
export type UsedKept = Pick<UsedBatch, "boot" | "batch">;

/** What a build found wrong, as a word of this list: what in the source has to change. */
export type AppBuildProblemKind =
  /** The source as a whole: no `index.ts`, a `package.json` that is none. */
  | "source"
  | "path"
  | "secret"
  /** An npm package or a lockfile that is refused, or could not be installed. */
  | "packages"
  | "bundle"
  /** The bundle was built and did not load. */
  | "load"
  /** What the app declares. */
  | "declaration"
  | "types"
  /** An App migration: how it is named, what the server's lists have no place for, one changed after it was applied. */
  | "migration"
  /** `limit` names it. */
  | "limit";
export interface AppBuildProblem {
  kind: AppBuildProblemKind;
  /** For whoever wrote the source: the compiler's, the installer's or the runtime's own words where they are its. */
  text: string;
  file?: string;
  line?: number;
  limit?: string;
}

/** The head of `POST /build`. */
export interface BuildMessage {
  orgId: string;
  appId: string;
  /** The platform began it by itself, so nothing of it counts as the app's (ADR 0413 §2). */
  byPlatform?: boolean;
  /** Names the build at the server's own listener, for its npm packages. */
  ticket: string;
  /** As in `CallMessage`. */
  callback: string;
  files: { name: string; size: number }[];
}
/** The platform's own parts a Version was built with, kept with it (ADR 0403 §5, §10). */
export interface AppMadeWith {
  /** The number its bundle speaks to the server. */
  protocol: number;
  /** The Authoring package's version. */
  app: string;
  /** The App kit's major, for a Version with a page. */
  kit: number | null;
}
/** An npm package that a module of the platform's stands in for in a Version (ADR 0402 §12): `build/replaced.ts` says by what. */
export interface ReplacedPackage {
  name: string;
  /** Null: it isn't installed, and was asked for all the same. */
  version: string | null;
  /** The packages that import it, each with its version, or "the app". */
  askedBy: string[];
}
/** What a build made, beside its files: whatever the app's own code could have written is checked again by the server. */
export interface BuildFacts {
  declaration: unknown;
  /** The opt-in pieces of the App kit its page imports: `table`, `chart`, `date`, `files`, `things`. */
  pieces: string[];
  replaced: ReplacedPackage[];
  madeWith: AppMadeWith;
  /** The most its processes held at any one time, in bytes. */
  peakBytes: number;
}
export type BuildReply =
  | { ok: true; facts: BuildFacts; files: { name: string; size: number }[] }
  | { ok: false; problems: AppBuildProblem[] }
  /** No build was made, for no fault of the source's. */
  | { ok: false; error: AppFailure };
