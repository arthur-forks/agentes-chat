/** What each write of what an app makes shares (ADR 0409 §9): its limits, its receipt, and the row that says whose a thing is. */
import { APP_MADE_A_DAY, APP_MADE_A_MINUTE } from "@agenteschat/adapters";
import { and, eq, rowsOf, schema, sql, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { holdActing, receiptOf } from "../executions/state";
import { type Makes, requireMakes } from "./approved";

export const { workspaceAppMade: made, workspaceAppMadeCounts: counts } = schema;
const { confidentialThreads: threads } = schema;
export type MadeRow = typeof made.$inferSelect;

export interface Making {
  once?: StepWrite;
  over?: AbortSignal;
  /** The person behind the call that writes it, where there is one. */
  by?: string;
  now: () => Date;
}

/** The thing an app names isn't there, or isn't one it made. */
export class NoSuchMade extends Error {
  override name = "NoSuchMade";
  constructor(what: Makes, id: string) {
    super(`the app made no ${KINDS[what].word} ${JSON.stringify(id)} that is still there`);
  }
}
/** Each kind: a word for it, its column on the row, and what the audit log calls it. */
const KINDS = {
  files: { word: "file", column: "artifactId", target: "artifact" },
  pages: { word: "page", column: "pageId", target: "wiki_page" },
  tasks: { word: "task", column: "issueId", target: "issue" },
} as const satisfies Record<Makes, object>;

/** The app, held, with what it is called. */
type Its = Awaited<ReturnType<typeof holdActing>>;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const startOf = (now: Date, ms: number) => new Date(Math.floor(now.getTime() / ms) * ms);

/** Refuses what is past the app's limits, once this write counts too. */
function assertRate({ written, made }: { written: number; made: number }, isNew: boolean, now: Date): void {
  const left = (ms: number) => Math.max(1, Math.ceil((startOf(now, ms).getTime() + ms - now.getTime()) / 1000));
  if (isNew && made > APP_MADE_A_DAY)
    throw refusal("rate_limited", { retryable: true, seconds: left(DAY_MS), what: "makes_a_day" });
  if (written > APP_MADE_A_MINUTE) throw refusal("rate_limited", { retryable: true, seconds: left(MINUTE_MS) });
}

/** Counts one more write, `isNew` where it makes something, in one row that is held until the transaction ends. */
async function count(tx: Transaction, app: AppRef, isNew: boolean, now: Date): Promise<void> {
  const [minute, day] = [startOf(now, MINUTE_MS), startOf(now, DAY_MS)];
  const [row] = rowsOf<{ written: number; made: number }>(
    await tx.execute(sql`
      insert into ${counts} as c (app_id, org_id, minute, written, day, made)
      values (${app.id}::uuid, ${app.orgId}::uuid, ${minute.toISOString()}::timestamptz, 1,
        ${day.toISOString()}::timestamptz, ${isNew ? 1 : 0})
      on conflict (app_id) do update set
        written = case when c.minute = excluded.minute then c.written else 0 end + 1,
        made = case when c.day = excluded.day then c.made else 0 end + excluded.made,
        minute = excluded.minute, day = excluded.day
      returning written, made`),
  );
  if (row) assertRate(row, isNew, now);
}

/**
 * Holds the app for a write of this kind. `before`: the answer of the Step that asks, which did it already. Refused while the
 * app doesn't act, and where nobody approved that it makes these.
 */
async function holdForMaking(tx: Transaction, app: AppRef, what: Makes, how: Making) {
  const its = await holdActing(tx, app);
  const before = how.once ? await receiptOf(tx, how.once) : null;
  if (before !== null) return { before };
  how.over?.throwIfAborted();
  await requireMakes(tx, app.id, what);
  return { its };
}
/** Counts the write too, and refuses it past the app's limits. */
export async function beginMaking(
  tx: Transaction,
  app: AppRef,
  what: Makes,
  how: Making,
  { isNew }: { isNew: boolean },
): Promise<{ its: Its } | { before: string }> {
  const held = await holdForMaking(tx, app, what, how);
  if ("its" in held) await count(tx, app, isNew, how.now());
  return held;
}
/** Refuses what `beginMaking` would, before the work of a copy, and counts nothing. */
export async function weighMaking(
  tx: Transaction,
  app: AppRef,
  what: Makes,
  how: Making,
  { isNew }: { isNew: boolean },
): Promise<{ its: Its } | { before: string }> {
  const held = await holdForMaking(tx, app, what, how);
  if ("before" in held) return held;
  const now = how.now();
  const [row] = await tx.select().from(counts).where(eq(counts.appId, app.id));
  const since = (at: Date | undefined, ms: number, had: number) =>
    (at?.getTime() === startOf(now, ms).getTime() ? had : 0) + 1;
  const written = since(row?.minute, MINUTE_MS, row?.written ?? 0);
  assertRate({ written, made: since(row?.day, DAY_MS, row?.made ?? 0) }, isNew, now);
  return held;
}

/** Whether what was said of a thing in this channel is of a confidential matter (ADR 0190). */
export async function isSealedTalk(tx: Transaction, orgId: string, channelId: string | null): Promise<boolean> {
  if (!channelId) return false;
  const [sealed] = await tx
    .select({ id: threads.rootMessageId })
    .from(threads)
    .where(and(eq(threads.orgId, orgId), eq(threads.channelId, channelId)))
    .limit(1);
  return sealed !== undefined;
}

/** The row of a thing this very app made, held. Somebody else's is none, whoever's. */
export async function ownMade(tx: Transaction, app: AppRef, what: Makes, id: string): Promise<MadeRow> {
  const [row] = await tx
    .select()
    .from(made)
    .where(and(eq(made.id, id), eq(made.appId, app.id), eq(made.orgId, app.orgId)))
    .for("no key update");
  if (!row?.[KINDS[what].column]) throw new NoSuchMade(what, id);
  return row;
}

export const auditMade = (
  tx: Transaction,
  its: Its,
  action: "made" | "made_changed" | "made_deleted",
  { what, id, by }: { what: Makes; id: string; by?: string },
) =>
  recordAudit(tx, {
    orgId: its.orgId,
    actor: { type: "app", id: its.id },
    onBehalfOfUserId: by,
    action: `workspace_app.${action}`,
    target: { type: KINDS[what].target, id },
    details: { app: its.name, handle: its.handle, what },
  });
