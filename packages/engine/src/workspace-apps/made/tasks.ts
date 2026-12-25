/**
 * A task an app makes, changes and deletes (ADR 0409 §9): for a person of its audience, or in a channel it posts in. It is
 * written here and not by `createIssue` and `updateIssue`, so it wakes nobody: no agent has it from the app, no routine
 * hears of it, no task that waits for it begins, and nothing the app does to it reaches the right hand.
 */
import { and, eq, schema, sql, type Transaction } from "@agenteschat/db";
import { type Assignee, assigneesOfIssue, setAssignees } from "../../issue-assignees";
import { topRank } from "../../issue-columns";
import {
  addActivity,
  announceIssue,
  checkDate,
  cleanLabels,
  type IssuePriority,
  type IssueRow,
  type IssueStatus,
  insertIssue,
  publishToTaskReaders,
  STATUS_WORDS,
  type TaskScope,
  taskAudienceOf,
  tiedPeople,
} from "../../issues";
import { clearIssueNotifications } from "../../notifications";
import { enqueueIndex } from "../../search";
import { syncWikiLinks } from "../../wiki-links";
import { NotTaken } from "../app-files/path";
import type { AppRef } from "../database";
import { keepReceipt } from "../executions/state";
import type { PlaceNeed } from "../places/approved";
import type { AppPlacesDeps } from "../places/ask";
import { peopleOf, seesChannel } from "../places/people";
import { postsIn } from "../places/readable";
import { placeToPost } from "../posts/post";
import { audienceNow, chosenPeople, type Sharing, taskSharingOf } from "./audience";
import { madeBySql } from "./author";
import { auditMade, beginMaking, isSealedTalk, type MadeRow, type Making, made, NoSuchMade, ownMade } from "./state";

const { calendarEvents, issueActivity, issues, agentRuns, agentWorks, wikiLinks } = schema;

export interface TaskGiven {
  title: string;
  /** Markdown. */
  description?: string;
  /** A person's id. Null: nobody has it any more. */
  for?: string | null;
  /** `YYYY-MM-DD`. */
  due?: string | null;
  priority?: IssuePriority;
  labels?: string[];
}

export const taskScope = ({ everyone, userIds }: Sharing): TaskScope => ({
  channelId: null,
  restricted: !everyone,
  audienceUserIds: everyone ? [] : userIds,
});
export const sharingOfTask = (task: TaskScope): Sharing => ({
  everyone: !task.restricted,
  userIds: task.restricted ? task.audienceUserIds : [],
  roleIds: [],
});

/** Somebody who may be given it: of the audience, and a reader of its channel where it is in one. */
export async function requirePerson(tx: Transaction, app: AppRef, id: string, channelId: string | null): Promise<void> {
  const [person] = await peopleOf(tx, app, [id]);
  if (!person) throw new NotTaken(`${JSON.stringify(id)} is nobody in the app's audience`);
  if (channelId && !(await seesChannel(tx, { channelId }, id)))
    throw new NotTaken(`${JSON.stringify(id)} doesn't read that channel`);
}

const isPerson = (id: string): Assignee => ({ type: "person", id });

/** The answer as JSON. `place`: the channel it is in, as the app declares it. */
export async function makeTask(
  deps: AppPlacesDeps,
  app: AppRef,
  { place: declared, ...given }: TaskGiven & { sharedWith?: string[]; place?: PlaceNeed },
  how: Making,
): Promise<string> {
  const written = await deps.db.transaction(async (tx) => {
    const begun = await beginMaking(tx, app, "tasks", how, { isNew: true });
    if ("before" in begun) return begun;
    const channelId = declared ? (await placeToPost(tx, app, declared)).channelId : null;
    const has = given.for ?? null;
    if (has) await requirePerson(tx, app, has, channelId);
    const now = await audienceNow(tx, app);
    // Whoever has it is among whom it is for.
    const chosen = chosenPeople(now, given.sharedWith);
    const people = chosen && has ? [...new Set([...chosen, has])].sort() : chosen;
    const sharedAs = channelId ? null : taskSharingOf(now, people, has);
    const { orgId } = app;
    const row = await insertIssue(
      tx,
      {
        ...{ orgId, title: given.title, description: given.description ?? "", priority: given.priority ?? "normal" },
        ...{ labels: cleanLabels(given.labels) ?? [], dueDate: checkDate(given.due) ?? null },
        ...(sharedAs ? taskScope(sharedAs) : { channelId }),
      },
      {
        author: { type: "app", id: app.id },
        source: { type: "app", appId: app.id },
        assignees: has ? [isPerson(has)] : [],
      },
    );
    const { id, number } = row;
    const its = { id, issueId: id, orgId, appId: app.id, appName: begun.its.name, assignedTo: has };
    const left = { sharedAs, settledAs: now.digest, leftAt: row.updatedAt };
    await tx.insert(made).values({ ...its, ...left, people, createdAt: how.now() });
    await auditMade(tx, begun.its, "made", { what: "tasks", id, by: how.by });
    const answer = JSON.stringify({ id, number });
    if (how.once) await keepReceipt(tx, orgId, how.once, answer);
    return { answer, row };
  });
  if ("before" in written) return written.before;
  await announceIssue(deps, written.row, "issue.created");
  return written.answer;
}

const ownTask = async (tx: Transaction, app: AppRef, id: string): Promise<{ row: MadeRow; task: IssueRow | null }> => {
  const row = await ownMade(tx, app, "tasks", id);
  const [task] = await tx
    .select()
    .from(issues)
    .where(and(eq(issues.id, id), eq(issues.orgId, app.orgId)))
    .for("no key update");
  // Made in a channel that was taken from the app since, it is that channel's.
  if (task && !row.sharedAs && !(task.channelId && (await postsIn(tx, app, task.channelId))))
    throw new NotTaken("the app no longer posts in that task's channel");
  if (task && (await isSealedTalk(tx, app.orgId, task.conversationChannelId)))
    throw new NotTaken("that task is closed to the app");
  return { row, task: task ?? null };
};
const isOwn = (app: AppRef, id: string) => and(eq(issues.id, id), madeBySql(sql`${issues.id}`, app.id));

export type TaskPatch = Partial<TaskGiven> & { status?: IssueStatus };

/** Nobody but the app changed the task's row since. Some changes, a label's for one, leave no line in its history. */
export const isAsLeft = ({ leftAt }: MadeRow, task: IssueRow) => leftAt?.getTime() === task.updatedAt.getTime();

/** What the patch changes of the task, and the lines its history says of it. */
function changesOf(task: IssueRow, patch: TaskPatch) {
  const set: Partial<typeof issues.$inferInsert> = {};
  const events: { text: string; event: string; data?: Record<string, unknown> }[] = [];
  const { title, description, status, priority } = patch;
  if (title !== undefined && title !== task.title) {
    set.title = title;
    events.push({ text: "renamed the issue", event: "renamed" });
  }
  if (description !== undefined && description !== task.description) {
    set.description = description;
    events.push({ text: "edited the description", event: "description_changed" });
  }
  if (status && status !== task.status) {
    // On top of the first column of its stage.
    Object.assign(set, { status, columnId: null, boardRank: topRank() });
    const data = { from: task.status, to: status };
    events.push({ text: `changed the status to ${STATUS_WORDS[status]}`, event: "status_changed", data });
  }
  if (priority && priority !== task.priority) {
    set.priority = priority;
    events.push({ text: "changed the priority", event: "priority_changed", data: { to: priority } });
  }
  const due = checkDate(patch.due);
  if (due !== undefined && due !== task.dueDate) {
    set.dueDate = due;
    const text = due ? `set the due date to ${due}` : "removed the due date";
    events.push({ text, event: "due_date", data: { dueDate: due } });
  }
  const labels = cleanLabels(patch.labels);
  if (labels && labels.join("\n") !== task.labels.join("\n")) set.labels = labels;
  return { set, events };
}

/** Who has the task once the app's own person is another one. Whoever a person put on it stays. */
function handedTo(list: readonly Assignee[], from: string | null, to: string | null): Assignee[] {
  const rest = list.filter(({ type, id }) => type !== "person" || (id !== from && id !== to));
  return to ? [isPerson(to), ...rest] : rest;
}

export async function updateTask(
  deps: AppPlacesDeps,
  app: AppRef,
  id: string,
  patch: TaskPatch,
  how: Making,
): Promise<void> {
  const changed = await deps.db.transaction(async (tx) => {
    const begun = await beginMaking(tx, app, "tasks", how, { isNew: false });
    if ("before" in begun) return null;
    const { row, task } = await ownTask(tx, app, id);
    if (!task) throw new NoSuchMade("tasks", id);
    const { set, events } = changesOf(task, patch);
    const to = patch.for === undefined ? row.assignedTo : patch.for;
    const had = await assigneesOfIssue(tx, id);
    if (to !== row.assignedTo) {
      if (to) await requirePerson(tx, app, to, task.channelId);
      const isOn = (person: string) => had.some(({ type, id }) => type === "person" && id === person);
      const onIt = (person: string, removed: boolean) =>
        events.push({
          text: removed ? "removed an assignee" : "assigned the issue",
          ...{ event: "assigned", data: { assignee: isPerson(person), ...(removed ? { removed } : {}) } },
        });
      if (row.assignedTo && isOn(row.assignedTo)) onIt(row.assignedTo, true);
      if (to && !isOn(to)) onIt(to, false);
      await setAssignees(tx, { id, orgId: app.orgId }, handedTo(had, row.assignedTo, to));
      // Whoever has it is among whom it is for. Who had it before still sees it.
      const withThem = (list: readonly string[]) => [...new Set([...list, ...(to ? [to] : [])])].sort();
      if (task.restricted) set.audienceUserIds = withThem(task.audienceUserIds);
      const people = row.people && withThem(row.people);
      const sharedAs =
        row.sharedAs && !row.sharedAs.everyone
          ? { ...row.sharedAs, userIds: withThem(row.sharedAs.userIds) }
          : row.sharedAs;
      await tx.update(made).set({ people, sharedAs, assignedTo: to }).where(eq(made.id, id));
    }
    if (how.once) await keepReceipt(tx, app.orgId, how.once, "null");
    if (Object.keys(set).length === 0 && events.length === 0) return null;
    const [updated] = await tx
      .update(issues)
      .set({ ...set, updatedAt: new Date() })
      .where(isOwn(app, id))
      .returning();
    if (!updated) throw new NoSuchMade("tasks", id);
    if (isAsLeft(row, task)) await tx.update(made).set({ leftAt: updated.updatedAt }).where(eq(made.id, id));
    for (const event of events)
      await addActivity(tx, updated, { kind: "event", author: { type: "app", id: app.id }, ...event });
    await enqueueIndex(tx, { orgId: app.orgId, kind: "issue", sourceId: id });
    if (set.description !== undefined)
      await syncWikiLinks(tx, app.orgId, { type: "issue", id, channelId: updated.channelId }, updated.description);
    await auditMade(tx, begun.its, "made_changed", { what: "tasks", id, by: how.by });
    return updated;
  });
  if (changed) await announceIssue(deps, changed, "issue.updated");
}

/** Over a task: nobody but the app has a line in its history, and nothing hangs on it. */
const aloneSql = sql`${issues.conversationChannelId} is null
  and not exists (select 1 from ${issues} s where s.parent_issue_id = ${issues}.id or s.after_issue_id = ${issues}.id)
  and not exists (select 1 from ${issueActivity} v where v.issue_id = ${issues}.id and v.author_type <> 'app')
  and not exists (select 1 from ${agentRuns} r where r.issue_id = ${issues}.id)
  and not exists (select 1 from ${agentWorks} k where k.issue_id = ${issues}.id)
  and not exists (select 1 from ${calendarEvents} e where e.issue_id = ${issues}.id)`;

/**
 * Deletes a task for good while it is the app's alone. One that somebody worked on is theirs too by then: it is canceled,
 * with what they wrote where it was.
 */
export async function deleteTask(deps: AppPlacesDeps, app: AppRef, id: string, how: Making): Promise<void> {
  const { orgId } = app;
  const outcome = await deps.db.transaction(async (tx) => {
    const begun = await beginMaking(tx, app, "tasks", how, { isNew: false });
    if ("before" in begun) return null;
    const { row, task } = await ownTask(tx, app, id);
    if (how.once) await keepReceipt(tx, orgId, how.once, "null");
    if (!task) return null;
    // Before it goes: a task's people are read from its row.
    const [gone] = isAsLeft(row, task)
      ? await tx
          .delete(issues)
          .where(and(isOwn(app, id), aloneSql))
          .returning()
      : [];
    let canceled: IssueRow | undefined;
    if (gone) await tx.delete(wikiLinks).where(and(eq(wikiLinks.fromType, "issue"), eq(wikiLinks.fromId, id)));
    else if (task.status !== "canceled") {
      [canceled] = await tx
        .update(issues)
        .set({ status: "canceled", columnId: null, boardRank: topRank(), updatedAt: new Date() })
        .where(isOwn(app, id))
        .returning();
      const data = { from: task.status, to: "canceled" };
      const text = `changed the status to ${STATUS_WORDS.canceled}`;
      if (canceled)
        await addActivity(tx, canceled, {
          ...{ kind: "event", author: { type: "app", id: app.id }, text, event: "status_changed", data },
        });
    }
    if (!gone && !canceled) return null;
    await enqueueIndex(tx, { orgId, kind: "issue", sourceId: id });
    await auditMade(tx, begun.its, gone ? "made_deleted" : "made_changed", {
      ...{ what: "tasks", id, by: how.by },
    });
    return { gone, canceled };
  });
  if (outcome?.canceled) await announceIssue(deps, outcome.canceled, "issue.updated");
  if (!outcome?.gone) return;
  const { gone } = outcome;
  await clearIssueNotifications(deps, orgId, [id]);
  const readers = { channelId: gone.channelId, audience: taskAudienceOf(gone, await tiedPeople(deps.db, [gone])) };
  await publishToTaskReaders(deps, orgId, readers, { type: "issue.deleted", issueId: id, number: gone.number });
}
