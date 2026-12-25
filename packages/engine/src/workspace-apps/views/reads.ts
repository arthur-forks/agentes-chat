/**
 * What an app read in a person's name (ADR 0409 §8, ADR 0414 §8): how much of each place in a day, whether they were using
 * the app, and what started it where they weren't. Never what was in it. Only that person reads this: no list of an app's
 * reads, no download and no read of the operator's has any of it (`IN_A_NAME`).
 */
import { APP_VIEW_READ_DAYS_KEPT, type AppCaller, type AppCallKind } from "@agenteschat/adapters";
import { type Executor, lt, schema, sql } from "@agenteschat/db";
import { presentIn } from "../accounts/own";
import type { AppRef } from "../database";
import type { AskingStep } from "../executions/ask";
import type { HandlerRef } from "../handlers";
import { dayOf } from "../usage/store";

const { workspaceAppViewReads: reads } = schema;
const DAY_MS = 86_400_000;

/** What had the app's code read while the person was away. */
export interface ViewStarter {
  by: schema.WorkspaceAppViewStarter;
  /** As the app's code calls it. Empty: there is one of it, and of an event that it is a new message. */
  name: string;
  id: string | null;
}
/** Null: a person is behind the call. */
export function startedBy(asking: {
  caller: AppCaller;
  called: { kind: AppCallKind; name: string };
  step?: AskingStep;
  handling?: HandlerRef;
}): ViewStarter | null {
  const { caller, called, step, handling } = asking;
  if (presentIn(caller)) return null;
  const { via } = caller;
  const name = called.name.replace(/^(schedules|webhooks|on|accounts)\./, "");
  if (via === "schedule") return { by: via, name, id: handling && "firingId" in handling ? handling.firingId : null };
  if (via === "webhook")
    return { by: via, name, id: handling && "webhookCallId" in handling ? handling.webhookCallId : null };
  if (via === "execution") return { by: via, name, id: step?.execution ?? null };
  if (via === "listener") return { by: via, name, id: null };
  if (via === "event") return { by: via, name: name === "message" ? "" : name, id: null };
  return { by: "agent", name: "", id: null };
}

/** So much of one place. Of a channel: which one, or empty for the list of them. */
export interface ViewReadOf {
  kind: schema.WorkspaceAppViewPlace;
  place?: string;
  items: number;
}
/** Writes down what one read gave the app, before the app has it. What gave it nothing read nothing. */
export async function noteViewRead(
  db: Executor,
  app: AppRef,
  /** In whose name: a message may be told in several people's at once. */
  people: readonly string[],
  starter: ViewStarter | null,
  of: readonly ViewReadOf[],
  now: Date,
): Promise<void> {
  const rows = of
    .filter(({ items }) => items > 0)
    .flatMap(({ kind, place = "", items }) =>
      people.map((userId) => ({
        ...{ orgId: app.orgId, appId: app.id, userId, day: dayOf(now), kind, place },
        ...{
          startedBy: starter?.by ?? ("" as const),
          startedName: starter?.name ?? "",
          startedId: starter?.id ?? null,
        },
        ...{ reads: 1, items, lastAt: now },
      })),
    )
    // In one order, so that two reads at once wait for each other and never both.
    .sort((a, b) => (`${a.userId} ${a.kind} ${a.place}` < `${b.userId} ${b.kind} ${b.place}` ? -1 : 1));
  if (rows.length === 0) return;
  await db
    .insert(reads)
    .values(rows)
    .onConflictDoUpdate({
      target: [reads.appId, reads.userId, reads.day, reads.kind, reads.place, reads.startedBy, reads.startedName],
      set: {
        reads: sql`${reads.reads} + 1`,
        // Held under what the column takes.
        items: sql`least(${reads.items}::bigint + excluded.items, 2147483647)::int`,
        lastAt: sql`excluded.last_at`,
        startedId: sql`excluded.started_id`,
      },
    });
}

export const forgetViewReads = (db: Executor, now = new Date()) =>
  db.delete(reads).where(lt(reads.day, dayOf(new Date(now.getTime() - APP_VIEW_READ_DAYS_KEPT * DAY_MS))));
