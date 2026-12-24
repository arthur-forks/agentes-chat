/**
 * What an app's code asks of outside services (ADR 0408 §4): the one way out of the App sandbox. Each request is held to
 * the hosts a person approved, to what the call may do and to the app's limits, and goes through the server's own guard
 * for addresses (`publicHttpsFetch`). Bodies are passed on as they come, both ways: none is held here.
 */
import type { request as httpsRequest } from "node:https";
import {
  APP_OUTSIDE_CALL_DAYS,
  APP_OUTSIDE_CALLS,
  APP_REACH_LOOK_MS,
  APP_REQUEST_BYTES,
  APP_REQUESTS_A_MINUTE,
  APP_REQUESTS_OPEN,
  type AppFailure,
  AppUnanswered,
  hostOf,
  OutboundAddressError,
  type RateLimiter,
  retryInSeconds,
} from "@agenteschat/adapters";
import { and, type Database, desc, eq, lt, lte, schema, sql } from "@agenteschat/db";
import { publicHttpsFetch, type ResolveAddresses } from "../net-guard";
import type { AppRef } from "./database";
import { refusal } from "./database/answers";
import { type AppHost, approvedHosts, letOut } from "./hosts";

const { workspaceAppOutsideCalls: outsideCalls } = schema;

/** What says which requests a call of an app may make. */
export interface OutsideAsking {
  /** The hosts the Version that runs declares. */
  hosts: readonly AppHost[];
  /** Nothing it asks for may change anything. */
  readOnly: boolean;
  step?: { step: string };
}

export interface AppOutbound {
  /** Answers one request of an app's code, or throws an `AppRefusal`, or `AppUnanswered` where the service gave nothing. */
  answer(app: AppRef, asking: OutsideAsking, request: Request): Promise<Response>;
  /** Forgets what is too old of what was written down. */
  sweep(): Promise<void>;
  /** Once everything so far is written down. */
  settled(): Promise<void>;
}

export interface AppOutboundDeps {
  db: Database;
  rateLimiter: RateLimiter;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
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

/** A request that is out, from when it is sent until its answer was passed on. */
interface Open {
  /** Whether what is approved by now would still let it out. */
  mayGo: (approved: readonly AppHost[]) => boolean;
  cut: () => void;
}

/** So many of one app are written down before its oldest go. */
const PRUNE_EVERY = 500;

export function createAppOutbound(deps: AppOutboundDeps): AppOutbound {
  const { db, rateLimiter, log } = deps;
  const guards = {
    approved: publicHttpsFetch({ resolve: deps.resolve, request: deps.request }),
    // What reaches anywhere reaches nothing of the operator's own network, whatever `OUTBOUND_ALLOW_*` opens.
    anySite: publicHttpsFetch({ resolve: deps.resolve, request: deps.request, internet: true }),
  };
  /** What is out now, by app. */
  const open = new Map<string, Set<Open>>();
  const writing = new Set<Promise<unknown>>();
  const written = new Map<string, number>();

  /** Cuts what is out to a host that a person took back, in whichever process that was. */
  let looking: ReturnType<typeof setInterval> | undefined;
  async function look() {
    for (const [appId, all] of open) {
      const approved = await approvedHosts(db, appId);
      for (const one of all) if (!one.mayGo(approved)) one.cut();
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
    const { appId } = row;
    const count = (written.get(appId) ?? 0) + 1;
    written.set(appId, count % PRUNE_EVERY);
    const done = (async () => {
      await db.insert(outsideCalls).values(row);
      if (count >= PRUNE_EVERY) await prune(appId);
    })()
      // The app may have been deleted meanwhile, and its answer is no worse for a line that is missing.
      .catch((error: unknown) =>
        log?.warn("an app's outside call wasn't written down", { appId, error: String(error) }),
      )
      .finally(() => writing.delete(done));
    writing.add(done);
  }
  const prune = (appId: string) =>
    db
      .delete(outsideCalls)
      .where(
        and(
          eq(outsideCalls.appId, appId),
          lte(
            outsideCalls.id,
            db
              .select({ id: outsideCalls.id })
              .from(outsideCalls)
              .where(eq(outsideCalls.appId, appId))
              .orderBy(desc(outsideCalls.id))
              .offset(APP_OUTSIDE_CALLS)
              .limit(1),
          ),
        ),
      );

  async function answer(app: AppRef, asking: OutsideAsking, request: Request): Promise<Response> {
    const rule = { limit: APP_REQUESTS_A_MINUTE, windowMs: 60_000 };
    const { allowed, resetAt } = await rateLimiter.consume(`workspace-app-out:${app.id}`, rule);
    // Not written down, as nothing past it is: an app that goes on asking would write without end.
    if (!allowed) throw refusal("rate_limited", { retryable: true, seconds: retryInSeconds(resetAt) });

    const url = new URL(request.url);
    const host = hostOf(url);
    const began = performance.now();
    let [sent, received] = [0, 0];
    const note = (how: { status?: number; error?: string }) =>
      writeDown({
        orgId: app.orgId,
        appId: app.id,
        stepId: asking.step?.step ?? null,
        host,
        method: METHODS.has(request.method) ? request.method : "other",
        sentBytes: sent,
        receivedBytes: received,
        ms: Math.round(performance.now() - began),
        ...how,
      });
    const refused = (code: string, more: Partial<AppFailure> = {}) => {
      note({ error: code });
      return refusal(code, more);
    };
    const notApproved = (reason?: string) => refused("host_not_approved", { what: host, reason });

    if (url.protocol !== "https:") throw notApproved("not_https");
    // No `fetch` takes them, and an address is written down where a header isn't.
    if (url.username || url.password) {
      note({ error: "ERR_INVALID_URL" });
      throw new AppUnanswered("ERR_INVALID_URL");
    }
    const mayGo = (approved: readonly AppHost[]) => letOut(url, asking.hosts, approved);
    const may = mayGo(asking.hosts) && mayGo(await approvedHosts(db, app.id));
    if (!may) throw notApproved();
    if (asking.readOnly && !READS.has(request.method) && !(request.method === "POST" && may.postReads))
      throw refused("read_only", { what: host });
    if ((open.get(app.id)?.size ?? 0) >= APP_REQUESTS_OPEN)
      throw refused("limit_reached", { what: "requests_open", retryable: true });
    const tooLarge = () => refused("message_too_large", { what: host });
    if (Number(request.headers.get("content-length") ?? 0) > APP_REQUEST_BYTES) throw tooLarge();

    const cut = new AbortController();
    let [wasCut, isTooLarge, isOver] = [false, false, false];
    const away = comeOut(app.id, {
      mayGo: (approved) => mayGo(approved) !== null,
      cut: () => {
        wasCut = true;
        cut.abort(refusal("host_not_approved", { what: host }));
      },
    });
    const over = () => {
      if (isOver) return false;
      isOver = true;
      away();
      return true;
    };
    const signal = AbortSignal.any([request.signal, cut.signal]);
    const body =
      request.body &&
      passing(
        request.body as ReadableStream<Uint8Array>,
        (bytes) => {
          if (sent + bytes > APP_REQUEST_BYTES) {
            isTooLarge = true;
            throw new Error("The request is too large");
          }
          sent += bytes;
        },
        () => {},
      );
    let answered: Response;
    try {
      answered = await (may.anySite ? guards.anySite : guards.approved)(url, {
        method: request.method,
        headers: withoutConnection(request.headers),
        body,
        redirect: "manual",
        signal,
      });
    } catch (error) {
      over();
      if (error instanceof OutboundAddressError) throw notApproved("private");
      if (isTooLarge) throw tooLarge();
      if (wasCut) throw notApproved();
      const code = request.signal.aborted ? "ABORT_ERR" : systemCode(error);
      note({ error: code });
      throw new AppUnanswered(code);
    }
    const { status, statusText } = answered;
    // Code that leaves an answer unread, and a call that ends before it was all there, are no fault of the service.
    const ended = (error?: unknown) => {
      if (!over()) return;
      if (wasCut) note({ status, error: "host_not_approved" });
      else note({ status, ...(error === undefined ? {} : { error: systemCode(error) }) });
    };
    if (answered.body) signal.addEventListener("abort", () => ended(), { once: true });
    else ended();
    const count = (bytes: number) => {
      received += bytes;
    };
    const passed = answered.body && passing(answered.body, count, ended);
    return new Response(passed, { status, statusText, headers: withoutConnection(answered.headers) });
  }

  return {
    answer,
    async sweep() {
      const days = sql`now() - ${APP_OUTSIDE_CALL_DAYS} * interval '1 day'`;
      await db.delete(outsideCalls).where(lt(outsideCalls.at, days));
    },
    async settled() {
      while (writing.size > 0) await Promise.all(writing);
    },
  };
}
