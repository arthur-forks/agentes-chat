/**
 * What an app's code asks of outside services (ADR 0408 §4): the one way out of the App sandbox. Each request is held to
 * the hosts a person approved, to what the call may do and to the app's limits, and goes through the server's own guard
 * for addresses (`publicHttpsFetch`). Toward an account's hosts its secrets take the place of their Stand-ins here, after
 * every other check, and are taken out of the answer (ADR 0408 §3). Bodies are passed on as they come, both ways: none is
 * held here but a text that Stand-ins may be in.
 */
import type { IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  APP_OUTSIDE_CALL_DAYS,
  APP_OUTSIDE_CALLS,
  APP_REACH_LOOK_MS,
  APP_REQUEST_BYTES,
  APP_REQUESTS_A_MINUTE,
  APP_REQUESTS_OPEN,
  APP_SWAPPED_BYTES,
  type AppCallKind,
  type AppFailure,
  AppRefusal,
  AppSocketAnswer,
  AppUnanswered,
  hostOf,
  OutboundAddressError,
  type RateLimiter,
  retryInSeconds,
} from "@agenteschat/adapters";
import {
  and,
  count,
  type Database,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  schema,
  sql,
} from "@agenteschat/db";
import { publicHttpsFetch, type ResolveAddresses } from "../net-guard";
import {
  type ApprovedReach,
  accountsToward,
  approvedReach,
  declaredAccounts,
  declaredToward,
  everyHost,
} from "./accounts/approved";
import { shownAs } from "./accounts/certificates";
import { agreesTo, isLentNowSql, notLent, presentIn } from "./accounts/own";
import type { AccountsAsking, AppAccounts, Handed, OpenAccount, OpenField } from "./accounts/service";
import {
  basicPair,
  createByteMask,
  createSwap,
  type HeldValue,
  isReadAsText,
  type Masked,
  maskedOf,
  maskHeaders,
  maskText,
  standInsIn,
} from "./accounts/stand-ins";
import { SAID_OUTSIDE } from "./accounts/state";
import { refusal } from "./database/answers";
import { type AppRef, appItself } from "./database/records";
import { type AppHost, letOut } from "./hosts";
import { isDue } from "./sign-in/renew";
import { ServiceAway } from "./sign-in/wire";
import { type AppSockets, type AppSocketsDeps, createAppSockets } from "./sockets";
import type { AppMeter } from "./usage/meter";

const {
  workspaceAppAccounts,
  workspaceAppExecutions: executions,
  workspaceAppExecutionSteps: steps,
  workspaceAppOutsideCalls: outsideCalls,
} = schema;

/** What says which requests a call of an app may make. */
export interface OutsideAsking extends AccountsAsking {
  /** The hosts the Version that runs declares. */
  hosts: readonly AppHost[];
  /** Nothing it asks for may change anything. */
  readOnly: boolean;
  /** Its body is a file of the app's: a Stand-in in there is what the file says, and goes as it is. */
  isBodyAFile?: boolean;
  step?: { step: string };
  /** What of the app's code runs, which what it leaves open is written down with. */
  called: { kind: AppCallKind; name: string };
}

export interface AppOutbound {
  /** Answers one request of an app's code, or throws an `AppRefusal`, or `AppUnanswered` where the service gave nothing. */
  answer(app: AppRef, asking: OutsideAsking, request: Request): Promise<Response>;
  /** Forgets what is too old, or too much, of what was written down. */
  sweep(): Promise<void>;
  /** Once everything so far is written down. */
  settled(): Promise<void>;
  /** The WebSockets it opened (ADR 0408 §9). */
  sockets: Omit<AppSockets, "connect">;
}

export interface AppOutboundDeps extends Pick<AppSocketsDeps, "limits" | "reach" | "ca"> {
  db: Database;
  rateLimiter: RateLimiter;
  /** Null, or left out: this server keeps no App accounts, and every request goes out without one. */
  accounts?: Pick<AppAccounts, "open" | "noteUse" | "renew"> | null;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  /** Counts the requests that went out. */
  meter?: Pick<AppMeter, "count">;
  /** For tests: the DNS and `node:https`' `request`. */
  resolve?: ResolveAddresses;
  request?: typeof httpsRequest;
}

/** About one connection of two, and never the message's own: RFC 9110 §7.6.1, and `host`, which the address says. */
const OF_THE_CONNECTION = [
  "connection",
  "expect",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];
function withoutConnection(given: Headers): Headers {
  const headers = new Headers(given);
  // It may name others.
  const named = (given.get("connection") ?? "").split(",").map((name) => name.trim().toLowerCase());
  for (const name of [...OF_THE_CONNECTION, ...named]) if (/^[\w-]+$/.test(name)) headers.delete(name);
  return headers;
}

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const READS = new Set(["GET", "HEAD"]);

/** The system's code for why nothing came, as Node's `fetch` has it in `cause`. Bun has names of its own for some. */
const SYSTEM_CODES: Record<string, string> = {
  ConnectionRefused: "ECONNREFUSED",
  ConnectionClosed: "ECONNRESET",
  FailedToOpenSocket: "ECONNREFUSED",
  Timeout: "ETIMEDOUT",
};
function systemCode(error: unknown): string {
  for (let one = error, deep = 0; one instanceof Error && deep < 5; one = one.cause, deep++) {
    const { code } = one as { code?: unknown };
    if (typeof code !== "string") continue;
    if (Object.hasOwn(SYSTEM_CODES, code)) return SYSTEM_CODES[code] as string;
    if (/^[A-Z][A-Z0-9_]{2,60}$/.test(code)) return code;
  }
  return "ECONNRESET";
}

/** `body` as it comes, each piece shown to `piece`, which may throw to end it. `over`: with an error where it broke off. */
function passing(
  body: ReadableStream<Uint8Array>,
  piece: (bytes: number) => void,
  over: (error?: unknown) => void,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream(
    {
      async pull(stream) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            over();
            stream.close();
            return;
          }
          piece(value.byteLength);
          stream.enqueue(value);
        } catch (error) {
          over(error);
          stream.error(error);
          reader.cancel(error).catch(() => {});
        }
      },
      cancel(reason) {
        over();
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
}

/** What a person approved of an app, as it is now, and how the accounts whose secrets are out stand. */
interface ReachNow extends ApprovedReach {
  connected: {
    id: string;
    broken: string | null;
    /** Of a person's own: how they lend it, and whether the app may be lent it now. */
    away: boolean;
    agreedHosts: string[];
    isLent: boolean;
  }[];
}

/** A request that is out, from when it is sent until its answer was passed on, or a socket for as long as it is open. */
interface Open {
  isSocket: boolean;
  /** Why it wouldn't be let out any more. Null: it still would. */
  refused: (now: ReachNow) => AppFailure | null;
  /** The accounts whose secrets are out with it, by id. */
  carries: () => string[];
  cut: (why: AppFailure) => void;
}

/** The beginning of a body, up to `most` bytes and the piece that passes them, and what is left of it. Null: nothing is. */
async function begin(body: ReadableStream<Uint8Array>, most: number) {
  const reader = body.getReader();
  const pieces: Uint8Array[] = [];
  for (let size = 0; size <= most; ) {
    const { done, value } = await reader.read();
    if (done) return { whole: Buffer.concat(pieces), rest: null };
    pieces.push(value);
    size += value.byteLength;
  }
  const rest = new ReadableStream<Uint8Array>({
    async pull(stream) {
      const next = pieces.shift() ?? (await reader.read()).value;
      if (next) stream.enqueue(next);
      else stream.close();
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return { whole: null, rest };
}

/** The codings an answer may come in that are opened here, to look for a secret in it. */
const CODINGS: Record<string, Bun.CompressionFormat> = {
  gzip: "gzip",
  "x-gzip": "gzip",
  deflate: "deflate",
  br: "brotli",
};
const ACCEPTED = "gzip, deflate, br";

/** An answer without the secrets that went toward it, in its headers and in what of it is text. */
function withoutSecrets(answered: Response, body: ReadableStream<Uint8Array> | null, masked: readonly Masked[]) {
  const headers = maskHeaders(answered.headers, masked);
  const codings = (headers.get("content-encoding") ?? "")
    .split(",")
    .map((one) => one.trim().toLowerCase())
    .filter((one) => one && one !== "identity");
  const isText = !headers.has("content-type") || isReadAsText(headers);
  const isOpened = codings.every((one) => Object.hasOwn(CODINGS, one));
  if (!body || !isText || !isOpened) return { headers, body };
  headers.delete("content-length");
  headers.delete("content-encoding");
  let text: ReadableStream<Uint8Array> = body;
  for (const coding of codings.reverse())
    text = text.pipeThrough(
      new DecompressionStream(CODINGS[coding] as Bun.CompressionFormat) as unknown as ReadableWritablePair<
        Uint8Array,
        Uint8Array
      >,
    );
  const mask = createByteMask(masked);
  const put = (stream: TransformStreamDefaultController<Uint8Array>, piece: Uint8Array) => {
    if (piece.byteLength > 0) stream.enqueue(piece);
  };
  return {
    headers,
    body: text.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform: (piece, stream) => put(stream, mask.pass(piece)),
        flush: (stream) => put(stream, mask.end()),
      }),
    ),
  };
}

interface Outgoing {
  url: URL;
  headers: Headers;
  body: ReadableStream<Uint8Array> | Uint8Array | null;
}

/** A request toward an account's hosts: a body that Stand-ins may be in is read whole, however long its app writes it. */
async function readOut(url: URL, request: Request, isBodyAFile = false): Promise<Outgoing> {
  const headers = withoutConnection(request.headers);
  const body = request.body as ReadableStream<Uint8Array> | null;
  const isShort = Number(headers.get("content-length") ?? 0) <= APP_SWAPPED_BYTES;
  if (!body || isBodyAFile || !isReadAsText(headers) || !isShort) return { url, headers, body };
  const { whole, rest } = await begin(body, APP_SWAPPED_BYTES);
  if (whole) headers.delete("content-length");
  return { url, headers, body: whole ?? rest };
}

/** Whatever of a request may hold a Stand-in, as text. */
function textsOf({ url, headers, body }: Outgoing): string[] {
  const texts = [url.href, ...[...headers].flatMap(([, value]) => [value, basicPair(value)])];
  if (body instanceof Uint8Array) texts.push(Buffer.from(body).toString("latin1"));
  return texts;
}
/** The accounts whose Stand-in a request holds. */
function heldIn<T extends Pick<OpenAccount, "standIns">>(going: Outgoing, accounts: readonly T[]): T[] {
  if (accounts.length === 0) return [];
  const texts = textsOf(going);
  return accounts.filter((one) => one.standIns.some((standIn) => texts.some((text) => text.includes(standIn))));
}

const hasCertificate = ({ accounts }: Pick<AccountsAsking, "accounts">, name: string) =>
  Object.values(accounts[name]?.fields ?? {}).some(({ field }) => field === "certificate");

const isIn = (all: readonly { id: string | null }[], id: string | null) => all.some((one) => one.id === id);
/**
 * Whose certificate a request toward its account's hosts is made with (ADR 0408 §5), of the accounts that hold one: the
 * one it holds a Stand-in of, else the one its code got in the call, else the only one there is. `several`: which of them
 * is anybody's guess, and nobody's is shown. `gone`: the code got it, and may not use it any more.
 */
function presenting(
  going: Outgoing,
  asking: Pick<AccountsAsking, "accounts" | "trying">,
  accounts: readonly OpenAccount[],
  handed: readonly (Handed & { id: string })[],
): { kind: "shown"; account: OpenAccount } | { kind: "gone"; account: Handed } | { kind: "several" } | null {
  const having = accounts.filter(({ name }) => hasCertificate(asking, name));
  const tried = having.find(({ id }) => id === null);
  if (tried) return { kind: "shown", account: tried };
  const named = heldIn(going, having);
  const got = handed.filter(({ name }) => hasCertificate(asking, name));
  const [first, second] = named.length > 0 ? named : having.filter(({ id }) => got.length === 0 || isIn(got, id));
  const [gone] = named.length > 0 ? [] : got.filter(({ id }) => !isIn(having, id));
  if (second || (first && gone)) return { kind: "several" };
  if (first) return { kind: "shown", account: first };
  return gone ? { kind: "gone", account: gone } : null;
}

/**
 * A request with the accounts' secrets in it, and what to take out of its answer. `broken`: it holds a dead one's Stand-in.
 * Nothing is waited for between the look at the accounts and what goes out of them.
 */
function withSecrets(
  going: Outgoing,
  accounts: readonly OpenAccount[],
): { broken: OpenAccount } | (Outgoing & { masked: Masked[]; used: ReadonlySet<HeldValue>; carried: OpenAccount[] }) {
  const { url: asked, headers, body: given } = going;
  const broken = heldIn(going, accounts).find((one) => one.broken);
  if (broken) return { broken };
  const held = accounts.flatMap(({ values }) => values.filter(({ kind }) => kind === "hidden"));
  const swap = createSwap(held);
  const url = swap.url(asked);
  let made: Masked[];
  try {
    made = swap.headers(headers);
  } catch {
    throw Object.assign(new Error("a header can't hold the account's value"), { code: "ERR_INVALID_CHAR" });
  }
  const body = given instanceof Uint8Array ? swap.body(given, headers) : given;
  const carried = accounts.filter(({ values }) => values.some((value) => swap.used.has(value)));
  // What comes back is opened to look for them, in a coding that opens here.
  if (held.length > 0 && headers.get("accept-encoding") !== "identity") headers.set("accept-encoding", ACCEPTED);
  return { url, headers, body, masked: [...made, ...maskedOf(held)], used: swap.used, carried };
}

/** What a request waits for, for as long as anybody waits for the request. */
function orAborted(done: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    if (signal.aborted) return aborted();
    signal.addEventListener("abort", aborted, { once: true });
    done.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  });
}

export function createAppOutbound(deps: AppOutboundDeps): AppOutbound {
  const { db, rateLimiter, log } = deps;
  const sockets = createAppSockets(deps);
  const guards = {
    approved: publicHttpsFetch({ resolve: deps.resolve, request: deps.request }),
    // What reaches anywhere reaches nothing of the operator's own network, whatever `OUTBOUND_ALLOW_*` opens.
    anySite: publicHttpsFetch({ resolve: deps.resolve, request: deps.request, internet: true }),
  };
  /**
   * The same guard for a request that shows a certificate, on a connection of its own: none that another request opened, as
   * somebody else or as nobody, is used again, nor is this one.
   */
  const guardShowing = (shown: { key: string; cert: string }, internet: boolean) => {
    const send = deps.request ?? httpsRequest;
    const request = ((options: object, answered: (response: IncomingMessage) => void) =>
      send({ ...options, ...shown, agent: false }, answered)) as typeof httpsRequest;
    return publicHttpsFetch({ resolve: deps.resolve, request, internet });
  };
  /** What is out now, by app. */
  const open = new Map<string, Set<Open>>();
  const writing = new Set<Promise<unknown>>();

  /** Cuts what is out to a host, or with an account, that a person took back, in whichever process that was. */
  let looking: ReturnType<typeof setInterval> | undefined;
  async function look() {
    for (const [appId, all] of open) {
      const carried = [...new Set([...all].flatMap((one) => one.carries()))];
      const { id, broken, away, agreedHosts } = workspaceAppAccounts;
      const [reach, connected] = await Promise.all([
        approvedReach(db, appId),
        carried.length > 0
          ? db
              .select({ id, broken, away, agreedHosts, isLent: isLentNowSql })
              .from(workspaceAppAccounts)
              .where(inArray(id, carried))
          : [],
      ]);
      for (const one of all) {
        const why = one.refused({ ...reach, connected });
        if (why) one.cut(why);
      }
    }
  }
  function comeOut(appId: string, one: Open) {
    const all = open.get(appId) ?? new Set();
    open.set(appId, all.add(one));
    looking ??= setInterval(() => void look().catch(() => {}), APP_REACH_LOOK_MS);
    looking.unref?.();
    return () => {
      all.delete(one);
      if (all.size === 0 && open.get(appId) === all) open.delete(appId);
      if (open.size > 0) return;
      clearInterval(looking);
      looking = undefined;
    };
  }

  function writeDown(row: typeof outsideCalls.$inferInsert) {
    const done = (async () => void (await db.insert(outsideCalls).values(row)))()
      // The app may have been deleted meanwhile, and its answer is no worse for a line that is missing.
      .catch((error: unknown) =>
        log?.warn("an app's outside call wasn't written down", { appId: row.appId, error: String(error) }),
      )
      .finally(() => writing.delete(done));
    writing.add(done);
  }

  async function answer(app: AppRef, asking: OutsideAsking, request: Request): Promise<Response> {
    // A test's calls are real (ADR 0412 §6): what lets them out, and what they count against, is the app's.
    const itself = appItself(app);
    const rule = { limit: APP_REQUESTS_A_MINUTE, windowMs: 60_000 };
    const { allowed, resetAt } = await rateLimiter.consume(`workspace-app-out:${itself.id}`, rule);
    // Not written down, as nothing past it is: an app that goes on asking would write without end.
    if (!allowed) throw refusal("rate_limited", { retryable: true, seconds: retryInSeconds(resetAt) });

    const url = new URL(request.url);
    const host = hostOf(url);
    const isSocket = request.headers.get("upgrade")?.toLowerCase() === "websocket";
    const began = performance.now();
    let [sent, received] = [0, 0];
    const note = (how: { status?: number; error?: string }) =>
      writeDown({
        orgId: app.orgId,
        appId: app.id,
        stepId: asking.step?.step ?? null,
        testRunId: app.test?.run ?? null,
        host,
        method: isSocket ? "WebSocket" : METHODS.has(request.method) ? request.method : "other",
        sentBytes: sent,
        receivedBytes: received,
        ms: Math.round(performance.now() - began),
        ...how,
      });
    let isNoted = false;
    const refused = (code: string, more: Partial<AppFailure> = {}) => {
      isNoted = true;
      note({ error: code });
      return refusal(code, more);
    };
    const hostRefused = (reason?: string) => refused("host_not_approved", { what: host, reason });

    if (url.protocol !== "https:") throw hostRefused("not_https");
    // No `fetch` takes them, and an address is written down where a header isn't.
    if (url.username || url.password) {
      note({ error: "ERR_INVALID_URL" });
      throw new AppUnanswered("ERR_INVALID_URL");
    }
    const declared = declaredAccounts(asking);
    const mayGo = (reach: ApprovedReach) =>
      letOut(url, everyHost({ hosts: asking.hosts, accounts: declared }), everyHost(reach));
    const reach = await approvedReach(db, itself.id);
    let may = mayGo(reach);
    if (!may) throw hostRefused();
    // What a socket will say isn't known as it opens: a read opens one where it may also `POST`.
    const isRead = READS.has(request.method) && !isSocket;
    if (asking.readOnly && !isRead && !((request.method === "POST" || isSocket) && may.postReads))
      throw refused("read_only", { what: host });
    const requests = [...(open.get(itself.id) ?? [])].filter((one) => !one.isSocket);
    if (!isSocket && requests.length >= APP_REQUESTS_OPEN)
      throw refused("limit_reached", { what: "requests_open", retryable: true });
    const tooLarge = () => refused("message_too_large", { what: host });
    if (Number(request.headers.get("content-length") ?? 0) > APP_REQUEST_BYTES) throw tooLarge();

    const toward = ({ accounts }: ApprovedReach) =>
      accountsToward(url, declared, accounts).map(({ account }) => account);
    const handed = () => {
      const names = declaredToward(url, declared).map(({ account }) => account);
      return [...asking.handed].flatMap(([id, one]) => (names.includes(one.name) ? [{ id, ...one }] : []));
    };
    /** The accounts whose secret goes out with it. */
    let carried: OpenAccount[] = [];
    /** What the service is shown of who calls. */
    let shown: ReturnType<typeof shownAs> | undefined;
    const cut = new AbortController();
    let wasCut: AppFailure | null = null;
    let [isTooLarge, isOver] = [false, false];
    let endSocket: ((why: "host_removed" | "account_removed") => void) | undefined;
    const away = comeOut(itself.id, {
      isSocket,
      refused: (now) => {
        if (!mayGo(now)) return { code: "host_not_approved", what: host, retryable: false };
        const allowed = toward(now);
        for (const { name, id, own } of carried) {
          const still = now.connected.find((one) => one.id === id);
          const isLent =
            still?.isLent && (still.away || presentIn(asking.caller) !== null) && agreesTo(still.agreedHosts, host);
          if (own && !isLent) return notLent(name);
          if (!allowed.includes(name) || (id && !still)) return { code: "not_bound", what: name, retryable: false };
          // One the app itself calls dead, or its service: what it sent before isn't the platform's to end.
          if (still?.broken && !SAID_OUTSIDE.has(still.broken))
            return { code: "needs_reconnect", what: name, reason: still.broken, retryable: false };
        }
        return null;
      },
      carries: () => carried.flatMap(({ id }) => id ?? []),
      cut: (why) => {
        wasCut = why;
        // An account taken back takes its hosts with it: what the code is told of is what it had.
        endSocket?.(why.code === "host_not_approved" && carried.length === 0 ? "host_removed" : "account_removed");
        cut.abort(refusal(why.code, why));
      },
    });
    const over = () => {
      if (isOver) return false;
      isOver = true;
      away();
      return true;
    };
    const signal = AbortSignal.any([request.signal, cut.signal]);
    let isSent = !request.body;
    let masked: Masked[] = [];
    let answered: Response;
    try {
      let going: Outgoing = {
        url,
        headers: withoutConnection(request.headers),
        body: request.body as Outgoing["body"],
      };
      if (deps.accounts && toward(reach).length + handed().length > 0) {
        going = await readOut(url, request, asking.isBodyAFile);
        // As they are now: writing it may have taken a while, in which a person took one back.
        let now = await approvedReach(db, itself.id);
        // Of a collection, the ones it names: a Stand-in works in a later call than the one that got it.
        const of = { standIns: textsOf(going).flatMap(standInsIn) };
        let its = await deps.accounts.open(app, asking, now.accounts, toward(now), { of });
        const due = heldIn(going, its).filter(({ broken, expiresAt }) => !broken && isDue(expiresAt));
        if (due.length > 0) {
          for (const { id } of due) if (id) await orAborted(deps.accounts.renew(itself, id), signal);
          now = await approvedReach(db, itself.id);
          its = await deps.accounts.open(app, asking, now.accounts, toward(now), { of });
        }
        may = mayGo(now);
        if (!may) throw hostRefused();
        // Taken back, lent for less or disconnected since the code got it: a service is told nothing in its place.
        const [gone] = heldIn(
          going,
          handed().filter(({ standIns }) => !its.some((one) => one.standIns.some((now) => standIns.includes(now)))),
        );
        const goneRefused = ({ name, isOwn }: Handed) =>
          isOwn ? refused("not_lent", notLent(name)) : refused("not_bound", { what: name });
        if (gone) throw goneRefused(gone);
        const isAgreed = ({ own }: OpenAccount) => own === null || agreesTo(own.agreed, host);
        const kept = heldIn(going, its).find((one) => !isAgreed(one));
        if (kept) throw refused("not_lent", notLent(kept.name));
        const presented = presenting(going, asking, its, handed());
        if (presented?.kind === "several") throw refused("not_bound", { what: host, reason: "several_certificates" });
        if (presented?.kind === "gone") throw goneRefused(presented.account);
        const whose = presented?.account;
        if (whose && !isAgreed(whose)) throw refused("not_lent", notLent(whose.name));
        if (whose?.broken) throw refused("needs_reconnect", { what: whose.name, reason: whose.broken });
        const out = withSecrets(going, its.filter(isAgreed));
        if ("broken" in out)
          throw refused("needs_reconnect", { what: out.broken.name, reason: out.broken.broken ?? undefined });
        const { used } = out;
        ({ masked, carried } = out);
        if (whose) {
          shown = shownAs((whose.certificates[0] as OpenField).kept);
          if (!carried.includes(whose)) carried.push(whose);
        }
        going = out;
        const items = [...used].flatMap(({ itemId }) => itemId ?? []);
        await deps.accounts.noteUse(app, items, host);
      }
      if (isSocket) {
        const { headers } = going;
        const protocols = (headers.get("sec-websocket-protocol") ?? "").split(",").flatMap((one) => one.trim() || []);
        const opener = { ...asking.called, step: asking.step?.step };
        const dialling = { url: going.url, headers, protocols, internet: may.anySite, shown, signal };
        const joined = await sockets.connect(app, opener, dialling, (end) => {
          endSocket = end;
          return over;
        });
        deps.meter?.count(app, "outside");
        const { protocol, join, drop } = joined;
        return new AppSocketAnswer(protocol && maskText(protocol, masked), join, drop);
      }
      const isWhole = going.body instanceof Uint8Array;
      if (isWhole) [sent, isSent] = [(going.body as Uint8Array).byteLength, true];
      const body = isWhole
        ? going.body
        : going.body &&
          passing(
            going.body as ReadableStream<Uint8Array>,
            (bytes) => {
              if (sent + bytes > APP_REQUEST_BYTES) {
                isTooLarge = true;
                throw new Error("The request is too large");
              }
              sent += bytes;
            },
            () => {
              isSent = true;
            },
          );
      const guard = shown ? guardShowing(shown, may.anySite) : may.anySite ? guards.anySite : guards.approved;
      answered = await guard(going.url, {
        method: request.method,
        headers: going.headers,
        body: body as RequestInit["body"],
        redirect: "manual",
        signal,
      });
    } catch (error) {
      over();
      if (error instanceof AppRefusal) {
        const { code } = error.failure;
        if (!isSocket || isNoted) throw error;
        if (wasCut) throw refused((wasCut as AppFailure).code, wasCut);
        if (code === "handshake_failed" || code === "redirected") deps.meter?.count(app, "outside");
        throw refused(code, error.failure);
      }
      if (error instanceof OutboundAddressError) throw hostRefused("private");
      if (isTooLarge) throw tooLarge();
      if (wasCut) throw refused((wasCut as AppFailure).code, wasCut);
      // The service gave no new token, and the old one is over: to the app it is a service that can't be reached.
      const isAway = error instanceof ServiceAway;
      const code = request.signal.aborted ? "ABORT_ERR" : isAway ? "ETIMEDOUT" : systemCode(error);
      note({ error: code });
      if (!isAway) deps.meter?.count(app, "outside");
      throw new AppUnanswered(code);
    }
    deps.meter?.count(app, "outside");
    const { status } = answered;
    // Code that leaves an answer unread, and a call that ends before it was all there, are no fault of the service.
    const ended = (error?: unknown) => {
      if (!over()) return;
      // The rest of a body that the service answered without: nothing would count it, cut it or write it down any more.
      if (!isSent) cut.abort();
      if (wasCut) note({ status, error: (wasCut as AppFailure).code });
      else note({ status, ...(error === undefined ? {} : { error: systemCode(error) }) });
    };
    if (answered.body) signal.addEventListener("abort", () => ended(), { once: true });
    else ended();
    const count = (bytes: number) => {
      received += bytes;
    };
    const passed = answered.body && passing(answered.body, count, ended);
    const { headers, body } =
      masked.length > 0 ? withoutSecrets(answered, passed, masked) : { headers: answered.headers, body: passed };
    const statusText = maskText(answered.statusText, masked);
    return new Response(body, { status, statusText, headers: withoutConnection(headers) });
  }

  return {
    answer,
    sockets,
    async sweep() {
      await sockets.prune();
      const since = sql`now() - ${APP_OUTSIDE_CALL_DAYS} * interval '1 day'`;
      // A Step's stay with its execution: while it is in flight, and for as many days after (ADR 0405 §10).
      const kept = db
        .select({ one: sql`1` })
        .from(steps)
        .innerJoin(executions, eq(executions.id, steps.executionId))
        .where(and(eq(steps.id, outsideCalls.stepId), or(isNull(executions.endedAt), gte(executions.endedAt, since))));
      await db.delete(outsideCalls).where(and(lt(outsideCalls.at, since), sql`not exists (${kept})`));
      const { appId, stepId } = outsideCalls;
      const tooMany = await db
        .select({ appId, stepId })
        .from(outsideCalls)
        .groupBy(appId, stepId)
        .having(gt(count(), APP_OUTSIDE_CALLS));
      for (const one of tooMany) {
        const its = and(eq(appId, one.appId), one.stepId ? eq(stepId, one.stepId) : isNull(stepId));
        const newest = db
          .select({ id: outsideCalls.id })
          .from(outsideCalls)
          .where(its)
          .orderBy(desc(outsideCalls.id))
          .offset(APP_OUTSIDE_CALLS)
          .limit(1);
        await db.delete(outsideCalls).where(and(its, lte(outsideCalls.id, newest)));
      }
    },
    async settled() {
      while (writing.size > 0) await Promise.all(writing);
      await sockets.settled();
    },
  };
}
