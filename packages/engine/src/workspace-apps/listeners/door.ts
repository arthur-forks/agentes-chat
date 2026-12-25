/**
 * The door to an app's Listeners (ADR 0407 §3, §5): `start`, `stop` and `send` of any of its code, and what a copy says of
 * itself as it runs. One for each server process, which knows the copies that this process runs: a message for one of
 * another process goes by the database and is waited for here.
 *
 * Nothing is queued: a message whose sender waits no more is dropped.
 */
import {
  APP_LISTENER_KEYS,
  APP_LISTENER_MESSAGE_BYTES,
  APP_LISTENER_MESSAGE_MS,
  APP_LISTENER_ORG_KEYS,
  APP_TEST_LISTENER_MS,
  type PubSub,
} from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, isNull, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { enqueueAppChanged } from "../database/changes";
import { isOfAppSql } from "../database/records";
import { holdApp, liveVersion } from "../executions/state";
import { versionOf } from "../versions";
import type { CopyRef } from "./holds";
import { createListenerLogs, type ListenerLogs } from "./log";
import { type Answered, Mailbox, type Settled } from "./mailbox";
import { ANEW, clock, declares, isWanted, listeners, lockCount, sends, workspaceApps } from "./state";

/** What a message came to, as it goes from the copy's server to the sender's. */

const holderTopic = (holder: string) => `app-listener:${holder}`;
const sentTopic = (id: string) => `app-listener-send:${id}`;

/** How long a copy's server has to take a message that another put down for it: past it, the server is gone. */
const TAKEN_BY_MS = 3000;
/** How often a sender looks for its answer, should what tells it be lost. */
const LOOK_MS = 500;

export interface AppListenerDoorDeps {
  db: Database;
  pubsub: PubSub;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  now?: () => Date;
}

/** Which key of which Listener. `key` is empty for one without keys. */
export interface KeyRef {
  name: string;
  key: string;
}

export interface AppListenerDoor {
  /** This process, as its copies' leases name it. */
  readonly holder: string;
  readonly logs: ListenerLogs;
  readonly now?: () => Date;
  /**
   * Has the platform keep a key running. One that runs, that a person stopped or that is Halted stays as it is.
   * `by`: the person behind it, whose an account that its copy signs in to is said to be.
   */
  start(app: AppRef, which: KeyRef, by?: string): Promise<void>;
  /**
   * Of a test, by whoever tries it (ADR 0412 §6): starts it whatever stopped it, for `APP_TEST_LISTENER_MS` from now on.
   * One that runs goes on for as long, or with `anew` ends first.
   */
  startByHand(test: AppRef, which: KeyRef, by: string, anew: boolean): Promise<void>;
  /** Has it stop, until it is started again. */
  stop(app: AppRef, which: KeyRef): Promise<void>;
  /** Hands `message`, as JSON, to the copy that runs, and gives back what its handler answered. */
  send(app: AppRef, which: KeyRef, message: string, signal?: AbortSignal): Promise<Answered>;
  /** What the messages of a copy that this process runs wait in. */
  open(copy: CopyRef): Mailbox;
  /** Null: this process doesn't run it. */
  mailbox(copy: CopyRef): Mailbox | null;
  /** Gives this process's copies the messages that wait for them in the database. */
  deliver(): Promise<void>;
  close(): void;
}

/** Why another key of the app may not be started. Null: it may. */
export async function noKeyLeft(tx: Transaction, app: AppRef): Promise<"app" | "workspace" | null> {
  await lockCount(tx, app.orgId);
  const started = and(eq(listeners.orgId, app.orgId), eq(listeners.declared, true), isNull(listeners.stoppedAt));
  if ((await tx.$count(listeners, and(started, isOfAppSql(listeners.appId, app)))) >= APP_LISTENER_KEYS) return "app";
  // An archived app runs nothing, and nobody could stop its keys to make room.
  const kept = sql`exists (select 1 from ${workspaceApps} a where a.id = workspace_app_listeners.app_id and a.archived_at is null)`;
  return (await tx.$count(listeners, and(started, kept))) >= APP_LISTENER_ORG_KEYS ? "workspace" : null;
}

const notRunning = () => refusal("not_running", { retryable: true });

export function createAppListenerDoor(deps: AppListenerDoorDeps): AppListenerDoor {
  const { db, pubsub, log } = deps;
  const holder = crypto.randomUUID();
  const mailboxes = new Map<string, Mailbox>();

  const its = (app: AppRef, { name, key }: KeyRef) =>
    and(eq(listeners.appId, app.id), eq(listeners.orgId, app.orgId), eq(listeners.name, name), eq(listeners.key, key));

  /**
   * Runs `change` with the app held, where its live Version has the Listener. `ends`: it only ends what runs, and nothing of
   * an Archived app does, whose code is still asked to log out as it is deleted.
   */
  const onApp = (app: AppRef, which: KeyRef, change: (tx: Transaction) => Promise<void>, ends = false) =>
    db.transaction(async (tx) => {
      const held = await holdApp(tx, app);
      if (ends && held?.pause === "archived") return;
      if (!held || held.pause) throw refusal("paused", { reason: held?.pause ?? "archived" });
      const live = await liveVersion(tx, app);
      // The code that asks is of a Version that has it, and another is live.
      if (!live || !declares(versionOf(live).declaration, which)) throw notRunning();
      await change(tx);
    });
  const lockKey = async (tx: Transaction, app: AppRef, which: KeyRef) =>
    (await tx.select().from(listeners).where(its(app, which)).for("no key update"))[0];

  const start = (app: AppRef, which: KeyRef, by?: string, hand?: { anew: boolean }) =>
    onApp(app, which, async (tx) => {
      const row = await lockKey(tx, app, which);
      if (row && by && row.startedByUserId !== by)
        await tx.update(listeners).set({ startedByUserId: by }).where(eq(listeners.id, row.id));
      const goes = row !== undefined && isWanted(row);
      if (!hand && row && (goes || row.haltedAt || row.stoppedBy === "person")) return;
      const now = await clock(deps, tx);
      // The code of a test gets a Listener going within the time it was given, and never gives it more.
      const until = app.test && !hand ? row?.endsAt : null;
      if (until && until <= now) return;
      const full = goes ? null : await noKeyLeft(tx, app);
      if (full) throw refusal("limit_reached", { what: "listener_keys", reason: full });
      const endsAt = app.test ? (until ?? new Date(now.getTime() + APP_TEST_LISTENER_MS)) : null;
      if (goes && !hand?.anew) return void (await tx.update(listeners).set({ endsAt }).where(eq(listeners.id, row.id)));
      // The copy that runs, or is on its way out, ends first.
      const from = hand && row?.holder ? { restarts: true, dueAt: null } : { dueAt: now };
      const fresh = { ...ANEW, endedInARow: 0, startsFor: "started" as const, ...from, endsAt };
      if (row) await tx.update(listeners).set(fresh).where(eq(listeners.id, row.id));
      else
        await tx.insert(listeners).values({ ...fresh, ...which, startedByUserId: by, orgId: app.orgId, appId: app.id });
      await enqueueAppChanged(tx, app);
    });

  const stop = (app: AppRef, which: KeyRef) => {
    const end = async (tx: Transaction) => {
      const row = await lockKey(tx, app, which);
      if (!row || !isWanted(row)) return;
      await tx
        .update(listeners)
        .set({ stoppedAt: await clock(deps, tx), stoppedBy: "app", stopReason: null, dueAt: null })
        .where(eq(listeners.id, row.id));
      await enqueueAppChanged(tx, app);
    };
    return onApp(app, which, end, true);
  };

  /** Hands a message to a copy of this process. */
  const sendHere = async (mailbox: Mailbox | undefined, message: string): Promise<Settled> => {
    if (!mailbox?.takes) return { refused: mailbox?.stopping ? "stopping" : "not_running" };
    return mailbox.send(message, APP_LISTENER_MESSAGE_MS);
  };

  async function sendElsewhere(
    row: { id: string; holder: string },
    app: AppRef,
    message: string,
    signal?: AbortSignal,
  ): Promise<Settled> {
    const id = Bun.randomUUIDv7();
    const sent = eq(sends.id, id);
    let woken = Promise.withResolvers<void>();
    const wake = () => woken.resolve();
    const leave = pubsub.subscribe(sentTopic(id), wake);
    signal?.addEventListener("abort", wake, { once: true });
    try {
      await db.insert(sends).values({ id, orgId: app.orgId, listenerId: row.id, holder: row.holder, message });
      await pubsub.publish(holderTopic(row.holder), { type: "app_listener.sent" }).catch(() => {});
      const from = performance.now();
      while (!signal?.aborted) {
        await Promise.race([woken.promise, Bun.sleep(LOOK_MS)]);
        woken = Promise.withResolvers();
        const [now] = await db.select({ takenAt: sends.takenAt, answer: sends.answer }).from(sends).where(sent);
        // Its key went with its app.
        if (!now) return { refused: "not_running" };
        if (now.answer !== null) return JSON.parse(now.answer) as Settled;
        const gone = performance.now() - from;
        if (now.takenAt === null && gone > TAKEN_BY_MS) {
          const [mine] = await db
            .delete(sends)
            .where(and(sent, isNull(sends.takenAt)))
            .returning({ id: sends.id });
          if (mine) return { refused: "not_running" };
        }
        if (gone > APP_LISTENER_MESSAGE_MS + TAKEN_BY_MS) break;
      }
      return { refused: "timed_out" };
    } finally {
      leave();
      signal?.removeEventListener("abort", wake);
      await db.delete(sends).where(sent);
    }
  }

  async function send(app: AppRef, which: KeyRef, message: string, signal?: AbortSignal): Promise<Answered> {
    const [row] = await db
      .select({
        id: listeners.id,
        generation: listeners.generation,
        holder: listeners.holder,
        upAt: listeners.upAt,
        stoppedAt: listeners.stoppedAt,
      })
      .from(listeners)
      .where(its(app, which));
    if (!row?.holder || !row.upAt) throw notRunning();
    const outcome =
      row.holder === holder
        ? await sendHere(mailboxes.get(row.id), message)
        : await sendElsewhere({ id: row.id, holder: row.holder }, app, message, signal);
    if (!("refused" in outcome)) return outcome;
    const { refused } = outcome;
    throw refused === "not_running" ? notRunning() : refusal(refused, { retryable: refused !== "answer_too_large" });
  }

  async function deliver(): Promise<void> {
    if (mailboxes.size === 0) return;
    const taken = await db
      .update(sends)
      .set({ takenAt: sql`now()` })
      .where(and(eq(sends.holder, holder), isNull(sends.takenAt)))
      .returning({ id: sends.id, listenerId: sends.listenerId, message: sends.message });
    for (const { id, listenerId, message } of taken)
      void sendHere(mailboxes.get(listenerId), message)
        .then(async (outcome) => {
          await db
            .update(sends)
            .set({ answer: JSON.stringify(outcome), message: "" })
            .where(eq(sends.id, id));
          await pubsub.publish(sentTopic(id), { type: "app_listener.answered" });
        })
        .catch((error) => log?.warn("a Listener's answer didn't reach its sender", { error: String(error) }));
  }

  const hear = pubsub.subscribe(holderTopic(holder), () => {
    deliver().catch((error) => log?.warn("a message didn't reach a Listener", { error: String(error) }));
  });

  return {
    holder,
    logs: createListenerLogs(deps),
    now: deps.now,
    start: (app, which, by) => start(app, which, by),
    startByHand: (test, which, by, anew) => start(test, which, by, { anew }),
    stop,
    send,
    deliver,
    open({ id, generation }) {
      const mailbox = new Mailbox(generation, APP_LISTENER_MESSAGE_BYTES, () => {
        if (mailboxes.get(id) === mailbox) mailboxes.delete(id);
      });
      mailboxes.set(id, mailbox);
      return mailbox;
    },
    mailbox({ id, generation }) {
      const mailbox = mailboxes.get(id);
      return mailbox?.generation === generation ? mailbox : null;
    },
    close() {
      hear();
    },
  };
}

/** Drops the messages whose sender ended without a word. */
export const forgetSends = (db: Executor) =>
  db.delete(sends).where(sql`${sends.createdAt} < now() - interval '10 minutes'`);
