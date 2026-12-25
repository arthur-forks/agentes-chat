/**
 * Tells an app's code of one message (ADR 0406 §6). What it came to is written in one transaction, by the claim it was taken
 * with, and a server that ends before leaves it to be told again: the message's id is a key for what must not be done twice.
 */
import { APP_HANDLER_WAITS_MS } from "@agenteschat/adapters";
import { and, eq, inArray, isNotNull, type Transaction } from "@agenteschat/db";
import type { OutboxJob } from "../../outbox";
import { callAppEvent } from "../call";
import type { AppRef } from "../database";
import { tellOfHalted } from "../executions/halted";
import { jobDone } from "../executions/line";
import { holdApp } from "../executions/state";
import { errorOf } from "../failure";
import { NO_PLACE, requireReady, tryHandler } from "../handlers";
import { isUpdating } from "../migrations";
import { type SaidMessage, saidMessage } from "../places/read";
import { pauseReason, stateColumns, stateOf } from "../standing";
import { versionOf } from "../versions";
import { noteViewRead } from "../views/reads";
import { judge } from "./judge";
import { fillMessages } from "./line";
import {
  type AppMessageDeps,
  type AppMessageWay,
  dropUnheard,
  heard,
  hearing,
  isIts,
  lockHearing,
  places,
  views,
  waysOf,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

type Heard = typeof heard.$inferSelect;
type Taken = NonNullable<Awaited<ReturnType<typeof take>>>;

/** Null: there is nothing to do of it now, and it is back in the line if it is still to be done. */
async function take({ db, appDatabases }: AppMessageDeps, app: AppRef, messageId: string, jobId: string) {
  const its = isIts(app, messageId);
  const [found] = await db
    .select({
      heard,
      updating: isUpdating,
      version: workspaceAppVersions,
      stopped: hearing.pausedAt,
      ...stateColumns(),
    })
    .from(heard)
    .innerJoin(workspaceApps, eq(workspaceApps.id, heard.appId))
    .leftJoin(hearing, eq(hearing.appId, heard.appId))
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(its);
  const leave = (write?: (tx: Transaction) => Promise<unknown>) =>
    db.transaction(async (tx) => {
      await write?.(tx);
      await jobDone(tx, jobId);
      return null;
    });
  if (!found?.heard.queuedAt) return leave();
  const standing = stateOf(found);
  const version = found.version && versionOf(found.version);
  const wait = () => leave((tx) => tx.update(heard).set(NO_PLACE).where(its));
  if (pauseReason(standing) || found.stopped || !version) return wait();
  requireReady(found.updating, appDatabases);
  const [mine] = await db
    .update(heard)
    .set({ claim: crypto.randomUUID() })
    .where(and(its, isNotNull(heard.queuedAt)))
    .returning();
  if (!mine?.claim) return null;
  // Read once it is claimed: a place that is taken back from here on is told of after this try, and none before is a way.
  const ways = await waysOf(db, app, messageId);
  if (ways.length === 0) return wait();
  // What changes from here on is told again.
  const said = await saidMessage(db, app, mine, messageId, {
    isNeeds: ways.some(({ person }) => person === null),
    views: ways.flatMap(({ id, person }) => (person === null ? [] : [{ id, person, isAway: true }])),
  });
  if (said?.sealed || (!said?.stands && !mine.change)) return leave((tx) => tx.delete(heard).where(its));
  return { heard: { ...mine, claim: mine.claim }, said, ways, version, standing, jobId };
}

const isHeld = ({ heard: { appId, orgId, messageId, claim } }: { heard: Heard & { claim: string } }) =>
  and(isIts({ id: appId, orgId }, messageId), eq(heard.claim, claim));

/** What its code is given. Of one that was deleted, that it was, and no word. */
function given({ messageId, change, at }: Heard, said: SaidMessage | null, ways: AppMessageWay[]) {
  const { thread = null, author = null, text, replyTo, files } = said ?? {};
  const isGone = !said?.stands;
  const how = isGone ? "deleted" : change;
  return {
    id: messageId,
    ways: ways.map(({ need, person }) => (person === null ? { need: need as string } : { person })),
    ...{ thread, author },
    ...(isGone ? { text: "", replyTo: null, files: [] } : { text, replyTo, files }),
    at: said?.at ?? at.toISOString(),
    ...(how ? { change: how } : {}),
    ...(ways.some(({ gap }) => gap) ? { gap: true } : {}),
  };
}

/** One job of the outbox. Throws only to be tried again as it is, with nothing counted. */
export async function runMessage(deps: AppMessageDeps, job: OutboxJob): Promise<void> {
  const { messageId, appId } = job.payload as { messageId: string; appId: string };
  const app = { id: appId, orgId: job.orgId ?? "" };
  const taken = await take(deps, app, messageId, job.id);
  if (taken) await handle(deps, app, taken);
  await fillMessages(deps, app);
}

async function handle(deps: AppMessageDeps, app: AppRef, taken: Taken): Promise<void> {
  const { db } = deps;
  const { messageId } = taken.heard;
  // Once for each time it is told of it, and not for its tries: of one that was deleted it reads nothing.
  if (taken.heard.attempts === 0 && taken.said?.stands)
    await noteViewRead(
      db,
      app,
      taken.ways.flatMap(({ person }) => person ?? []),
      { by: "event", name: "", id: null },
      [{ kind: "channel", place: taken.heard.channelId, items: 1 }],
      deps.now?.() ?? new Date(),
    );
  const tried = await tryHandler(deps, {
    names: { appId: app.id, messageId },
    // A place taken back while it runs ends it, unless it came another way too.
    isHeld: async () =>
      (await db.select({ id: heard.messageId }).from(heard).where(isHeld(taken))).length > 0 &&
      (await waysOf(db, app, messageId)).length > 0,
    letGo: () => db.update(heard).set({ claim: null }).where(isHeld(taken)),
    call: (signal, ask) =>
      callAppEvent(deps, taken.version, taken.standing, {
        ...{ on: "message", signal, ask },
        input: given(taken.heard, taken.said, taken.ways),
      }),
  });
  const isNews = await db.transaction(async (tx) => {
    if (!(await holdApp(tx, app))) return false;
    const now = deps.now?.() ?? new Date();
    const its = isIts(app, messageId);
    const hears = await lockHearing(tx, app);
    const [held] = await tx.select().from(heard).where(isHeld(taken)).for("update");
    await jobDone(tx, taken.jobId);
    if (!held) return false;
    if (!tried || tried.isPaused) {
      await tx.update(heard).set(NO_PLACE).where(its);
      if (!tried) await dropUnheard(tx, app);
      return false;
    }
    const { answer } = tried;
    const isOver = held.rev === taken.heard.rev;
    if (answer.ok) {
      // Changed as its code took it: it is told of that too.
      const again = { ...NO_PLACE, change: held.change ?? "edited", attempts: 0, dueAt: null } as const;
      await (isOver ? tx.delete(heard) : tx.update(heard).set(again)).where(its);
      const told = taken.ways.flatMap(({ id, gap }) => (gap ? [id] : []));
      if (told.length > 0) {
        await tx.update(places).set({ gap: false }).where(inArray(places.id, told));
        await tx.update(views).set({ gap: false }).where(inArray(views.id, told));
      }
      return judge(tx, app, hears, { error: null, now });
    }
    const attempts = held.attempts + 1;
    const wait = APP_HANDLER_WAITS_MS[attempts - 1];
    if (wait !== undefined || !isOver) {
      const next =
        wait === undefined ? { attempts: 0, dueAt: null } : { attempts, dueAt: new Date(now.getTime() + wait) };
      await tx
        .update(heard)
        .set({ ...NO_PLACE, ...next })
        .where(its);
      return false;
    }
    await tx.delete(heard).where(its);
    return judge(tx, app, hears, { error: errorOf(answer.error, answer.logs, taken.version), now });
  });
  if (isNews) await tellOfHalted(deps, app);
}
