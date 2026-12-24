/**
 * What a person reads of an app's sockets (ADR 0408 §10): each with its host, what of its code opened it, since when, what
 * went each way, and how it closed. Numbers and words of lists: never what was said on one, nor a service's own words.
 */
import { APP_SOCKET_DAYS, APP_SOCKETS_KEPT } from "@agenteschat/adapters";
import { and, count, type Database, desc, eq, gt, isNotNull, isNull, lt, lte, schema, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import type { Opener } from "./index";
import type { Relay, SocketClosed } from "./relay";

const { workspaceAppSockets: sockets } = schema;

export interface SocketRecordDeps {
  db: Database;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}

/** How often what passed on the open ones is written down, and that they are still relayed. */
const WRITTEN_MS = 10_000;
/** Nobody said so for this long: its server is gone, and it is closed. */
const LOST_MS = 60_000;
/** Rows of one statement. */
const AT_ONCE = 500;

type Counted = Pick<Relay, "toApp" | "toService">;
const passedOf = ({ toApp, toService }: Counted) => ({
  receivedMessages: toApp.messages,
  receivedBytes: toApp.bytes,
  sentMessages: toService.messages,
  sentBytes: toService.bytes,
});

export function createSocketRecords({ db, log }: SocketRecordDeps) {
  const open = new Map<string, Counted>();
  const writing = new Set<Promise<void>>();
  let timer: ReturnType<typeof setInterval> | undefined;

  function write(what: () => Promise<unknown>): Promise<void> {
    const done: Promise<void> = (async () => void (await what()))()
      // The app may have been deleted meanwhile, and its socket is no worse for a line that is missing.
      .catch((error: unknown) => log?.warn("an app's socket wasn't written down", { error: String(error) }))
      .finally(() => writing.delete(done));
    writing.add(done);
    return done;
  }

  async function flush() {
    const all = [...open];
    for (let i = 0; i < all.length; i += AT_ONCE) {
      const rows = all.slice(i, i + AT_ONCE).map(([id, counted]) => {
        const { receivedMessages, receivedBytes, sentMessages, sentBytes } = passedOf(counted);
        return sql`(${id}::uuid, ${receivedMessages}::bigint, ${receivedBytes}::bigint, ${sentMessages}::bigint, ${sentBytes}::bigint)`;
      });
      await write(() =>
        db.execute(sql`
          update workspace_app_sockets s
          set received_messages = v.a, received_bytes = v.b, sent_messages = v.c, sent_bytes = v.d, seen_at = now()
          from (values ${sql.join(rows, sql`, `)}) as v(id, a, b, c, d)
          where s.id = v.id and s.closed_at is null`),
      );
    }
  }

  return {
    opened(app: AppRef, { kind, name, step }: Opener, host: string) {
      const id = Bun.randomUUIDv7();
      const inserted = write(() =>
        db.insert(sockets).values({
          ...{ id, orgId: app.orgId, appId: app.id, host, openedIn: kind, openedBy: name },
          ...{ stepId: step ?? null, listenerId: app.copy?.id ?? null },
        }),
      );
      return {
        counts(relay: Counted) {
          open.set(id, relay);
          timer ??= setInterval(() => void flush(), WRITTEN_MS);
          timer.unref?.();
        },
        closed({ code, reason, by }: SocketClosed, relay: Counted) {
          open.delete(id);
          if (open.size === 0) {
            clearInterval(timer);
            timer = undefined;
          }
          const passed = passedOf(relay);
          void write(async () => {
            await inserted;
            await db
              .update(sockets)
              .set({ ...passed, code, reason, closedBy: by, closedAt: sql`now()`, seenAt: sql`now()` })
              .where(eq(sockets.id, id));
          });
        },
      };
    },
    flush,
    async settled() {
      while (writing.size > 0) await Promise.all(writing);
    },
    async stop() {
      clearInterval(timer);
      while (writing.size > 0) await Promise.all(writing);
    },
    async sweep() {
      await db
        .update(sockets)
        .set({ closedAt: sockets.seenAt, closedBy: "server", reason: "server_ended" })
        .where(and(isNull(sockets.closedAt), lt(sockets.seenAt, sql`now() - ${LOST_MS} * interval '1 millisecond'`)));
    },
    async prune() {
      await db.delete(sockets).where(lt(sockets.closedAt, sql`now() - ${APP_SOCKET_DAYS} * interval '1 day'`));
      const isClosed = isNotNull(sockets.closedAt);
      const tooMany = await db
        .select({ appId: sockets.appId })
        .from(sockets)
        .where(isClosed)
        .groupBy(sockets.appId)
        .having(gt(count(), APP_SOCKETS_KEPT));
      for (const { appId } of tooMany) {
        const its = and(eq(sockets.appId, appId), isClosed);
        const oldest = db
          .select({ id: sockets.id })
          .from(sockets)
          .where(its)
          .orderBy(desc(sockets.id))
          .offset(APP_SOCKETS_KEPT)
          .limit(1);
        await db.delete(sockets).where(and(its, lte(sockets.id, oldest)));
      }
    },
  };
}
