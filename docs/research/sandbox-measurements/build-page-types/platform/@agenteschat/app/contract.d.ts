// A stand-in for the types of the authoring package, written from the names ADR 0403 §2 decides. Every form of
// defineApp tried here (index.d.ts, two.d.ts, builder.d.ts, plain.d.ts) is made of these.
import type { z } from "zod";

// ---- what a build may write for one app (ADR 0403 §4: the Declaration is known before the type check) -----------------
// Empty here. The declaration file the build writes merges the app's own names into them.
export interface DeclaredNeeds {}
export interface DeclaredAccounts {}
export interface DeclaredListeners {}
export interface DeclaredDurable {}
export interface DeclaredWebhooks {}
export interface DeclaredTools {}

/** What a context is made of: the names one app declared. */
export type Shape = { needs: object; accounts: object; listeners: object; durable: object; webhooks: object; tools: object };
export type Declared = { needs: DeclaredNeeds; accounts: DeclaredAccounts; listeners: DeclaredListeners; durable: DeclaredDurable; webhooks: DeclaredWebhooks; tools: DeclaredTools };

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Duration = number | `${number} ${"second" | "minute" | "hour" | "day"}${"" | "s"}`;
export type FileRef = { path: string; name: string; type: string; size: number; width?: number; height?: number; sha256: string };

// ---- Needs
export type AgentNeed = { need: "agent" };
export type ChannelNeed = { need: "channel" };
export type PersonNeed = { need: "person" };
export type BrowserNeed = { need: "browser" };
export type FolderNeed = { need: "folder" };
export type WikiNeed = { need: "wiki" };
export type DirectoryNeed = { need: "directory" };
export type AnyNeed = AgentNeed | ChannelNeed | PersonNeed | BrowserNeed | FolderNeed | WikiNeed | DirectoryNeed;
type Label = { /** What the approval shows. */ label: string };
export declare const need: {
  agent(options: Label): AgentNeed;
  channel(options: Label & { post?: boolean; read?: "from_now" | "history" }): ChannelNeed;
  person(options: Label): PersonNeed;
  browser(options: Label & { sites: string[] }): BrowserNeed;
  folder(options: Label): FolderNeed;
  wiki(options: Label): WikiNeed;
  directory(options: Label & { emails?: boolean }): DirectoryNeed;
};

export type Assignment<A> = { assignment: string; answers?: A };
export type Outcome<A> =
  | { status: "answered"; answer: A; files: FileRef[] }
  | { status: "failed"; reason: string }
  | { status: "stopped" | "out_of_budget" | "unavailable" };
export interface AgentHandle {
  assign<S extends z.ZodType>(assignment: { brief: string; files?: (string | FileRef)[]; answer: S }): Promise<Assignment<z.output<S>>>;
}
type Post = { text: string; link?: string; files?: string[] };
export interface ChannelHandle {
  post(post: Post): Promise<{ id: string }>;
  reply(postId: string, post: Post): Promise<{ id: string }>;
  edit(postId: string, post: Post): Promise<void>;
  delete(postId: string): Promise<void>;
  history(options?: { before?: string; limit?: number }): Promise<{ id: string; text: string; at: string }[]>;
}
export interface PersonHandle { readonly id: string }
export interface FolderHandle { list(): Promise<{ id: string; name: string }[]>; read(id: string): Promise<string> }
export interface DirectoryHandle { list(): Promise<{ id: string; name: string }[]> }
export type Target = string | { role: string; name: string };
export interface Visit {
  goto(url: string): Promise<void>;
  click(target: Target): Promise<void>;
  fill(target: Target, value: string): Promise<void>;
  fillSecret(target: string, field: string): Promise<void>;
  select(target: Target, value: string): Promise<void>;
  press(key: string): Promise<void>;
  waitFor(target: Target, options?: { timeout?: Duration }): Promise<void>;
  text(target: Target): Promise<string>;
  attr(target: Target, name: string): Promise<string | null>;
  all(target: string): Promise<{ rows: string[]; cut: boolean }>;
  html(): Promise<string>;
  screenshot(): Promise<{ name: string; size: number; file: FileRef }>;
  pdf(): Promise<{ name: string; size: number; file: FileRef }>;
  upload(target: Target, path: string): Promise<void>;
  download(target: Target): Promise<{ name: string; size: number; file: FileRef }>;
  keep(): Promise<string>;
  close(): Promise<void>;
  handTo(need: string, options: { doing: string }): Promise<void>;
}
export interface BrowserHandle {
  open(options: { profile?: string; account?: string | [account: string, key: string] }): Promise<Visit>;
  resume(handle: string): Promise<Visit>;
  deleteProfile(key: string): Promise<void>;
}
export type NeedHandle<N> = N extends AgentNeed ? AgentHandle : N extends ChannelNeed ? ChannelHandle : N extends PersonNeed ? PersonHandle : N extends BrowserNeed ? BrowserHandle : N extends DirectoryNeed ? DirectoryHandle : FolderHandle;

// ---- Accounts
/** A secret's Stand-in: it can be sent to the account's hosts and never read. */
export type StandIn = string & { readonly __standIn?: true };
export interface CertificateHandle { sign(bytes: Uint8Array, scheme: "rsa-pkcs1-sha256" | "rsa-pss-sha256" | "rsa-pkcs1-sha1" | "ecdsa-sha256"): Promise<Uint8Array>; read(): Promise<{ certificate: string; chain: string[] }> }
export type SecretField<R extends boolean> = { field: "secret"; readable: R };
export type PlainField = { field: "plain" };
export type CertificateField = { field: "certificate" };
export type Fields = { [name: string]: SecretField<boolean> | PlainField | CertificateField };
export type FieldValues<F> = { [K in keyof F]: F[K] extends CertificateField ? CertificateHandle : F[K] extends SecretField<false> ? StandIn : string };
export type Auth<F> = { auth: "secrets" | "oauth2" | "held"; fields: F };
export declare function secrets<F extends Fields>(fields: F): Auth<F>;
export declare function secret(options?: { label?: string; readable?: false }): SecretField<false>;
export declare function secret(options: { label?: string; readable: true }): SecretField<true>;
export declare function plain(options?: { label?: string }): PlainField;
export declare function certificate(options?: { label?: string }): CertificateField;
export declare function oauth2(options: { authorizationUrl: string; tokenUrl: string; scopes: string[]; discoveryUrl?: string }): Auth<{ token: SecretField<false> }>;
export declare function held(): Auth<{}>;
export type AccountState = "connected" | "replaced" | "disconnected" | "removed" | "needs_reconnect";
export type AccountDef<S extends "app" | "person", M extends boolean, F> = { scope: S; many: M; fields: F };
export type AccountOptions<C, S, M, F> = {
  scope: S;
  many?: M;
  hosts: string[];
  auth: Auth<F>;
  reconnectAt?: string;
  check?: (ctx: C, key: string) => Promise<{ as: string }>;
  onChange?: (ctx: C, change: { key: string; state: AccountState }) => Promise<void> | void;
};
export interface OneAccount<V> { get(): Promise<V>; needsReconnect(reason: string): Promise<void> }
export interface ManyAccounts<V> { get(key: string): Promise<V>; list(): Promise<{ key: string; state: AccountState }[]>; remove(key: string): Promise<void>; needsReconnect(key: string, reason: string): Promise<void> }
export interface PersonAccount<V> { get(who?: { person: string }): Promise<V>; needsReconnect(reason: string): Promise<void> }
export type AccountHandle<A> = A extends AccountDef<infer S, infer M, infer F> ? (S extends "person" ? PersonAccount<FieldValues<F>> : M extends true ? ManyAccounts<FieldValues<F>> : OneAccount<FieldValues<F>>) : never;

// ---- Tools
export type Caller = { via: "page" | "agent" | "schedule" | "webhook" | "execution" | "listener" | "event"; agent?: { id: string; name: string }; person?: { id: string; name: string; level?: "use" | "edit" | "own" } };
export type ToolOptions<C, I extends z.ZodType, O extends z.ZodType> = {
  description: string;
  title?: string;
  input: I;
  output?: O;
  approval?: "ask" | "never" | ((ctx: C, input: z.output<I>) => "approved" | "ask" | "denied" | Promise<"approved" | "ask" | "denied">);
  agents?: false;
};
/** `R` is what the handler returned; With no output declared `O` is `z.ZodType`; the forms that were turned down say `z.ZodNever`, which makes a misspelt option read as a wrong `output`. */
export type Tool<K extends "read" | "change", I, O, R> = { kind: K; input: I; output: O; returns: R };
export type AnyTool = Tool<"read" | "change", z.ZodType, z.ZodType, unknown>;
export type ToolTree = { [name: string]: AnyTool | ToolTree };
/** What a handler must return: what its output takes, or anything where none is declared. */
export type Returns<O extends z.ZodType> = [O] extends [z.ZodNever] ? unknown : z.input<O>;

/** What JSON makes of a value: what a page or another tool really gets. */
export type Wire<T> = T extends { toJSON(): infer J } ? J
  : T extends string | number | boolean | null | undefined ? T
  : T extends bigint | symbol | ((...a: never[]) => unknown) ? never
  : T extends readonly unknown[] ? { [K in keyof T]: Wire<T[K]> }
  : T extends object ? { [K in keyof T]: Wire<T[K]> }
  : T;
export type AnswerOf<T> = T extends Tool<infer _K, infer _I, infer O, infer R> ? ([O] extends [z.ZodNever] ? Wire<Awaited<R>> : Wire<z.output<O>>) : never;
export type InputArgs<I> = {} extends I ? [input?: I] : [input: I];
export type ToolCalls<T> = { [K in keyof T]: T[K] extends Tool<infer _K, infer I extends z.ZodType, infer _O, infer _R> ? (...args: InputArgs<z.input<I>>) => Promise<AnswerOf<T[K]>> : ToolCalls<T[K]> };

// ---- Durable functions
export type StartOptions = { key: string; title?: string; link?: string };
export type ExecutionState = "running" | "sleeping" | "waiting" | "halted" | "done" | "cancelled";
export type Execution = { id: string; key: string; state: ExecutionState; result: unknown };
export interface DurableHandle<I> {
  start(input: I, options: StartOptions): Promise<{ id: string; started: boolean }>;
  startMany(list: (StartOptions & { input: I })[]): Promise<{ id: string; started: boolean }[]>;
  send(to: { key: string } | { id: string }, event: string, data?: unknown): Promise<void>;
  list(options?: { state?: ExecutionState; limit?: number; cursor?: string }): Promise<{ executions: Execution[]; cursor: string | null }>;
  get(id: string): Promise<Execution | null>;
  retry(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
}
export type StepOptions = { retries?: { limit: number; delay?: Duration; backoff?: "constant" | "linear" | "exponential" }; timeout?: Duration };
export type StepCtx<D extends Shape> = Ctx<D> & { step: { name: string; key: string; attempt: number }; execution: { describe(what: { title?: string; link?: string }): Promise<void> } };
export interface Step<D extends Shape> {
  do<T>(name: string, run: (ctx: StepCtx<D>) => Promise<T> | T): Promise<T>;
  do<T>(name: string, options: StepOptions, run: (ctx: StepCtx<D>) => Promise<T> | T): Promise<T>;
  sleep(name: string, duration: Duration): Promise<void>;
  sleepUntil(name: string, date: Date | string): Promise<void>;
  waitFor<A>(what: Assignment<A>, options?: { timeout?: Duration }): Promise<Outcome<A> | null>;
  waitFor(event: string, options?: { timeout?: Duration }): Promise<unknown>;
}
export type DurableOptions<D extends Shape, I extends z.ZodType> = {
  input: I;
  atOnce?: { total?: number; per?: (input: z.output<I>) => string };
  moves?: boolean;
  cleanup?: (ctx: Ctx<D>, input: z.output<I>) => Promise<void> | void;
};
export type DurableDef<I> = { durable: true; input: I };

// ---- Schedules, webhooks, Listeners
export type ScheduleOptions = { cron: string; timezone: string } | { every: Duration };
export type Firing = { slot: string; missed: number };
export type ScheduleDef = { schedule: true };
export type Signature = { signature: string };
export declare function hmac(options: { header: string; prefix?: string; secret: string }): Signature;
export declare function standardWebhooks(options: { secret: { generated: true } | string }): Signature;
export declare function none(): Signature;
export declare function generated(): { generated: true };
export type WebhookCall = { method: string; path: string; query: { [name: string]: string | undefined }; headers: { [name: string]: string | undefined }; body: Uint8Array; receivedAt: string; deliveryId: string | null; json(): unknown };
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type WebhookOptions<D extends Shape> = {
  methods: Method[];
  signature: Signature;
  deliveryId?: { header: string };
  maxBody?: `${number} ${"KiB" | "MiB"}`;
  respond?: { [M in Method]?: (ctx: Ctx<D>, call: WebhookCall) => Promise<{ status: number; headers?: Record<string, string>; body?: string }> };
  handle: (ctx: Ctx<D>, call: WebhookCall) => Promise<void> | void;
};
export type WebhookDef = { webhook: true };
export interface WebhookHandle { url(path?: string): Promise<string> }
export type ListenerRun = { key: string; reason: string; attempt: number; signal: AbortSignal; status(text: string): void; stop(reason: string): void; /** What another call sent with `ctx.listeners.<name>.send`: `unknown` until it is checked. */ onMessage(handler: (message: unknown) => unknown): void };
export type ListenerDef<K extends boolean> = { listener: true; keyed: K };
export type ListenerHandle<L> = L extends ListenerDef<true>
  ? { start(key: string): Promise<void>; stop(key: string): Promise<void>; send(key: string, message: unknown): Promise<unknown> }
  : { start(): Promise<void>; stop(): Promise<void>; send(message: unknown): Promise<unknown> };

// ---- ctx
/** A row whose columns nobody named: `ctx.sql.exec<{ id: string }>("select id …")` names them. */
export interface UntypedRow { [column: string]: unknown }
export interface Sql {
  /** One statement. Name the columns' types as the type argument; without it every column is `unknown`. */
  exec<R extends object = UntypedRow>(query: string, ...params: unknown[]): Promise<{ rows: R[]; count: number }>;
  /** All or nothing, at most 50. */
  batch(statements: [query: string, ...params: unknown[]][]): Promise<{ rows: UntypedRow[]; count: number }[]>;
}
export interface AppSocket { readonly protocol: string; send(data: string | Uint8Array): void; close(code?: number, reason?: string): void; onmessage: ((event: { data: string | ArrayBuffer }) => void) | null; onclose: ((event: { code: number; reason: string }) => void) | null }
export interface Workspace { search(text: string): Promise<{ kind: string; id: string; title: string }[]>; people(): Promise<{ id: string; name: string }[]>; canSee(personId: string, thing: { kind: string; id: string }): Promise<boolean>; lent(personId: string): Promise<boolean>; as(personId: string): Pick<Workspace, "search" | "people"> }
export interface AppFiles { write(path: string, body: string | Uint8Array | ReadableStream): Promise<FileRef>; read(path: string): Promise<{ bytes(): Promise<Uint8Array>; text(): Promise<string> }>; stat(path: string): Promise<FileRef | null>; list(prefix: string): Promise<{ files: FileRef[]; cursor: string | null }>; delete(path: string): Promise<void>; move(from: string, to: string): Promise<void> }
export interface Ctx<D extends Shape = Declared> {
  readonly needs: D["needs"];
  readonly accounts: D["accounts"];
  readonly listeners: D["listeners"];
  readonly durable: D["durable"];
  readonly webhooks: D["webhooks"];
  /** The app's own tools, run in the same call as the same caller. */
  readonly tools: D["tools"];
  readonly caller: Caller;
  readonly signal: AbortSignal;
  readonly sql: Sql;
  readonly files: AppFiles;
  readonly workspace: Workspace;
  readonly notifications: { raise(n: { key: string; to: "audience" | { person: string }; title: string; line?: string; link?: string; waits?: boolean }): Promise<void>; resolve(key: string): Promise<void> };
  openSocket(url: string, options?: { headers?: Record<string, string>; protocols?: string[] }): Promise<AppSocket>;
}

// ---- the rest of a definition
export type Host = string | { host: string; postReads?: boolean } | { publicWeb: true };
export declare function publicWeb(): { publicWeb: true };
export type Message = { id: string; need: string; channel: string; thread: string | null; author: { kind: "person" | "agent" | "app"; id: string; name: string }; text: string; replyTo: string | null; at: string; attachments: FileRef[]; change?: "edited" | "deleted"; gap?: boolean };
export type On<D extends Shape> = { message?: (ctx: Ctx<D>, message: Message) => Promise<void> | void; takenBack?: (ctx: Ctx<D>, what: { need: string } | { person: string }) => Promise<void> | void };
export type Words = { name: string; description: string; language: string; mark?: { color: "teal" | "blue" | "red" | "amber" | "green" | "violet" } };
export declare class AppError extends Error { constructor(code: string, message: string); readonly code: string }
export declare class PlatformError extends Error { readonly code: string; readonly what?: string; readonly reason?: string; readonly retryable: boolean }
