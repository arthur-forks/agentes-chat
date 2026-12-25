/**
 * The public door of an app's webhooks (ADR 0406 §3, §4). What is wrong with a call is told in this order, each before
 * what costs more: its token, whether anybody listens there, the method, the size it says it has, the rates, its body, its
 * signature. Only then is a row written or any code of the app's run. Nothing of a call's path, query, headers or body is
 * answered, logged or kept, but for the kept one's own handler.
 */
import {
  APP_WEBHOOK_APP_CALLS_A_MINUTE,
  APP_WEBHOOK_BAD_SIGNATURES_A_MINUTE,
  APP_WEBHOOK_CALLS_A_MINUTE,
  APP_WEBHOOK_KEPT_BYTES,
  APP_WEBHOOK_KEPT_CALLS,
  APP_WEBHOOK_ORG_CALLS_A_MINUTE,
  APP_WEBHOOK_READING_BYTES,
  APP_WEBHOOK_READING_MS,
  APP_WEBHOOK_REPEAT_MS,
  APP_WEBHOOK_RETRY_AFTER_S,
  type AppAnswer,
  type AppCall,
  webhookBodyBytes,
} from "@agenteschat/adapters";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { and, eq, gte, isNotNull, lt, ne, rowsOf, sql, type Transaction } from "@agenteschat/db";
import { appWebhookKey, sha256 } from "../../crypto";
import { closedOrg } from "../../standing";
import { callAppWebhook } from "../call";
import type { AppRef } from "../database";
import { holdApp } from "../executions/state";
import { errorOf } from "../failure";
import { type AppState, isAppHeld, stateColumns, stateOf } from "../standing";
import { type AppVersion, versionOf } from "../versions";
import { whileAllowed } from "../while-allowed";
import { withoutAddresses } from "./address";
import { type CallAnswer, inert, nobodyListens, weighAnswer } from "./answer";
import { type DeclaredWebhook, webhookOf } from "./approved";
import { feedCalls } from "./line";
import { secretOf } from "./secret";
import { isSigned } from "./signature";
import {
  type AppCallRefusedWhy,
  type AppWebhook,
  type AppWebhookDeps,
  bodies,
  calls,
  organizations,
  room,
  webhooks,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

export interface IncomingCall {
  /** What of the address says which webhook, and what follows it, with no `/` before it. */
  token: string;
  path: string;
  query: URLSearchParams;
  method: string;
  headers: Headers;
  /** Whose address calls, for bad signatures alone. */
  ip: string;
  body: ReadableStream<Uint8Array> | null;
}

/** What the handler is told of a call beside its body, as it is kept. */
export interface ToldCall {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  receivedAt: string;
  deliveryId: string | null;
}

const MINUTE = 60_000;
/** An answer that didn't come by then never will: its server ended. */
const ANSWERING_MS = MINUTE;
/** What was refused together is written down together. */
const WRITTEN_EVERY_MS = 2000;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);

/** What `/webhooks/body` answers while a call runs, before whatever else its code asks for. */
export const handing =
  (body: () => Promise<Uint8Array>) =>
  (own: AppCall["ask"]): AppCall["ask"] =>
  async (request, whole) => {
    const { origin, pathname } = new URL(request.url);
    if (origin === PLATFORM_URL && request.method === "POST" && pathname === "/webhooks/body")
      return whole(async () => new Uint8Array(await body()));
    return own(request, whole);
  };

interface Listening {
  webhook: AppWebhook;
  app: AppRef;
  standing: AppState;
  version: AppVersion;
  declared: DeclaredWebhook;
}

/** What of it is one of the app's limits. The rest is about the call, or about what this server has room to read. */
const LIMITS_MET: Partial<Record<AppCallRefusedWhy, string>> = {
  too_large: "message_too_large",
  rate: "rate_limited",
  full: "limit_reached",
};

const later = (status: 429 | 503) => inert(status, { "retry-after": String(APP_WEBHOOK_RETRY_AFTER_S) });

class NoRoom extends Error {}
/** Nobody lets the webhook be called any more, as its code answered. */
class Gone extends Error {}

/**
 * Reads calls' bodies, each cut off past `most` bytes, and never more of them at once than this process has room for. One
 * app's take at most half of it.
 */
function createReading() {
  const held = { all: 0, by: new Map<string, number>() };
  const add = (appId: string, bytes: number) => {
    held.all += bytes;
    const its = (held.by.get(appId) ?? 0) + bytes;
    if (its > 0) held.by.set(appId, its);
    else held.by.delete(appId);
    return held.all <= APP_WEBHOOK_READING_BYTES && its <= APP_WEBHOOK_READING_BYTES / 2;
  };
  return async (
    appId: string,
    body: IncomingCall["body"],
    most: number,
  ): Promise<{ bytes: Uint8Array; done: () => void } | "too_large" | "busy"> => {
    const reader = body?.getReader();
    if (!reader) return { bytes: new Uint8Array(), done: () => {} };
    const pieces: Uint8Array[] = [];
    let size = 0;
    const done = () => {
      add(appId, -size);
      size = 0;
    };
    const stop = (why: "too_large" | "busy") => {
      done();
      reader.cancel().catch(() => {});
      return why;
    };
    const tooSlow = Promise.withResolvers<"slow">();
    const timer = setTimeout(() => tooSlow.resolve("slow"), APP_WEBHOOK_READING_MS);
    try {
      for (;;) {
        const next = await Promise.race([reader.read(), tooSlow.promise]);
        if (next === "slow") return stop("busy");
        if (next.done) return { bytes: Buffer.concat(pieces, size), done };
        size += next.value.byteLength;
        const hasRoom = add(appId, next.value.byteLength);
        if (size > most) return stop("too_large");
        if (!hasRoom) return stop("busy");
        pieces.push(next.value);
      }
    } catch {
      // Whoever called is gone.
      return stop("busy");
    } finally {
      clearTimeout(timer);
    }
  };
}

export function createReceiver(deps: AppWebhookDeps, line: { isAway: () => boolean }) {
  const { db, rateLimiter } = deps;
  const clock = () => deps.now?.() ?? new Date();
  const readBody = createReading();

  /** Null: nobody listens there, for whichever reason. */
  async function listening(keyId: string): Promise<Listening | null> {
    const [found] = await db
      .select({ webhook: webhooks, version: workspaceAppVersions, closed: closedOrg, ...stateColumns() })
      .from(webhooks)
      .innerJoin(workspaceApps, eq(workspaceApps.id, webhooks.appId))
      .innerJoin(organizations, eq(organizations.id, webhooks.orgId))
      .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
      .where(and(eq(webhooks.keyId, keyId), isNotNull(webhooks.approvedAt)));
    if (!found || found.closed || found.archivedAt) return null;
    // Told as an Archived app is, and nothing new is kept (ADR 0406 §7).
    const standing = stateOf(found);
    if (isAppHeld(standing)) return null;
    const { webhook } = found;
    const version = versionOf(found.version);
    const declared = webhookOf(version.declaration, webhook.name);
    if (!declared || (declared.signature.signature === "none" && !webhook.unsigned)) return null;
    return { webhook, app: { id: webhook.appId, orgId: webhook.orgId }, standing, version, declared };
  }

  /* What the platform answers by itself, written down by the minute: whoever has the address may call without end. */

  type Together = typeof calls.$inferInsert & { times: number };
  const together = new Map<string, Together>();
  let writing: Promise<unknown> = Promise.resolve();
  let timer: Timer | null = null;
  function write() {
    timer = null;
    const rows = [...together.values()];
    together.clear();
    if (rows.length === 0) return;
    writing = writing
      .then(() =>
        db
          .insert(calls)
          .values(rows)
          .onConflictDoUpdate({
            target: [calls.webhookId, calls.minute, calls.why, calls.method],
            targetWhere: isNotNull(calls.minute),
            set: { times: sql`${calls.times} + excluded.times`, endedAt: sql`excluded.ended_at` },
          }),
      )
      // Its app may be gone since.
      .catch((error) => deps.log?.warn("refused calls weren't written down", { error: String(error) }));
  }
  function count({ webhook, app }: Listening, method: string, why: AppCallRefusedWhy | "repeat", status: number) {
    const now = clock();
    const minute = new Date(Math.floor(now.getTime() / MINUTE) * MINUTE);
    const key = [webhook.id, minute.getTime(), why, method].join();
    const known = together.get(key);
    if (known) {
      known.times++;
      known.endedAt = now;
      return;
    }
    together.set(key, {
      ...{ orgId: app.orgId, appId: app.id, webhookId: webhook.id },
      state: why === "repeat" ? "repeat" : "refused",
      ...{ method, status, why, minute, bytes: 0, bodyBytes: 0, times: 1, live: false, receivedAt: now, endedAt: now },
    });
    timer ??= setTimeout(write, WRITTEN_EVERY_MS);
    timer.unref?.();
  }
  const refused = (one: Listening, method: string, why: AppCallRefusedWhy, answer: CallAnswer): CallAnswer => {
    count(one, method, why, answer.status);
    const met = LIMITS_MET[why];
    if (met) deps.appSandbox.meter?.refused(one.app, { code: met });
    return answer;
  };

  /** The rates of the calls that are taken. Null: past one of them, and none counts it. */
  async function admitted({ webhook, app }: Listening): Promise<string[] | null> {
    const taken: string[] = [];
    for (const [key, limit] of [
      [`app-webhook:${webhook.id}`, APP_WEBHOOK_CALLS_A_MINUTE],
      [`app-webhook-app:${app.id}`, APP_WEBHOOK_APP_CALLS_A_MINUTE],
      [`app-webhook-org:${app.orgId}`, APP_WEBHOOK_ORG_CALLS_A_MINUTE],
    ] as const) {
      taken.push(key);
      if ((await rateLimiter.consume(key, { limit, windowMs: MINUTE })).allowed) continue;
      await release(taken);
      return null;
    }
    return taken;
  }
  const release = (keys: string[]) => Promise.all(keys.map((key) => rateLimiter.release(key)));

  async function receive(call: IncomingCall): Promise<CallAnswer> {
    try {
      return await taken(call);
    } catch (error) {
      // What the database refuses it says with all it was given, the call's own words among it: none of that is logged.
      const { cause, name } = error as Error;
      deps.log?.warn("a webhook's call couldn't be taken", { error: name, code: (cause as { code?: string })?.code });
      return later(503);
    }
  }

  /** What one may be called with: what its Version came to declare since it was approved is approved before it goes live. */
  const methodsOf = ({ declared, webhook }: Listening): string[] =>
    declared.methods.filter((name) => webhook.methods.includes(name));

  async function taken(call: IncomingCall): Promise<CallAnswer> {
    const keyId = appWebhookKey(deps.webhooks.secret, call.token);
    const one = keyId ? await listening(keyId) : null;
    if (!one) return nobodyListens();
    const { webhook, declared, app } = one;
    // Its answer is a `GET`'s without the body.
    const as = call.method === "HEAD" ? "GET" : call.method;
    const method = METHODS.has(call.method) ? call.method : "other";
    const methods = methodsOf(one);
    if (!methods.includes(as)) {
      const allow = [...methods, ...(methods.includes("GET") ? ["HEAD"] : [])].join(", ");
      return refused(one, method, "method", inert(405, { allow }));
    }
    const most = webhookBodyBytes(declared);
    const length = call.headers.get("content-length");
    if (length !== null && !(Number(length) <= most)) return refused(one, method, "too_large", inert(413));
    const counted = await admitted(one);
    if (!counted) return refused(one, method, "rate", later(429));
    const read = await readBody(app.id, call.body, most);
    if (typeof read === "string") {
      await release(counted);
      return refused(one, method, read, read === "busy" ? later(503) : inert(413));
    }
    try {
      // Its body may have been long on its way: what stands now is what counts.
      const now = await listening(webhook.keyId);
      if (now && methodsOf(now).includes(as))
        return await checked(now, call, { as, method, counted, body: read.bytes });
      await release(counted);
      return nobodyListens();
    } finally {
      read.done();
    }
  }

  /** A call whose body is here: its signature, and then what becomes of it. */
  async function checked(
    one: Listening,
    call: IncomingCall,
    { as, method, counted, body }: { as: string; method: string; counted: string[]; body: Uint8Array },
  ): Promise<CallAnswer> {
    const { webhook, declared, version } = one;
    const { signature } = declared;
    if (signature.signature !== "none" && as !== "GET") {
      const secret = await secretOf(deps, webhook, signature, version.declaration);
      if (secret === null) {
        await release(counted);
        return refused(one, method, "no_secret", later(503));
      }
      if (!isSigned(signature, secret, call.headers, body, clock())) {
        await release(counted);
        const bad = { limit: APP_WEBHOOK_BAD_SIGNATURES_A_MINUTE, windowMs: MINUTE };
        const { allowed } = await rateLimiter.consume(`app-webhook-bad:${call.ip}`, bad);
        return refused(one, method, "signature", allowed ? inert(401) : later(429));
      }
    }
    const now = clock();
    const deliveryId = (declared.deliveryId && call.headers.get(declared.deliveryId.header)) || null;
    const { cookie: _, ...headers } = Object.fromEntries(call.headers);
    const told: ToldCall = {
      ...{ method: call.method, path: call.path, query: Object.fromEntries(call.query), headers },
      ...{ receivedAt: now.toISOString(), deliveryId },
    };
    // One whose signature nobody checks may say any id: it is no repeat of a signed one, nor that of it.
    const delivery = deliveryId && sha256(as === "GET" ? `GET ${deliveryId}` : deliveryId);
    const respond = (declared.respond as string[]).includes(as);
    const answer = respond
      ? await answered(one, { method, told, body, delivery, now })
      : await kept(one, { method, told, body, delivery, now });
    return call.method === "HEAD" ? { ...answer, body: null } : answer;
  }

  interface Taken {
    method: string;
    told: ToldCall;
    body: Uint8Array;
    delivery: string | null;
    now: Date;
  }

  const itsDelivery = ({ webhook }: Listening, delivery: string | null) =>
    and(eq(calls.webhookId, webhook.id), eq(calls.delivery, delivery ?? ""));
  /** A delivery is known for a day. Whatever has it still after that gives it up. */
  const forgetOld = (tx: Transaction, one: Listening, delivery: string, now: Date) =>
    tx
      .update(calls)
      .set({ delivery: null })
      .where(and(itsDelivery(one, delivery), lt(calls.receivedAt, new Date(now.getTime() - APP_WEBHOOK_REPEAT_MS))));

  async function isKnown(one: Listening, delivery: string | null, now: Date): Promise<boolean> {
    if (!delivery) return false;
    const since = gte(calls.receivedAt, new Date(now.getTime() - APP_WEBHOOK_REPEAT_MS));
    const known = await db
      .select({ id: calls.id })
      .from(calls)
      .where(and(itsDelivery(one, delivery), ne(calls.state, "answering"), since));
    return known.length > 0;
  }

  /** Keeps a call for its handler. The service hears 200 only once that is done. */
  async function kept(one: Listening, { method, told, body, delivery, now }: Taken): Promise<CallAnswer> {
    const { webhook, app } = one;
    const text = JSON.stringify(told);
    const bytes = body.byteLength + Buffer.byteLength(text);
    const full = () => refused(one, method, "full", later(503));
    const repeated = () => {
      count(one, method, "repeat", 200);
      return inert(200);
    };
    // Before anything is written of a call there is no room for. The rule itself is below.
    const [has] = await db.select().from(room).where(eq(room.appId, app.id));
    if (has && (has.calls >= APP_WEBHOOK_KEPT_CALLS || has.bytes + bytes > APP_WEBHOOK_KEPT_BYTES))
      return (await isKnown(one, delivery, now)) ? repeated() : full();
    let came: "kept" | "repeat" | "busy" | "nobody";
    try {
      came = await db.transaction(async (tx) => {
        const held = await holdApp(tx, app);
        const [still] = await tx
          .select({ pausedAt: webhooks.pausedAt })
          .from(webhooks)
          .where(and(eq(webhooks.id, webhook.id), eq(webhooks.keyId, webhook.keyId), isNotNull(webhooks.approvedAt)))
          .for("key share");
        if (!held || held.pause === "archived" || !still) return "nobody";
        if (delivery) await forgetOld(tx, one, delivery, now);
        // One at a time of the same delivery: the second waits here for what becomes of the first.
        const [made] = await tx
          .insert(calls)
          .values({
            ...{ orgId: app.orgId, appId: app.id, webhookId: webhook.id, state: "kept" as const, method, status: 200 },
            ...{ bytes, bodyBytes: body.byteLength, receivedAt: now, dueAt: now, delivery },
            live: !held.pause && !still.pausedAt && !line.isAway(),
          })
          .onConflictDoNothing()
          .returning({ id: calls.id });
        if (!made) {
          const [known] = await tx.select({ state: calls.state }).from(calls).where(itsDelivery(one, delivery));
          // Its code answers it now, as another method's, and may fail yet: nobody is told of a call that it is taken.
          return known?.state === "answering" ? "busy" : "repeat";
        }
        await tx.insert(bodies).values({ callId: made.id, orgId: app.orgId, told: text, body });
        // Last, for every call of the app waits for the one that holds it.
        const taken = await tx.execute(sql`
          insert into workspace_app_webhook_room as r (app_id, org_id, calls, bytes)
          values (${app.id}, ${app.orgId}, 1, ${bytes})
          on conflict (app_id) do update set calls = r.calls + 1, bytes = r.bytes + excluded.bytes
            where r.calls < ${APP_WEBHOOK_KEPT_CALLS} and r.bytes + excluded.bytes <= ${APP_WEBHOOK_KEPT_BYTES}
          returning 1`);
        if (rowsOf(taken).length === 0) throw new NoRoom();
        return "kept";
      });
    } catch (error) {
      if (error instanceof NoRoom) return full();
      throw error;
    }
    if (came === "nobody") return nobodyListens();
    if (came === "repeat") return repeated();
    if (came === "busy") return refused(one, method, "busy", later(503));
    // The answer doesn't wait for it, and where it fails the line's own look finds the call.
    const fed = feedCalls(deps, app)
      .catch((error) => deps.log?.warn("an app's kept calls weren't fed on", { appId: app.id, error: String(error) }))
      .finally(() => feeding.delete(fed));
    feeding.add(fed);
    return inert(200);
  }
  const feeding = new Set<Promise<void>>();

  /** Has the app's code answer. What goes wrong of it is told as 500, and what of the platform's, or of the time, as 503. */
  async function answered(one: Listening, { method, told, body, delivery, now }: Taken): Promise<CallAnswer> {
    const { webhook, app, standing, version } = one;
    if (standing.state !== "live" || webhook.pausedAt) return refused(one, method, "paused", later(503));
    const row = {
      ...{ orgId: app.orgId, appId: app.id, webhookId: webhook.id, method, receivedAt: now, delivery },
      ...{ bytes: 0, bodyBytes: body.byteLength, live: false },
    };
    let id: string | null = null;
    if (delivery) {
      const claimed = await db.transaction(async (tx) => {
        await forgetOld(tx, one, delivery, now);
        const its = itsDelivery(one, delivery);
        await tx
          .update(calls)
          .set({ delivery: null, state: "unanswered", why: "failed", endedAt: now })
          .where(and(its, eq(calls.state, "answering"), lt(calls.receivedAt, new Date(now.getTime() - ANSWERING_MS))));
        const [made] = await tx
          .insert(calls)
          .values({ ...row, state: "answering", status: 0 })
          .onConflictDoNothing()
          .returning({ id: calls.id });
        if (made) return made;
        const [known] = await tx.select({ state: calls.state }).from(calls).where(its);
        return known?.state === "answered" ? "repeat" : "busy";
      });
      // The other one may fail yet: only what was answered isn't done again.
      if (claimed === "busy") return refused(one, method, "busy", later(503));
      if (claimed === "repeat") {
        count(one, method, "repeat", 200);
        return inert(200);
      }
      id = claimed.id;
    }
    const began = performance.now();
    const stands = async () => ((await listening(webhook.keyId)) ? null : new Gone());
    const answer = await whileAllowed(stands, undefined, (signal) =>
      callAppWebhook(deps, version, standing, {
        kind: "respond",
        webhook: webhook.name,
        input: { ...told, bytes: body.byteLength },
        signal,
        ask: handing(async () => body),
      }),
    ).catch((error) => {
      if (error instanceof Gone)
        return { ok: false as const, error: { code: "stopping", retryable: false }, logs: [] } satisfies AppAnswer;
      deps.log?.warn("an app's webhook couldn't be run", { appId: app.id, error: String(error) });
      return { ok: false as const, error: { code: "unreachable", retryable: true }, logs: [] } satisfies AppAnswer;
    });
    const ms = Math.round(performance.now() - began);
    const weighed = answer.ok ? weighAnswer(answer.value) : null;
    const isFine = weighed !== null && !("wrong" in weighed);
    const error = !answer.ok
      ? errorOf(answer.error, answer.logs, version)
      : isFine
        ? null
        : { code: "failed", reason: "no_such_answer", message: withoutAddresses(weighed?.wrong ?? "") };
    // Its own mistake it hears of. What may pass by itself has the service call again.
    const isOwn = answer.ok || error?.code === "failed" || error?.code === "app_error";
    const given = isFine ? weighed : error?.code === "stopping" ? nobodyListens() : isOwn ? inert(500) : later(503);
    const end = {
      ...{ state: isFine ? ("answered" as const) : ("unanswered" as const), status: given.status, ms, error },
      ...{ why: isFine ? null : isOwn ? "failed" : (error?.code ?? null), endedAt: clock() },
    };
    // Kept out of what the service waits for: it has its answer whether or not this is written.
    if (id)
      await db
        .update(calls)
        .set({ ...end, ...(isFine ? {} : { delivery: null }) })
        .where(eq(calls.id, id));
    else
      writing = writing
        .then(() => db.insert(calls).values({ ...row, ...end }))
        .catch((error) => deps.log?.warn("a call wasn't written down", { appId: app.id, error: String(error) }));
    return given;
  }

  return {
    receive,
    /** Once everything so far is written down. */
    async settled() {
      if (timer) clearTimeout(timer);
      write();
      await Promise.all([writing, ...feeding]);
    },
  };
}
