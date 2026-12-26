/**
 * What an app's code is given and gives back. `ctx` is made of the names the app declares: the build reads them off
 * `defineApp` and writes them into the `Declared…` interfaces below, so nothing here has to be annotated by hand.
 */
import type { z } from "zod";

// Each app's build adds the app's own names to these six.
// biome-ignore-start lint/suspicious/noEmptyInterface: filled in by each app's build
export interface DeclaredNeeds {}
export interface DeclaredAccounts {}
export interface DeclaredListeners {}
export interface DeclaredDurable {}
export interface DeclaredWebhooks {}
export interface DeclaredTools {}
// biome-ignore-end lint/suspicious/noEmptyInterface: filled in by each app's build

/** Milliseconds, or words: `"30 seconds"`. */
export type Duration = number | `${number} ${"second" | "minute" | "hour" | "day"}${"" | "s"}`;

/** A file among the app's own: where a download, a picked upload or an Assignment's answer landed. */
export interface FileRef {
  path: string;
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
  sha256: string;
}

// Needs: things of the workspace the source asks for by a name of its own, bound to a real one by a person.

export interface Label {
  /** What the person who approves it reads. */
  label: string;
}
export interface AgentNeed extends Label {
  need: "agent";
}
export interface ChannelNeed extends Label {
  need: "channel";
  /** The app may post there, and hears the replies to its own posts. */
  post?: boolean;
  /** The app may read it: what is said from now on, or its history too. */
  read?: "from_now" | "history";
}
export interface PersonNeed extends Label {
  need: "person";
}
export interface BrowserNeed extends Label {
  need: "browser";
  /** The hosts its pages may be on, by name: `"portal.example.com"`, or `"*.example.com"` for whatever is under it. */
  sites: string[];
}
/** The files of a folder of the Drive, or the ones shared with everyone, as whoever approves it chooses. */
export interface FolderNeed extends Label {
  need: "folder";
}
/** The wiki's pages that every member of the workspace reads. */
export interface WikiNeed extends Label {
  need: "wiki";
}
export interface DirectoryNeed extends Label {
  need: "directory";
  emails?: boolean;
}
export type Need = AgentNeed | ChannelNeed | PersonNeed | BrowserNeed | FolderNeed | WikiNeed | DirectoryNeed;

/** Work given to an agent. The body of the Durable function whose Step made it waits for its answer with `step.waitFor`. */
export interface Assignment<A> {
  assignment: string;
  /**
   * The page the agent works on, to `resume` once it ended. Repeated by the Step it is the first one still, whichever page
   * that try opened.
   */
  visit?: string;
  /** Never there: it carries the answer's type. */
  answers?: A;
}
/**
 * How it ended. `failed`: the agent gave no answer that fits, and `reason` says why. `stopped`: a person stopped it.
 * `out_of_budget`: what the app may spend of the agent's month is used up, or its own `maxCostUsd`. `unavailable`: no agent
 * takes it, for it was taken back, its manager hasn't switched the app on, or it is held or gone.
 */
export type Outcome<A> =
  | { status: "answered"; answer: A; files: FileRef[] }
  | { status: "failed"; reason: string }
  | { status: "stopped" | "out_of_budget" | "unavailable" };
export interface WorkGiven {
  /** All the agent is told: it sees nothing of the app's other work, nor what other Assignments said. 100,000 characters. */
  brief: string;
  /** Of the app's own files, 10 at most of 50 MiB each. The agent reads them for as long as it works on this. */
  files?: (string | FileRef)[];
  /**
   * The most it may cost, in US dollars, under the share of its budget that the agent's manager lets the app spend. An
   * agent on a plan costs nothing by the call: its plan's own limits hold, and this one doesn't.
   */
  maxCostUsd?: number;
  /**
   * The handle of a browser this app kept open (`keep`). The agent works on that very page, on this browser's sites alone, and
   * the app's code has it again once the work ended. It types a field of the browser's account without seeing it.
   */
  visit?: string;
}
export interface AgentHandle {
  /** Only in a Step. Repeated by the Step, it is still one Assignment. Without an `answer`, the agent answers in text. */
  assign<S extends z.ZodType>(work: WorkGiven & { answer: S }): Promise<Assignment<z.output<S>>>;
  assign(work: WorkGiven): Promise<Assignment<string>>;
}
/** What a post holds. An edit says all of it again: a link or a file it leaves out goes. */
export interface Post {
  /** Markdown, 100,000 characters at most. A mention in it is plain text: a post calls nobody. */
  text: string;
  /** A path inside the app, for a button under the text that opens that page. */
  link?: string;
  /** Paths of the app's own files, 10 at most. Each is copied into the channel, and the copy stays when the app goes. */
  files?: string[];
}
/**
 * What changed in a place since the `since` of a list or of the answer before. `gone` holds the ids of what was deleted or
 * is no longer in the place. `more`: ask again at once, with the `since` given here. `startOver`: it can't be told any
 * more, so read the whole list again and let go of what isn't in it.
 */
export type Changes<T> =
  | { startOver: false; changed: T[]; gone: string[]; since: string; more: boolean }
  | { startOver: true };
/** A page of a list, 100 at most. `next`: what `after` takes for the one that follows. Null: this was the last. */
export interface Page {
  next: string | null;
  /** For `changes`: from before the first page was read, so nothing is missed. The same on every page. */
  since: string;
}
export interface PageAsked {
  after?: string | null;
  limit?: number;
}
export interface Author {
  type: "person" | "agent" | "app";
  /** Null: the account is gone. */
  id: string | null;
  name: string;
}
/** A file of the workspace. The app reads it and never changes it. */
export interface PlaceFile {
  id: string;
  name: string;
  type: string;
  /** In bytes. Null: it is written as it is read. */
  size: number | null;
  /** Counts up as the file is replaced or edited. */
  version: number;
  at: string;
}
export interface FolderFile extends PlaceFile {
  /** Where it is, from the folder that was approved down: `"2026/Invoices"`. Empty: right in it. */
  folder: string;
  /** A person shared this one with the app: it needn't be in the folder. */
  shared: boolean;
}
export interface ChannelMessage {
  id: string;
  /** The id of the message it answers in a thread. Null: it is in the channel itself. */
  thread: string | null;
  /** As it was written. A voice message is its words, and what a person forwarded is quoted under theirs. */
  text: string;
  at: string;
  editedAt: string | null;
  author: Author;
  files: PlaceFile[];
}
export interface ChannelTask {
  id: string;
  number: number;
  title: string;
  description: string;
  status: "todo" | "in_progress" | "in_review" | "done" | "canceled";
  priority: "low" | "normal" | "high";
  /** `"2026-12-24"`. */
  due: string | null;
  labels: string[];
  criteria: { text: string; done: boolean }[];
  assignees: Author[];
  at: string;
}
export interface WikiEntry {
  id: string;
  title: string;
  /** `"Engineering/Backend"`. Empty: at the top. */
  folder: string;
  tags: string[];
  version: number;
  at: string;
}

export interface ChannelHandle {
  /** Posts there as the app, once: with all of its files, or not at all. */
  post(post: Post): Promise<{ id: string }>;
  /** Answers in the thread under a post of the app's own. */
  reply(postId: string, post: Post): Promise<{ id: string }>;
  /** Changes a post of the app's own to this. */
  edit(postId: string, post: Post): Promise<void>;
  /** Takes a post of the app's own back. One with answers under it leaves its place in the channel, empty. */
  delete(postId: string): Promise<void>;
  /** What was said, thread replies among it, the newest first. `next` leads to what is older. */
  history(asked?: PageAsked): Promise<Page & { messages: ChannelMessage[] }>;
  /** A message comes again when it was edited, and when one of its files was changed or deleted. */
  changes(since: string): Promise<Changes<ChannelMessage>>;
  /** A file attached to one of its messages. One that isn't there, or no more, throws an `Error` with `code` `"ENOENT"`. */
  read(fileId: string): Promise<FileStream>;
  /** Copies one into the app's own files, without its bytes passing through the app. */
  copy(fileId: string, to: string): Promise<FileRef>;
  /** For a page to show one, by its id. */
  readonly show: ShowsFiles;
  /** The tasks tied to the channel that aren't limited to some people. */
  readonly tasks: {
    list(asked?: PageAsked): Promise<Page & { tasks: ChannelTask[] }>;
    changes(since: string): Promise<Changes<ChannelTask>>;
  };
}
/** `need.person` asks somebody to come to a page of the app's browser (`Visit.handTo`). */
export interface PersonHandle {
  readonly id: NotServedYet;
}
export interface FolderHandle {
  /** The files that everyone in the workspace sees, in its folders too, and the ones a person shared with the app. */
  list(asked?: PageAsked): Promise<Page & { files: FolderFile[] }>;
  changes(since: string): Promise<Changes<FolderFile>>;
  /** What isn't there, or no more, throws an `Error` whose `code` is `"ENOENT"`. */
  read(fileId: string): Promise<FileStream>;
  /** Copies one into the app's own files, without its bytes passing through the app. */
  copy(fileId: string, to: string): Promise<FileRef>;
  /** For a page to show one, by its id. */
  readonly show: ShowsFiles;
}
export interface WikiHandle {
  list(asked?: PageAsked): Promise<Page & { pages: WikiEntry[] }>;
  changes(since: string): Promise<Changes<WikiEntry>>;
  /** A page with its text, in Markdown. Null: there is none that the app reads. */
  read(pageId: string): Promise<(WikiEntry & { text: string }) | null>;
}
export interface DirectoryHandle {
  list(): Promise<{ id: string; name: string }[]>;
}

/** An element of a page: a CSS selector, or its role with its exact name. The first one that shows is meant. */
export type Target = string | { role: string; name: string };
/** This server has none of it yet: a later version of it does. */
export interface NotServedYet {
  readonly notServedYet: unique symbol;
}
/**
 * One session in which the app's code drives a browser: a full browser, held to the sites of its Need, over https alone. Its
 * verbs type and click as a person does. An element that isn't there yet is waited for, 10 seconds.
 */
export interface Visit {
  goto(url: string): Promise<void>;
  click(target: Target): Promise<void>;
  /** Puts this in the field in place of what it held. */
  fill(target: Target, text: string): Promise<void>;
  /** Chooses in a list by an option's value or its words. */
  select(target: Target, value: string): Promise<void>;
  /** One key where the page's focus is: `"Enter"`, `"Tab"`, `"Shift+Tab"`. */
  press(key: string): Promise<void>;
  /** Until it shows, at most 5 minutes. */
  waitFor(target: Target, options?: { timeout?: Duration }): Promise<void>;
  text(target: Target): Promise<string>;
  attr(target: Target, name: string): Promise<string | null>;
  /** Every match, with its text and the attributes named. `cut`: there were more than 1,000, or than 256 KB of them. */
  all(
    target: Target,
    options?: { attributes?: string[] },
  ): Promise<{ rows: { text: string; attributes: Record<string, string | null> }[]; cut: boolean }>;
  /** An element's markup, without its scripts and frames. */
  html(target: Target): Promise<string>;
  /** Leaves it open past its Step, 10 minutes, and gives the handle a later Step resumes it with. */
  keep(): Promise<string>;
  /** Closes it now. It closes by itself as its Step ends, unless it was kept. */
  close(): Promise<void>;
  /**
   * Has the platform type a field of the account the browser was opened with, only on a page of the account's hosts. The
   * code never sees the value: the field can't be read from then on, and the value is `•••` in all this Visit answers.
   */
  fillSecret(target: Target, field: string): Promise<void>;
  /** What the window shows now, as a PNG. A field that `fillSecret` typed in shows dots. */
  screenshot(options?: { path?: string }): Promise<FileRef>;
  /** The page printed, as a PDF. */
  pdf(options?: { path?: string }): Promise<FileRef>;
  /**
   * What the site sends once `from` is pressed, or its address opened, is a file of the app's from then on. `path`: where
   * it goes, in the place of what is there. Left out, a new one under `visits/` with the site's own name for it.
   * `timeout`: until it begins to come, at most 5 minutes. It has 5 more to come.
   */
  download(from: Target | { url: string }, options?: { path?: string; timeout?: Duration }): Promise<FileRef>;
  /** Puts the app's file at `path` in a field of the page that takes files, or in the one its label is for. */
  upload(target: Target, path: string): Promise<void>;
  /**
   * Asks a person to come to this page and do what only a person can, such as a captcha: `need` is a channel the app posts
   * in, whose members may come, or a person. `doing` tells them what, in their language. The browser stays open, for at most 24
   * hours, and the Step's work in it ends here. Hand back what this answers: the body waits for it with `step.waitFor`, and a
   * later Step goes on with `resume(visit)`.
   */
  handTo(need: string, options: { doing: string }): Promise<HandOff>;
}
/** A page that waits for a person. */
export interface HandOff {
  handOff: string;
  /** What `resume` takes, once they are done or gave up. */
  visit: string;
}
/**
 * How it ended. `done`: they finished, and `given_up`: they couldn't. The browser is the app's again in both. In time nobody
 * came, or whoever did went away, for `out_of_time`. `stopped`: the browser ended under it. In these two it is closed.
 */
export interface HandOffOutcome {
  status: "done" | "given_up" | "out_of_time" | "stopped";
}
/** A browser on the computer that whoever approved the app chose, for a Step of a Durable function. */
export interface BrowserHandle {
  /**
   * `profile`: a key of your own, such as a client's id. The browser comes back as the last Visit with that key left it,
   * still signed in where that one signed in. Without it the browser is a fresh one, and nothing of it is kept.
   * `account`: the account of this app whose fields `fillSecret` types and whose certificate its pages are shown. `key`: which
   * one, of an account with `many`. `person`: whose, where each connects their own.
   */
  open(options?: { profile?: string; account?: string; key?: string; person?: string }): Promise<Visit>;
  resume(handle: string): Promise<Visit>;
  /** Deletes the browser profile of this key with its sign-ins, once the computer is on. A Visit that has it open ends. */
  deleteProfile(key: string): Promise<void>;
}

// App accounts: credentials for an outside service, kept by the platform.

/** Stands for a secret. The code sends it to the account's hosts and never reads it. */
export type StandIn = string & { readonly __standIn?: true };
/** `rsa-…` for a certificate with an RSA key, `ecdsa-…` for one with an elliptic-curve key. */
export type SignatureScheme =
  | `rsa-pkcs1-${"sha256" | "sha384" | "sha512"}`
  | `rsa-pss-${"sha256" | "sha384" | "sha512"}`
  | `ecdsa-${"sha256" | "sha384" | "sha512"}`
  /** Old, for a service whose format asks for it. */
  | "rsa-pkcs1-sha1";
/** Calls to the account's hosts are made with the certificate by themselves. Its key never leaves the server. */
export interface CertificateHandle {
  /** Signs the bytes themselves, not a digest of them. An `ecdsa-…` signature comes in DER. */
  sign(bytes: Uint8Array, scheme: SignatureScheme): Promise<Uint8Array>;
  /** The certificate in PEM, and whoever signed it, the nearest first. */
  read(): Promise<{ certificate: string; chain: string[] }>;
}
export interface SecretField<R extends boolean = boolean> {
  field: "secret";
  label?: string;
  readable: R;
}
export interface PlainField {
  field: "plain";
  label?: string;
}
export interface CertificateField {
  field: "certificate";
  label?: string;
}
export type Fields = Record<string, SecretField | PlainField | CertificateField>;
export type FieldValues<F> = {
  [K in keyof F]: F[K] extends CertificateField
    ? CertificateHandle
    : F[K] extends SecretField<false>
      ? StandIn
      : string;
};
export interface SignIn {
  authorizationUrl: string;
  tokenUrl: string;
  scopes: string[];
  discoveryUrl?: string;
}
export type Auth<F extends Fields> =
  | { auth: "secrets"; fields: F }
  | { auth: "oauth2"; signIn: SignIn; fields: F }
  | { auth: "held"; fields: F };
export type AccountState = "connected" | "replaced" | "disconnected" | "removed" | "needs_reconnect";
/**
 * What became of an account. `disconnected` and `removed` both say it is gone, the second of one of many, of a person who
 * left and of an app that is deleted. `key`: the app's own, of one of many; of each person's own, that person's id. Empty for the one
 * the workspace shares.
 */
export interface AccountChange {
  key: string;
  state: AccountState;
}
export interface AccountOptions<S extends "app" | "person", M extends boolean, F extends Fields> {
  /** One the workspace shares, or each person's own. */
  scope: S;
  /** A collection keyed by the app's own key. */
  many?: M;
  hosts: string[];
  auth: Auth<F>;
  /** With `held()`, and needed there: the page of the app a person signs in on, such as "/phones". */
  reconnectAt?: string;
  /** Run after connecting, to say who it is connected as. With `held()` the code says so itself. */
  check?: (ctx: Ctx, key: string) => Promise<{ as: string }>;
  /** Told of each change, one after another for a key, with nobody there. One that throws is told again. */
  onChange?: (ctx: Ctx, change: AccountChange) => Promise<void> | void;
}
export type Account<
  S extends "app" | "person" = "app" | "person",
  M extends boolean = boolean,
  F extends Fields = Fields,
> = Omit<AccountOptions<S, M, F>, "many"> & { many: M };
export interface OneAccount<V> {
  get(): Promise<V>;
  /** With `held()`: the app signed in, `as` the name people know the account by. */
  connected(who: { as: string }): Promise<void>;
  needsReconnect(reason: string): Promise<void>;
}
export interface ManyAccounts<V> {
  get(key: string): Promise<V>;
  list(): Promise<{ key: string; state: "connected" | "needs_reconnect" }[]>;
  /** The app has no more use for it. Its `onChange` hears `removed`. */
  remove(key: string): Promise<void>;
  connected(key: string, who: { as: string }): Promise<void>;
  needsReconnect(key: string, reason: string): Promise<void>;
}
export interface PersonAccount<V> {
  /**
   * The account of whoever is behind the call. Where nobody is, of the person named, if they lent it "also when I'm away".
   * Refused with `not_lent` where they didn't, and where a call names anyone but the person behind it.
   */
  get(who?: { person: string }): Promise<V>;
  /** With `held()`: the app signed in as this person, who said it may hold their account. */
  connected(as: { as: string }, who?: { person: string }): Promise<void>;
  needsReconnect(reason: string, who?: { person: string }): Promise<void>;
}

// Tools.

export interface Caller {
  via: "page" | "agent" | "schedule" | "webhook" | "execution" | "listener" | "event";
  agent?: { id: string; name: string };
  /** `level` only on a page. */
  person?: { id: string; name: string; level?: "use" | "edit" };
}
export type ApprovalAnswer = "approved" | "ask" | "denied";
export interface ToolOptions<I extends z.ZodType, O extends z.ZodType> {
  /** What agents read of it. */
  description: string;
  /** Its name for people. */
  title?: string;
  input: I;
  /** Declare it on a tool whose answer a page reads: without it the answer has no type there. */
  output?: O;
  approval?: "ask" | "never" | ((ctx: Ctx, input: z.output<I>) => ApprovalAnswer | Promise<ApprovalAnswer>);
  /** A tool for the app's own page, never offered to agents. */
  agents?: false;
}
export interface Tool<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> extends ToolOptions<I, O> {
  tool: "read" | "change";
  // Each tool's handler takes an input of its own, so the tools of one tree have only this in common.
  handler(ctx: Ctx, input: unknown): unknown;
}
export interface ToolTree {
  [name: string]: Tool | ToolTree;
}

// Durable functions.

export interface StartOptions {
  /** The same key starts it once, however often it is started and also after it ended. Without one each start is another. */
  key?: string;
  title?: string;
  /** A path inside the app. */
  link?: string;
  /** Not before then, a year ahead at most. */
  at?: Date | string;
  /** Started in a Step: it goes on when the execution that started it is cancelled. */
  alone?: boolean;
}
/** What a start hands back. A body waits for its end with `step.waitFor`. */
export interface Started {
  id: string;
  /** False: one with this key was there already, and `id` is that one's. */
  started: boolean;
}
export type ExecutionState = "running" | "sleeping" | "waiting" | "halted" | "done" | "cancelled";
/** An execution as a list has it. */
export interface ListedExecution {
  id: string;
  key: string | null;
  title: string | null;
  link: string | null;
  /** `sleeping` too until the time it was given, and `waiting` too while it stands in line (`atOnce`). */
  state: ExecutionState;
  /** The Step, sleep or wait it is on, and where it stopped if it is halted. */
  step: string | null;
  /** The work of an agent it waits for: `waiting` while others of the app's are before it, or the agent can't begin yet. */
  agent: { need: string; state: "waiting" | "working" } | null;
  /** The browser it waits for, and since when: `offline` while the computer is off or asleep, `busy` until one is free there. */
  browser: { state: "offline" | "busy"; since: string } | null;
  startedAt: string;
  endedAt: string | null;
}
export interface Execution extends ListedExecution {
  /** What its body returned. Null until it is done. */
  result: unknown;
}
export interface DurableHandle<I> {
  start(input: I, options?: StartOptions): Promise<Started>;
  /** Up to 1,000, all of them or none. An answer for each, in the list's order. */
  startMany(list: (StartOptions & { input: I })[]): Promise<Started[]>;
  /** Refused with `not_running` where there is none, or it has ended. */
  send(to: { key: string } | { id: string }, event: string, payload?: unknown): Promise<void>;
  /** The newest first. */
  list(options?: {
    state?: ExecutionState;
    /** 100 at most, and by default. */
    limit?: number;
    cursor?: string;
  }): Promise<{ executions: ListedExecution[]; cursor: string | null }>;
  get(id: string): Promise<Execution | null>;
  /** Has one that is halted go on. Refused with `not_running` where it ended, or would be halted again at once. */
  retry(id: string): Promise<void>;
  /** Ends one, and what it started but for those started `alone`. Refused with `not_running` where it is done. */
  cancel(id: string): Promise<void>;
}
export interface StepOptions {
  /** By default 3, after 10 seconds and then twice as long each time. 20 at most, and never an hour apart. */
  retries?: { limit: number; delay?: Duration; backoff?: "constant" | "linear" | "exponential" };
  /** 5 minutes by default, 30 at most. */
  timeout?: Duration;
  /**
   * For a Step that works in a browser: once it failed for good, the page it was on goes to the agent of the Need `to`, with
   * the error, a picture of the page and `doing`, what the Step does there. It fails all the same: the `PlatformError` the
   * body catches has `handedTo`, to wait for and to `resume`.
   */
  failure?: { to: string; doing: string };
}
export interface StepCtx extends Ctx {
  /** `key` is the same on every attempt: send it to an outside service, so that it ignores a repeat. */
  readonly step: { name: string; key: string; attempt: number };
  readonly execution: { readonly id: string; describe(what: { title?: string; link?: string }): Promise<void> };
}
/** A Durable function reaches the outside only through a Step, which gets the `ctx`. */
export interface Step {
  do<T>(name: string, run: (ctx: StepCtx) => Promise<T> | T): Promise<T>;
  do<T>(name: string, options: StepOptions, run: (ctx: StepCtx) => Promise<T> | T): Promise<T>;
  sleep(name: string, duration: Duration): Promise<void>;
  sleepUntil(name: string, date: Date | string): Promise<void>;
  /** How a page that was handed to a person ended. In no time given, that is 24 hours after it was. */
  waitFor(what: HandOff, options?: { timeout?: Duration }): Promise<HandOffOutcome>;
  /** Null once the time is up. */
  waitFor<A>(what: Assignment<A>, options?: { timeout?: Duration }): Promise<Outcome<A> | null>;
  /** The end of an execution a Step started. */
  waitFor(
    started: Started,
    options?: { timeout?: Duration },
  ): Promise<{ state: "done"; result: unknown } | { state: "cancelled" } | null>;
  waitFor(event: string, options?: { timeout?: Duration }): Promise<unknown>;
}
export interface DurableOptions<I extends z.ZodType> {
  input: I;
  /** How many run at once: so many in all, and one for each key that `per` gives. The rest wait in line. */
  atOnce?: { total?: number; per?: (input: z.output<I>) => string };
  /**
   * True: as this Version goes live, executions in flight move to it at their next Step. By default they stay on the one
   * they are on. Whoever makes it live may choose otherwise.
   */
  moves?: boolean;
  /** Runs once after a cancel, as a Step: tried again as one, with a `ctx.step.key` of its own. Not where it is done. */
  cleanup?: (ctx: StepCtx, input: z.output<I>) => Promise<void> | void;
}
export interface Durable {
  durable: true;
  input: z.ZodType;
  atOnce?: { total?: number; per?: unknown };
  moves?: boolean;
  cleanup?: unknown;
  body: unknown;
}

// What starts code with nobody there: schedules, App webhooks, messages, Listeners.

/**
 * When a schedule fires. `cron`: five fields of numbers (`"0 9 * * 1-5"` is weekdays at 9:00) in a named time zone, UTC
 * unless named. `every`: whole minutes, hours or days, counted from midnight UTC of 1 January 1970, so `"15 minutes"`
 * is at 0, 15, 30 and 45 past each hour.
 */
export type Timing = { cron: string; timezone?: string } | { every: Duration };
export interface Firing {
  /** The moment it stands for, as an ISO date: use it as a start key. The code runs up to a minute after it. */
  slot: string;
  /** How many moments before that one nothing ran for, while the app, the schedule or the server was stopped. */
  missed: number;
}
export type Schedule = Timing & {
  schedule: true;
  handler(ctx: Ctx, firing: Firing): Promise<void> | void;
};
/** `secret`: a field of an App account as `"account.field"`, or `generated()`. */
export type SignatureSecret = string | { generated: true };
export type Signature =
  | { signature: "hmac"; header: string; prefix?: string; secret: SignatureSecret }
  | { signature: "standard-webhooks"; secret: SignatureSecret }
  | { signature: "none" };
export interface WebhookCall {
  method: string;
  /** What follows the address's token. */
  path: string;
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: Uint8Array;
  receivedAt: string;
  deliveryId: string | null;
  json(): unknown;
}
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export interface WebhookAnswer {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}
export interface WebhookOptions {
  methods: Method[];
  signature: Signature;
  deliveryId?: { header: string };
  maxBody?: `${number} ${"KiB" | "MiB"}`;
  /** Methods answered by the code itself, within 5 seconds. Any other is kept, answered at once and handled after. */
  respond?: { [M in Method]?: (ctx: Ctx, call: WebhookCall) => Promise<WebhookAnswer> | WebhookAnswer };
  handle(ctx: Ctx, call: WebhookCall): Promise<void> | void;
}
export interface Webhook extends WebhookOptions {
  webhook: true;
}
export interface WebhookHandle {
  /** Its public address, with `path` behind it. */
  url(path?: string): Promise<string>;
}
/**
 * Why a copy started. `started`: it was started by code or a person, or its app went live with it. `ended`: the one before
 * did by itself. `killed`: with its process, at a limit. `new_version`. `new_process`: its app moved to another, or the
 * server did. `resumed`: its app goes on after a pause.
 */
export type ListenerReason = "started" | "ended" | "killed" | "new_version" | "new_process" | "resumed";
/** Why one has to stop. `app`: the app's own code stopped it. */
export type ListenerStop = "new_version" | "new_process" | "paused" | "workspace_hold" | "person" | "app";
export interface ListenerRun {
  /** The key it runs for. Empty where the Listener has none. */
  key: string;
  reason: ListenerReason;
  /** 1 for the first, and one more for each that ended by itself within five minutes. */
  attempt: number;
  /** Fires ten seconds before the copy is cut off. `signal.reason` is a `ListenerStop`. */
  signal: AbortSignal;
  /** A short line people read beside the key, in place of the last one. */
  status(text: string): void;
  /**
   * Ends it on purpose: `signal` fires, and the copy has ten seconds to return. It is not started again until somebody
   * starts it.
   */
  stop(reason: string): void;
  /** What another call sent with `ctx.listeners.<name>.send`: `unknown` until the code checks it. */
  onMessage(handler: (message: unknown) => unknown): void;
}
export interface Listener<K extends boolean = boolean> {
  listener: true;
  keyed: K;
  run(ctx: Ctx, run: ListenerRun): Promise<void>;
}
export type ListenerHandle<K extends boolean> = K extends true
  ? {
      start(key: string): Promise<void>;
      stop(key: string): Promise<void>;
      send(key: string, message: unknown): Promise<unknown>;
    }
  : { start(): Promise<void>; stop(): Promise<void>; send(message: unknown): Promise<unknown> };
/**
 * What the message handler is given: a message a person or an agent wrote in a channel the app reads, or under one of its own
 * posts, as it is by then.
 */
export interface Message {
  /** The same one may come again, after a failure or an edit: this tells it. */
  id: string;
  /**
   * Every way it reached the app: each Need whose channel it was said in, and each person who lends their view also when
   * they are away and is in that channel. It comes once, however many they are.
   */
  ways: ({ need: string; person?: undefined } | { person: string; need?: undefined })[];
  /** The message whose thread it is in: a post of the app's own, or another's. */
  thread: string | null;
  /** Null: the message was deleted for good. */
  author: Author | null;
  /** Empty for one that was deleted. */
  text: string;
  /** The message it quotes. */
  replyTo: string | null;
  at: string;
  /** What is attached to it, by name. Its bytes are read through a Need that reads the channel. */
  files: PlaceFile[];
  /** It is no more as it was, told before or not. */
  change?: "edited" | "deleted";
  /** Some before it may never have been told: the app was stopped for more than 7 days. */
  gap?: boolean;
}
export interface Handlers {
  /**
   * Runs for each message of the channels the app reads, of those that people lend it also when they are away, and each
   * answer under its own posts: as it is written, edited and deleted. It may run more than once for one, and in any order.
   */
  message?(ctx: Ctx, message: Message): Promise<void> | void;
  /**
   * Runs once a person took a place back, or gave another for the same Need: delete what was copied of it. While the app is
   * Paused it waits. `person`: it no longer reads in that person's name, whoever ended it.
   */
  takenBack?(ctx: Ctx, what: { need: string } | { person: string }): Promise<void> | void;
}

// `ctx`: what the platform does for the code.

export interface UntypedRow {
  [column: string]: unknown;
}
export interface Sql {
  /** One statement, with `$1` placeholders. Name what a row holds, or every column is `unknown`. */
  exec<R extends object = UntypedRow>(query: string, ...params: unknown[]): Promise<{ rows: R[]; count: number }>;
  /** All of them or none. */
  batch(statements: [query: string, ...params: unknown[]][]): Promise<{ rows: UntypedRow[]; count: number }[]>;
}
export interface AppSocketEvents {
  message: { data: string | ArrayBuffer };
  /** `code` and `reason`: the service's own, or one of the platform's. 1006: it was cut. */
  close: { code: number; reason: string };
  /** What went wrong on the way. A `close` comes after it. */
  error: { message: string };
}
/** An open socket. Add its listeners at once: a message that comes before them is missed. */
export interface AppSocket {
  /** The sub-protocol the service chose. */
  readonly protocol: string;
  /** Bytes sent that haven't left the app. A slow service leaves them here, where they are the app's own memory. */
  readonly bufferedAmount: number;
  /** 1 while it is open, 2 while it closes, 3 once it is closed. */
  readonly readyState: number;
  /** Never waits. Throws a `PlatformError` `message_too_large` past 8 MiB, and the socket stays open. */
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  /** 1000, or 3000 to 4999. */
  close(code?: number, reason?: string): void;
  onmessage: ((event: AppSocketEvents["message"]) => void) | null;
  onclose: ((event: AppSocketEvents["close"]) => void) | null;
  onerror: ((event: AppSocketEvents["error"]) => void) | null;
  addEventListener<Name extends keyof AppSocketEvents>(
    name: Name,
    listener: (event: AppSocketEvents[Name]) => void,
    options?: { once?: boolean; signal?: AbortSignal },
  ): void;
  removeEventListener<Name extends keyof AppSocketEvents>(
    name: Name,
    listener: (event: AppSocketEvents[Name]) => void,
  ): void;
}
/** Something a search found in one of the app's places. */
export interface Found {
  /** The Need it was found through. */
  need: string;
  kind: "message" | "file" | "page" | "task";
  id: string;
  title: string;
  /** The part of it that fits best. */
  text: string;
  at: string;
}
export interface PersonInAudience {
  id: string;
  name: string;
  handle: string | null;
  picture: string | null;
}
/** A place by its Need, or something the app read in one, by its id. */
export type ThingToSee = { need: string } | { file: string } | { page: string } | { task: string };
export interface Workspace {
  /** Searches the places the app was given, and nothing else of the workspace. */
  search(text: string, options?: { limit?: number }): Promise<Found[]>;
  /** The people the app is open to. */
  people(): Promise<PersonInAudience[]>;
  /** Whether a person may see it in the workspace themselves. False for what the app doesn't read either. */
  canSee(personId: string, thing: ThingToSee): Promise<boolean>;
  /** Whether that person lends the app their view, for this very call. False where the app asks for none (`lentView`). */
  lent(personId: string): Promise<boolean>;
  /** What that person may see themselves. Each read of it throws a `PlatformError` `not_lent` where they don't lend it. */
  as(personId: string): LentView;
}
/** Something a search found in what one person sees. */
export interface FoundInView extends Omit<Found, "need"> {
  /** Where a message was said. */
  channel?: { id: string; name: string };
}
/**
 * What one person sees of the workspace, for as long as they lend it: the channels they are in, and the files, wiki pages
 * and tasks they may see. Never their direct conversations nor a confidential thread. It only reads. A person may lend it
 * from a day on: then nothing older is in it.
 */
export interface LentView {
  /** Searches all of it. */
  search(text: string, options?: { limit?: number }): Promise<FoundInView[]>;
  readonly channels: {
    list(
      asked?: PageAsked,
    ): Promise<{ channels: { id: string; name: string; private: boolean }[]; next: string | null }>;
    /** As a Need's. One the person isn't in throws `not_bound`. */
    history(channelId: string, asked?: PageAsked): Promise<{ messages: ChannelMessage[]; next: string | null }>;
  };
  readonly files: {
    /** `folder` is from the top of the Drive. */
    list(asked?: PageAsked): Promise<{ files: FolderFile[]; next: string | null }>;
    /** Any of them, one attached to a message too. What isn't there throws an `Error` whose `code` is `"ENOENT"`. */
    read(fileId: string): Promise<FileStream>;
    copy(fileId: string, to: string): Promise<FileRef>;
    readonly show: ShowsFiles;
  };
  readonly pages: {
    list(asked?: PageAsked): Promise<{ pages: WikiEntry[]; next: string | null }>;
    read(pageId: string): Promise<(WikiEntry & { text: string }) | null>;
  };
  readonly tasks: { list(asked?: PageAsked): Promise<{ tasks: ChannelTask[]; next: string | null }> };
}
export interface FileStream extends ReadableStream<Uint8Array> {
  /** All of it at once, for a file of up to 50 MiB. */
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
  text(): Promise<string>;
}
/** What a file is written from. A `Response` of `fetch`'s brings its type along, and `{ file }` copies one of the app's own. */
export type FileBody =
  | string
  | Uint8Array
  | ArrayBuffer
  | Blob
  | ReadableStream<Uint8Array>
  | Response
  | { file: string };
/**
 * What a page draws a file from: hand it to the kit's `Image` or `File`. `ref` is for the person whose page asked and
 * nobody else, and ends within the hour, so an app keeps the path and never this. Null: no person's page asked.
 */
export interface ShownFile {
  ref: string | null;
  name: string;
  type: string;
  /** Null: of a file the workspace writes as it is opened, such as a document. */
  size: number | null;
  width?: number;
  height?: number;
}
/** Null: no file is there. */
export interface ShowsFiles {
  (which: string): Promise<ShownFile | null>;
  /** Up to 500 of the app's own, or 100 of a place's. */
  (which: readonly string[]): Promise<(ShownFile | null)[]>;
}
/**
 * One of the app's own files on its way outside, by its path. `name` and `type`: what the service hears, if not its own.
 * `start` and `end`: only the bytes from the one up to the other, for a service that takes a large file in parts.
 */
export interface SentFile {
  file: string;
  name?: string;
  type?: string;
  start?: number;
  end?: number;
}
/** What is said in a recording. `text`: empty where nothing is, and null where nobody can tell. */
export type Words =
  | { text: string }
  | { text: null; why: "no_engine" | "no_minutes" | "too_large" | "not_made_out" | "not_asked" };
/**
 * The app's own files, by path. What needs a file that isn't there throws an `Error` whose `code` is `"ENOENT"`, but for
 * `stat`, which answers null, and the deletes, which are then done.
 */
export interface AppFiles {
  /** In the place of what is at the path, once all of it came. `type`: what it is, where its name and its bytes don't say. */
  write(path: string, body: FileBody, options?: { type?: string }): Promise<FileRef>;
  read(path: string): Promise<FileStream>;
  stat(path: string): Promise<FileRef | null>;
  /** By path, up to 1,000 at a time. */
  list(
    prefix: string,
    options?: { cursor?: string | null; limit?: number },
  ): Promise<{ files: FileRef[]; cursor: string | null }>;
  delete(path: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  /** As `write`, it takes the place of a file that is at `to`. */
  move(from: string, to: string): Promise<void>;
  /** Of a JPEG, PNG or WebP picture, as WebP, at most this wide and high. */
  thumbnail(path: string, width: 96 | 480 | 960): Promise<FileStream>;
  /** For a page to show the file, by its path: its bytes never come to the page. */
  readonly show: ShowsFiles;
  /**
   * For the page's `FilePicker` and `Recorder`: the person it is for may add files under `folder`, which ends in `/`,
   * within the hour. Each keeps its name there, with a number where that is taken. Null: no person's page asked.
   */
  folder(folder: string): Promise<string | null>;
  /** A zip of these files, each under its path. */
  pack(zip: { to: string; from: string[] }): Promise<FileRef>;
  /**
   * Sends one of the app's files outside, alone or in a form, without its bytes passing through the app. A redirect is
   * answered as it came, and not followed.
   */
  send(
    url: string | URL,
    request: {
      /** `POST`, if not said. */
      method?: string;
      headers?: Headers | Record<string, string> | [name: string, value: string][];
      body: SentFile | { form: [name: string, value: string | SentFile][] };
      signal?: AbortSignal;
    },
  ): Promise<Response>;
  /**
   * What is said in a recording, or why nobody can tell. It is heard once, by the workspace's voice minutes, and may take
   * minutes: ask in a Step. What only reads gets the words that were heard before, or `not_asked`.
   */
  words(path: string): Promise<Words>;
}
export interface Notifications {
  /** The same key again updates it. */
  raise(notification: {
    key: string;
    to: "audience" | { person: string } | { level: "use" | "edit" };
    title: string;
    line?: string;
    link?: string;
    waits?: boolean;
  }): Promise<void>;
  resolve(key: string): Promise<void>;
}
/** Who sees something the app made: ids of people of its audience. Left out: all of its audience, as it changes too. */
interface SharedWith {
  sharedWith?: string[];
}
/** A task as the app writes it. */
export interface TaskGiven {
  /** 300 characters at most. */
  title: string;
  /** Markdown, 50,000 characters at most. */
  description?: string;
  /** Who has it: the id of a person of the app's audience. */
  for?: string;
  /** `"2026-12-24"`. */
  due?: string;
  priority?: ChannelTask["priority"];
  labels?: string[];
}
/**
 * What the app leaves in the workspace, each kind as its `makes` declares it. It is shown as made by the app, wakes no agent
 * and stays when the app goes. The app changes and deletes what it made and nothing else: any other id throws. `delete` of
 * what is gone already is done.
 */
export interface Makes {
  /** Files of the Drive, each a copy of one of the app's own by its path. `name`: what it is called there. */
  readonly files: {
    create(file: { file: string; name?: string } & SharedWith): Promise<{ id: string }>;
    /** Another version of it, by the name it has if none is given. The ones before stay in the Drive. */
    update(id: string, file: { file: string; name?: string }): Promise<void>;
    delete(id: string): Promise<void>;
  };
  /** Wiki pages, in Markdown of 200,000 characters at most. `folder`: such as `"Reports/Sales"`. */
  readonly pages: {
    create(
      page: { title: string; text: string; folder?: string; tags?: string[] } & SharedWith,
    ): Promise<{ id: string }>;
    /** What is left out stays. */
    update(id: string, page: { title?: string; text?: string; tags?: string[] }): Promise<void>;
    delete(id: string): Promise<void>;
  };
  /** Tasks for people: never for an agent. */
  readonly tasks: {
    /** `for` a person, or `in` a channel the app posts in, by its Need: then whoever reads the channel sees it. */
    create(
      task: TaskGiven & (({ for: string } & SharedWith) | { in: keyof DeclaredNeeds & string }),
    ): Promise<{ id: string; number: number }>;
    /** What is left out stays. */
    update(
      id: string,
      task: Partial<Omit<TaskGiven, "for" | "due">> & {
        for?: string | null;
        due?: string | null;
        status?: ChannelTask["status"];
      },
    ): Promise<void>;
    /** One that somebody worked on stays, canceled. */
    delete(id: string): Promise<void>;
  };
}
export interface Ctx {
  readonly caller: Caller;
  /** Fires when the call has to stop. */
  readonly signal: AbortSignal;
  readonly needs: DeclaredNeeds;
  readonly accounts: DeclaredAccounts;
  readonly listeners: DeclaredListeners;
  readonly durable: DeclaredDurable;
  readonly webhooks: DeclaredWebhooks;
  /** The app's own tools, run in this call and as its caller. */
  readonly tools: DeclaredTools;
  readonly sql: Sql;
  readonly files: AppFiles;
  readonly workspace: Workspace;
  readonly makes: Makes;
  readonly notifications: Notifications;
  /**
   * A WebSocket to an approved host, open. It closes as the call is over, so only a Listener keeps one. Throws a
   * `PlatformError` where it was refused: `handshake_failed` says in its `reason` how.
   */
  openSocket(
    url: string | URL,
    options?: { headers?: Record<string, string>; protocols?: string[] },
  ): Promise<AppSocket>;
}

// The definition.

/** An outside host the code calls with no credential. `postReads`: its POST only reads. */
export type Host = string | { host: string; postReads?: boolean } | { publicWeb: true };
export type MarkColor = "teal" | "blue" | "red" | "amber" | "green" | "violet";
export interface Definition {
  name: string;
  /** One or two sentences on what it does: people and agents read it. */
  description: string;
  /** The one language its words are written in, as a language tag: `"en"`, `"pt-BR"`. */
  language: string;
  mark?: { color: MarkColor };
  needs?: Record<string, Need>;
  accounts?: Record<string, Account>;
  hosts?: Host[];
  /** Asks each person who uses the app to lend it what they see (`ctx.workspace.as`). `label`: what the app does with it. */
  lentView?: { label: string };
  /** What it makes in the workspace (`ctx.makes`). `label`: what for, as whoever approves it reads. */
  makes?: { files?: { label: string }; pages?: { label: string }; tasks?: { label: string } };
  tools?: ToolTree;
  durable?: Record<string, Durable>;
  schedules?: Record<string, Schedule>;
  webhooks?: Record<string, Webhook>;
  listeners?: Record<string, Listener>;
  on?: Handlers;
}
export interface App {
  app: Definition;
}
