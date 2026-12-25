/**
 * Listeners (ADR 0407): an app's code that the platform keeps running, one copy for a key across every server. Off where
 * there is no App sandbox.
 */
import { APP_LISTENER_DAYS, APP_LISTENER_ENDINGS } from "@agenteschat/adapters";
import { and, count, desc, eq, gt, isNull, lt, lte } from "@agenteschat/db";
import { type Copies, createCopies } from "./copies";
import { type AppListenerAct, type AskingListener, changeListener } from "./decide";
import { forgetSends } from "./door";
import { type AppListenerDeps, clock, endings, listeners, logs } from "./state";

export { APP_LISTENER_ACTS, type AppListenerAct, type AskingListener } from "./decide";
export { type AppListenerDoor, type AppListenerDoorDeps, createAppListenerDoor } from "./door";
export {
  APP_LISTENER_STATES,
  type AppListenerEnding,
  type AppListenerLine,
  type AppListenerPage,
  type AppListenerState,
  appListenerEndings,
  appListenerLog,
  appListenerPage,
} from "./read";
export { APP_LISTENER_ENDS, type AppListenerDeps, type AppListenerEnd } from "./state";

export interface AppListeners extends Pick<Copies, "renew" | "settled" | "stop" | "vanish"> {
  readonly deps: AppListenerDeps;
  /** A person stops a key, starts it, or has it start anew. */
  change(asking: AskingListener, act: AppListenerAct): Promise<void>;
  /** Every second: copies are told to end, the keys of servers that are gone given up, and what is due started. */
  tick(): Promise<void>;
  /** Every hour: the record of what is over, down to what is kept of it. */
  prune(): Promise<void>;
}

const DAY = 24 * 60 * 60_000;

export function createAppListeners(deps: AppListenerDeps): AppListeners {
  const { db, listeners: door } = deps;
  const copies = createCopies(deps);
  return {
    deps,
    renew: copies.renew,
    settled: async () => {
      await copies.settled();
      await door.logs.settled();
    },
    async stop() {
      await copies.stop();
      await door.logs.settled();
      door.close();
    },
    vanish() {
      copies.vanish();
      door.close();
    },
    change: (asking, act) => changeListener(deps, asking, act),
    async tick() {
      const now = await clock(deps, db);
      // A test's own time is up (ADR 0412 §6).
      await db
        .update(listeners)
        .set({ stoppedAt: now, stoppedBy: "app", dueAt: null })
        .where(and(lte(listeners.endsAt, now), isNull(listeners.stoppedAt)));
      await copies.free();
      await door.deliver();
      await copies.look();
    },
    async prune() {
      const before = new Date((await clock(deps, db)).getTime() - APP_LISTENER_DAYS * DAY);
      await db.delete(logs).where(lt(logs.at, before));
      await db.delete(endings).where(lt(endings.endedAt, before));
      const { listenerId, id } = endings;
      const tooMany = await db
        .select({ listenerId })
        .from(endings)
        .groupBy(listenerId)
        .having(gt(count(), APP_LISTENER_ENDINGS));
      for (const one of tooMany) {
        const its = eq(listenerId, one.listenerId);
        const newest = db
          .select({ id })
          .from(endings)
          .where(its)
          .orderBy(desc(id))
          .offset(APP_LISTENER_ENDINGS)
          .limit(1);
        await db.delete(endings).where(and(its, lte(id, newest)));
      }
      // A key that the app stopped for good, a number that is no longer there: started again, it is a new one.
      await db
        .delete(listeners)
        .where(and(eq(listeners.stoppedBy, "app"), gt(listeners.key, ""), lt(listeners.stoppedAt, before)));
      await forgetSends(db);
    },
  };
}
