/**
 * Keeps what an app made with whoever may use the app (ADR 0409 §9): once its audience is another, each thing is shared by
 * the one there is now. What a person shared since is theirs to share: only who had it from the app loses it with the app.
 */
import { and, eq, isNotNull, or, schema, sql, type Transaction } from "@agenteschat/db";
import { publishListChanged } from "../../events";
import { type Assignee, assigneesOfIssue, setAssignees } from "../../issue-assignees";
import { addActivity, announceIssue, type IssueRow, rescopeIssue, type TaskScope } from "../../issues";
import { enqueueIndex } from "../../search";
import {
  announce,
  asAppLeft,
  colsOf,
  folderCut,
  lockFolders,
  type PageRow,
  placement,
  readersAs,
  sameAudience,
  sharingOfPage,
  summaryOf,
} from "../../wiki";
import type { AppRef } from "../database";
import type { AppPlacesDeps } from "../places/ask";
import {
  type AudienceNow,
  audienceNow,
  type Settled,
  type Sharing,
  sameSharing,
  settled,
  sharingOf,
  taskSharingOf,
} from "./audience";
import { fileSharing, sharingOfFile } from "./files";
import { type MadeRow, made } from "./state";
import { isAsLeft, sharingOfTask, taskScope } from "./tasks";

const { artifacts, issues, wikiPages } = schema;

const AT_ONCE = 200;
type Deps = Pick<AppPlacesDeps, "db" | "pubsub">;

/** Asking again does no more. */
export async function settleMade(deps: Deps, app: AppRef): Promise<void> {
  for (;;) {
    const now = await audienceNow(deps.db, app);
    const left = await deps.db
      .select()
      .from(made)
      .where(
        and(
          eq(made.appId, app.id),
          // One in a channel is its people's: with nobody who has it from the app, nothing of it is the audience's.
          or(isNotNull(made.sharedAs), isNotNull(made.assignedTo)),
          sql`${made.settledAs} is distinct from ${now.digest}`,
        ),
      )
      .orderBy(made.id)
      .limit(AT_ONCE);
    if (left.length === 0) return;
    let settledNow = 0;
    for (const row of left)
      if (await (row.issueId ? settleTask(deps, app, row, now) : settleShared(deps, app, row, now))) settledNow++;
    if (left.some((row) => row.artifactId)) await publishListChanged(deps.pubsub, app.orgId, "artifacts");
    // Changed by somebody else each time: the job comes back to it.
    if (settledNow === 0) throw new Error(`what the app ${app.id} made keeps changing`);
  }
}

/**
 * What was just made, or given to somebody, by an audience that ended as it was: whatever told of that may have looked before
 * the thing was there.
 */
export async function settleNew(deps: Deps, app: AppRef, id: string): Promise<void> {
  const [row] = await deps.db.select({ settledAs: made.settledAs }).from(made).where(eq(made.id, id));
  if (row && row.settledAs !== (await audienceNow(deps.db, app)).digest) await settleMade(deps, app);
}

/** The row, held, where it is still as it was read. */
async function hold(tx: Transaction, row: MadeRow): Promise<MadeRow | null> {
  const [still] = await tx.select().from(made).where(eq(made.id, row.id)).for("no key update");
  return still && still.settledAs === row.settledAs && still.assignedTo === row.assignedTo ? still : null;
}

/** False: it changed meanwhile. */
async function settleShared(deps: Deps, app: AppRef, row: MadeRow, now: AudienceNow): Promise<boolean> {
  const next = sharingOf(now, row.people);
  const outcome = await deps.db.transaction(async (tx) => {
    // A folder's audience changes before this or after it, never as its pages are read here.
    if (row.pageId) await lockFolders(tx, app.orgId);
    const held = await hold(tx, row);
    if (!held?.sharedAs) return null;
    const share = held.artifactId ? shareFile : sharePage;
    const { its, page } = await share(tx, app, { ...held, sharedAs: held.sharedAs }, next);
    await tx
      .update(made)
      .set({ settledAs: now.digest, ...(its && { sharedAs: its.sharedAs, theirs: its.theirs }) })
      .where(eq(made.id, row.id));
    return { page };
  });
  const page = outcome?.page;
  if (page && !page.deletedAt) await announce(deps, app.orgId, await summaryOf(deps.db, page), "audience");
  return outcome !== null;
}

interface Shared {
  /** Null: the thing is gone. */
  its: Settled | null;
  /** The page, where who sees it is another now. */
  page?: PageRow;
}
type SharedRow = MadeRow & { sharedAs: Sharing };

async function shareFile(tx: Transaction, _app: AppRef, row: SharedRow, next: Sharing): Promise<Shared> {
  const [file] = await tx.select().from(artifacts).where(eq(artifacts.id, row.id)).for("no key update");
  if (!file) return { its: null };
  const is = sharingOfFile(file);
  const its = settled(row.theirs || !sameSharing(is, row.sharedAs), is, row.sharedAs, next);
  if (!sameSharing(its.to, is)) {
    const { mode, userIds, roleIds } = fileSharing(its.to);
    await tx
      .update(artifacts)
      .set({ share: mode, shareUserIds: userIds, shareRoleIds: roleIds })
      .where(eq(artifacts.id, row.id));
  }
  return { its };
}

async function sharePage(tx: Transaction, { orgId }: AppRef, row: SharedRow, next: Sharing): Promise<Shared> {
  const [page] = await tx.select().from(wikiPages).where(eq(wikiPages.id, row.id)).for("no key update");
  if (!page) return { its: null };
  // As the app left it, inside its folder's audience, or as a person shared it since.
  const left = row.theirs ? null : asAppLeft(page, row.sharedAs, await folderCut(tx, orgId, page.folder));
  const its = settled(left === null, sharingOfPage(page), row.sharedAs, next);
  const { createdByType } = page;
  const cols = await placement(tx, orgId, page.folder, {
    ...(left ?? colsOf(page)),
    ...readersAs(its.to),
    createdByType,
  });
  if (sameAudience(cols, page)) return { its };
  const [changed] = await tx.update(wikiPages).set(cols).where(eq(wikiPages.id, row.id)).returning();
  await enqueueIndex(tx, { orgId, kind: "wiki", sourceId: row.id });
  return { its, page: changed };
}

/**
 * The people that somebody else put on it stay among who sees it, for a task is never assigned to who can't open it (ADR
 * 0188). The one the app gave it to has it no more once they may no longer use the app, wherever the task is by then. False:
 * it changed meanwhile.
 */
async function settleTask(deps: Deps, app: AppRef, row: MadeRow, now: AudienceNow): Promise<boolean> {
  const { db } = deps;
  const [task] = await db.select().from(issues).where(eq(issues.id, row.id));
  const assignedTo = row.assignedTo && now.people.has(row.assignedTo) ? row.assignedTo : null;
  const has = await assigneesOfIssue(db, row.id);
  const stay = has.filter(({ type, id }) => type !== "person" || id !== row.assignedTo || id === assignedTo);
  const { scope, ...its } =
    task && row.sharedAs ? taskShared(task, { ...row, sharedAs: row.sharedAs }, now, stay) : NONE;
  const isTaken = stay.length < has.length;
  const author = { type: "app" as const, id: app.id };
  let isSettled = false;
  const settle = async (tx: Transaction) => {
    if (!(await hold(tx, row))) return false;
    isSettled = true;
    await tx
      .update(made)
      .set({ settledAs: now.digest, assignedTo, ...its })
      .where(eq(made.id, row.id));
    if (!task || (!scope && !isTaken)) return true;
    const [still] = await tx.select().from(issues).where(eq(issues.id, task.id)).for("no key update");
    if (!still) return true;
    // Somebody shared it otherwise, or put another person on it: rolled back, and looked at again.
    if (still.updatedAt.getTime() !== task.updatedAt.getTime()) throw new Meanwhile();
    if (!isTaken) return true;
    await setAssignees(tx, task, stay);
    const data = { assignee: { type: "person", id: row.assignedTo }, removed: true };
    await addActivity(tx, task, { kind: "event", author, text: "removed an assignee", event: "assigned", data });
    return true;
  };
  try {
    if (!task || (!scope && !isTaken)) return await db.transaction(settle);
    const changed = scope
      ? await rescopeIssue(deps, author, task, scope, settle)
      : await db.transaction(async (tx) => {
          if (!(await settle(tx))) return null;
          const its = eq(issues.id, task.id);
          return (await tx.update(issues).set({ updatedAt: new Date() }).where(its).returning())[0] ?? null;
        });
    if (!changed) return isSettled;
    // What was the app's alone still is.
    if (row.leftAt && isAsLeft(row, task))
      await db
        .update(made)
        .set({ leftAt: changed.updatedAt })
        .where(and(eq(made.id, row.id), eq(made.leftAt, row.leftAt)));
    if (!scope) await announceIssue(deps, changed, "issue.updated");
    return true;
  } catch (error) {
    if (error instanceof Meanwhile) return false;
    throw error;
  }
}
class Meanwhile extends Error {}

/** `scope`: who sees the task from now on. Null: as it is. */
type TaskSettled = { scope: TaskScope | null } & Partial<Omit<Settled, "to">>;
const NONE: TaskSettled = { scope: null };
function taskShared(task: IssueRow, row: SharedRow, now: AudienceNow, has: readonly Assignee[]): TaskSettled {
  const is = sharingOfTask(task);
  // In a conversation, or otherwise than the app left it, since a person said so.
  const isTheirs = row.theirs || task.channelId !== null || !sameSharing(is, row.sharedAs);
  const next = taskSharingOf(now, row.people, row.assignedTo);
  const { to, sharedAs, theirs } = settled(isTheirs, is, row.sharedAs, next);
  const scope = scopeOf(task, to, has);
  // Whoever is on it was kept among them by this, and by nobody's choice of who sees it.
  return { scope, theirs, sharedAs: theirs ? sharedAs : sharingOfTask(scope ?? task) };
}

function scopeOf(task: IssueRow, to: Sharing, has: readonly Assignee[]): TaskScope | null {
  if (task.channelId || (to.everyone && !task.restricted)) return null;
  if (to.everyone) return taskScope(to);
  const theirs = has.flatMap(({ type, id }) => (type === "person" ? id : []));
  const audienceUserIds = [...new Set([...to.userIds, ...theirs])].sort();
  const isSame = task.restricted && audienceUserIds.join() === [...task.audienceUserIds].sort().join();
  return isSame ? null : { channelId: null, restricted: true, audienceUserIds };
}
