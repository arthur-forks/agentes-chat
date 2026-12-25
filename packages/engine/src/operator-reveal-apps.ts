/**
 * What the reveal door reads of Workspace apps (ADR 0414 §11): what an app is called and says of itself, what it tells
 * agents, the hosts it may call, its code, and what a Durable execution or a call to an App webhook left behind. A row of an
 * App database, a field of an App account, and the path, the headers and the body of a call are read by nobody here.
 */
import { and, asc, type Database, desc, eq, ne, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import type { Find, Found } from "./operator-reveal";
import { inputLines } from "./operator-review";
import { getMembership } from "./organizations";
import { areAppsOn } from "./tools/scopes";
import { readsAllOf } from "./workspace-apps/activity/reader";
import { readableText } from "./workspace-apps/apps";
import { appToolName } from "./workspace-apps/call";
import { readAppFile } from "./workspace-apps/files";
import { type AppLevel, appLevelSql, isThereSql, managesApp } from "./workspace-apps/seen";
import { isRowHeld } from "./workspace-apps/standing";
import { type AppVersion, storedAppFiles, versionOf } from "./workspace-apps/versions";

const {
  workspaceApps,
  workspaceAppExecutionLogs: logs,
  workspaceAppExecutions: executions,
  workspaceAppExecutionSteps: steps,
  workspaceAppHosts,
  workspaceAppVersions,
  workspaceAppWebhookCalls: webhookCalls,
  workspaceAppWebhooks: webhooks,
} = schema;

/** The Durable execution a fault read rests on, with what decides whether it failed. */
export interface FaultExecution {
  id: string;
  appId: string;
  versionId: string;
  webhookCallId: string | null;
  /** When it Halted. Of one that went on past a Step that failed: when it ended, or while it runs when a Step last failed. */
  at: Date;
  /** It is Halted: everything it is about opens. Else a Step of it failed, and that failure alone does. */
  open: boolean;
}

/** An execution that is Halted, or of which a Step failed. Null: there is none of this workspace, or nothing failed. */
export async function faultExecution(db: Database, orgId: string, id: string): Promise<FaultExecution | null> {
  const [found] = await db
    .select({
      ...{ id: executions.id, appId: executions.appId, versionId: executions.versionId, state: executions.state },
      ...{ webhookCallId: executions.webhookCallId, haltedAt: executions.haltedAt, endedAt: executions.endedAt },
      failedAt: sql`(select max(coalesce(s.ended_at, s.created_at)) from ${steps} s
        where s.execution_id = "workspace_app_executions"."id" and s.state = 'failed')`.mapWith((at) =>
        at === null ? null : new Date(at),
      ),
    })
    .from(executions)
    .where(and(eq(executions.id, id), eq(executions.orgId, orgId)));
  if (!found) return null;
  const { state, haltedAt, endedAt, failedAt, ...its } = found;
  const open = state === "halted" && endedAt === null;
  const at = open ? haltedAt : failedAt && (endedAt ?? failedAt);
  return at ? { ...its, open, at } : null;
}

/** An app, with none of its words. */
type App = Pick<typeof workspaceApps.$inferSelect, "id" | "orgId" | "ownerUserId" | "liveVersionId" | "operatorHoldAt">;
/** What a member reads of an app now, by its own rules: null where they aren't let into the workspace. */
async function standingOf(db: Database, app: App, userId: string) {
  const membership = areAppsOn() ? await getMembership(db, userId, app.orgId) : null;
  if (!membership) return null;
  const [found] = await db
    .select({ level: appLevelSql(userId) })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  const manages = managesApp(membership, userId, app.ownerUserId);
  const level = (found?.level ?? null) as AppLevel | null;
  return { level, manages, readsAll: readsAllOf({ manages, level }) };
}
type Standing = NonNullable<Awaited<ReturnType<typeof standingOf>>>;

/** The app of this workspace, and a record of it that opens to a member by `seen` and to an execution by `ofExecution`. */
async function ofApp(
  db: Database,
  orgId: string,
  appId: string,
  its: (app: App) => Promise<
    | (Pick<Found, "has" | "text"> & {
        seen: (who: Standing) => boolean;
        ofExecution?: (ex: FaultExecution) => boolean;
        failure?: boolean;
      })
    | null
  >,
): Promise<Found | null> {
  const [app] = await db
    .select({
      ...{ id: workspaceApps.id, orgId: workspaceApps.orgId, ownerUserId: workspaceApps.ownerUserId },
      ...{ liveVersionId: workspaceApps.liveVersionId, operatorHoldAt: workspaceApps.operatorHoldAt },
    })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId), isThereSql));
  const found = app ? await its(app) : null;
  if (!app || !found) return null;
  const { seen, ofExecution = () => false, failure = false, has, text } = found;
  return {
    ...{ has, text, failure, appId: app.id, direct: false },
    // A confidential thread's run changes no app and starts nothing of one (`confidentialLockAllows`).
    confidential: false,
    seenBy: async (userId) => {
      const who = await standingOf(db, app, userId);
      return who !== null && seen(who);
    },
    ofRun: () => false,
    ofExecution: (ex) => ex.appId === app.id && ofExecution(ex),
  };
}

const manages = (who: Standing) => who.manages;
/** Whoever may have it changed reads its source, as whoever looks after it does. Of one the operator holds, the latter alone. */
const readsSource = (app: App) => (who: Standing) => who.manages || (who.level === "edit" && !isRowHeld(app));

/** The Version whose words are read: the live one, or the newest where none is. */
const offered = (app: App) =>
  app.liveVersionId ? eq(workspaceAppVersions.id, app.liveVersionId) : eq(workspaceAppVersions.appId, app.id);
async function offering(db: Database, app: App): Promise<AppVersion | null> {
  const [row] = await db
    .select()
    .from(workspaceAppVersions)
    .where(offered(app))
    .orderBy(desc(workspaceAppVersions.number))
    .limit(1);
  return row ? versionOf(row) : null;
}
/** Something measured of that Version in the database, with none of its words. */
async function measured<T>(db: Database, app: App, what: SQL<T>) {
  const [row] = await db
    .select({ id: workspaceAppVersions.id, orgId: workspaceAppVersions.orgId, what })
    .from(workspaceAppVersions)
    .where(offered(app))
    .orderBy(desc(workspaceAppVersions.number))
    .limit(1);
  return row ?? null;
}
const declared = workspaceAppVersions.declaration;

const findApp: Find = (db, orgId, { id, field }) =>
  ofApp(db, orgId, id, async (app) => {
    const its = { ofExecution: () => true };
    if (field === "name") {
      const name = async () => {
        const [row] = await db.select({ name: workspaceApps.name }).from(workspaceApps).where(eq(workspaceApps.id, id));
        return row?.name ?? null;
      };
      return { ...its, has: true, text: name, seen: (who) => who.manages || who.level !== null };
    }
    const said = await measured(db, app, sql<boolean>`coalesce(length(${declared}->>'description'), 0) > 0`);
    return {
      ...its,
      has: said?.what ?? false,
      text: async () => (await offering(db, app))?.declaration.description ?? null,
      // Of an app the operator holds, nobody is shown what it says of itself.
      seen: (who) => (who.manages || who.level !== null) && !isRowHeld(app),
    };
  });

const findTool: Find = (db, orgId, { id, seq = 0, field }) =>
  ofApp(db, orgId, id, async (app) => {
    const at = sql`${declared}->'tools'->${seq}::int`;
    const there =
      field === "name"
        ? sql<boolean | null>`jsonb_typeof(${at}) = 'object'`
        : sql<boolean | null>`length(${at}->>'description') > 0`;
    if (!(await measured(db, app, there))?.what) return null;
    const text = async () => {
      const tool = (await offering(db, app))?.declaration.tools?.[seq];
      if (!tool) return null;
      return field === "name" ? [appToolName(tool), tool.title].filter(Boolean).join("\n") : tool.description;
    };
    return { has: true, text, seen: manages };
  });

/** An App skill's file, as `skills/<name>/SKILL.md`. */
export const APP_SKILL_FILE = "^skills/[^/]+/SKILL\\.md$";

const findSkill: Find = (db, orgId, { id, seq = 0 }, { blobs }) =>
  ofApp(db, orgId, id, async (app) => {
    const version = await measured(db, app, sql<null>`null`);
    const files = version ? await storedAppFiles(db, version, "source", "skills/") : [];
    const file = files.filter(({ path }) => new RegExp(APP_SKILL_FILE).test(path))[seq];
    if (!file || !blobs) return null;
    return {
      has: file.size > 0,
      text: async () => readableText(await readAppFile({ blobs }, orgId, file)),
      seen: readsSource(app),
    };
  });

const findHost: Find = (db, orgId, { id, seq = 0 }) =>
  ofApp(db, orgId, id, async (app) => {
    const row = async <T>(what: SQL<T>) => {
      const [found] = await db
        .select({ what })
        .from(workspaceAppHosts)
        .where(and(eq(workspaceAppHosts.appId, app.id), ne(workspaceAppHosts.host, "*")))
        .orderBy(asc(workspaceAppHosts.host))
        .offset(seq)
        .limit(1);
      return found?.what ?? null;
    };
    if (!(await row(sql<boolean>`true`))) return null;
    const text = () => row(sql<string>`${workspaceAppHosts.host}`);
    return { has: true, text, seen: manages, ofExecution: () => true };
  });

/** Whether a failure is written there, which always has words: its code at least. */
const failed = (error: SQL) => sql<boolean>`coalesce(jsonb_typeof(${error}), 'null') <> 'null'`;
const failureText = (error: schema.WorkspaceAppStepError | null | undefined) =>
  error ? [error.code, error.what, error.reason, error.appCode, error.message].filter(Boolean).join(": ") : null;

const findExecution: Find = async (db, orgId, { id, seq, field }) => {
  const [ex] = await db
    .select({
      ...{ appId: executions.appId, state: executions.state },
      halted: failed(sql`${executions.halt}->'error'`),
    })
    .from(executions)
    .where(and(eq(executions.id, id), eq(executions.orgId, orgId)));
  if (!ex) return null;
  const its = { seen: (who: Standing) => who.readsAll, ofExecution: (of: FaultExecution) => of.id === id };
  return ofApp(db, orgId, ex.appId, async () => {
    if (field === "log") {
      const line = sql`from ${logs} l, jsonb_array_elements(l.lines) with ordinality said(line, n)
        where l.execution_id = ${id}::uuid order by l.at, l.id, said.n offset ${seq ?? 0} limit 1`;
      const [there] = rowsOf<{ has: boolean }>(
        await db.execute(sql`select length(said.line->>'text') > 0 as has ${line}`),
      );
      if (!there) return null;
      const read = async () =>
        rowsOf<{ text: string }>(
          await db.execute(sql`select concat(said.line->>'level', ': ', said.line->>'text') as text ${line}`),
        )[0]?.text ?? null;
      return { ...its, has: there.has, text: read };
    }
    if (seq === undefined) {
      const text = async () => {
        const [row] = await db.select({ halt: executions.halt }).from(executions).where(eq(executions.id, id));
        return failureText(row?.halt?.error);
      };
      return { ...its, has: ex.halted, failure: ex.state === "halted", text };
    }
    const [step] = await db
      // One that is to be tried again has failed only in its last try.
      .select({
        ...{ id: steps.id, state: steps.state },
        has: failed(sql`coalesce(${steps.error}, ${steps.tries}->-1->'error')`),
      })
      .from(steps)
      .where(eq(steps.executionId, id))
      .orderBy(steps.id)
      .offset(seq)
      .limit(1);
    if (!step) return null;
    const text = async () => {
      const [row] = await db
        .select({ error: steps.error, tries: steps.tries })
        .from(steps)
        .where(eq(steps.id, step.id));
      return failureText(row?.error ?? row?.tries.at(-1)?.error);
    };
    return { ...its, has: step.has, failure: step.state === "failed", text };
  });
};

/** Of a call to a webhook, everything but its path, its headers and its body. */
async function callRecord(db: Database, id: string): Promise<string | null> {
  const [found] = await db
    .select({ call: webhookCalls, webhook: webhooks.name })
    .from(webhookCalls)
    .innerJoin(webhooks, eq(webhooks.id, webhookCalls.webhookId))
    .where(eq(webhookCalls.id, id));
  if (!found) return null;
  const { state, why, method, status, receivedAt, endedAt, times, attempts, bodyBytes, error } = found.call;
  return inputLines({
    ...{ webhook: found.webhook, method, receivedAt: receivedAt.toISOString() },
    ...{ state, status, times, attempts, bodyBytes },
    ...(endedAt ? { endedAt: endedAt.toISOString() } : {}),
    ...(why ? { why } : {}),
    ...(error ? { error: failureText(error) } : {}),
  });
}
const findWebhookCall: Find = async (db, orgId, { id }) => {
  const [call] = await db
    .select({ appId: webhookCalls.appId })
    .from(webhookCalls)
    .where(and(eq(webhookCalls.id, id), eq(webhookCalls.orgId, orgId)));
  if (!call) return null;
  return ofApp(db, orgId, call.appId, async () => ({
    has: true,
    text: () => callRecord(db, id),
    seen: (who) => who.readsAll,
    ofExecution: (ex) => ex.webhookCallId === id,
  }));
};

const findVersion: Find = (db, orgId, { id, seq = 0, field, file: at = 0 }, { blobs }) =>
  ofApp(db, orgId, id, async (app) => {
    const [version] = await db
      .select({ id: workspaceAppVersions.id, orgId: workspaceAppVersions.orgId })
      .from(workspaceAppVersions)
      .where(and(eq(workspaceAppVersions.appId, app.id), eq(workspaceAppVersions.number, seq)));
    if (!version || !blobs) return null;
    const its = { seen: readsSource(app), ofExecution: (ex: FaultExecution) => ex.versionId === version.id };
    if (field === "files") {
      const text = async () =>
        (await storedAppFiles(db, version, "source")).map(({ path, size }, n) => `${n}: ${path} (${size})`).join("\n");
      // A Version is made of a source.
      return { ...its, has: true, text };
    }
    const file = (await storedAppFiles(db, version, "source"))[at];
    if (!file) return null;
    // A file that isn't text (a picture) has no words to read.
    return {
      ...its,
      has: file.size > 0,
      text: async () => readableText(await readAppFile({ blobs }, orgId, file)) ?? "",
    };
  });

export const APP_FIND = {
  app: findApp,
  app_tool: findTool,
  app_skill: findSkill,
  app_host: findHost,
  app_execution: findExecution,
  app_webhook_call: findWebhookCall,
  app_version: findVersion,
};
