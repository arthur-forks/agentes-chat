/**
 * An app's page (ADR 0410): who may open it, what its host is told, its calls to the app's tools as the person looking,
 * and what went wrong in it, kept for its builder. The page runs in a sealed frame and reaches nothing but these.
 */
import { createHash } from "node:crypto";
import {
  APP_PAGE_CALLS_A_MINUTE,
  APP_PAGE_ERROR_CHARS,
  APP_PAGE_ERROR_DAYS,
  APP_PAGE_ERRORS,
  APP_PAGE_INPUT_DEPTH,
  APP_PAGE_MESSAGE_BYTES,
  APP_PAGE_REPORTS_A_MINUTE,
  APP_PAGE_STACK_CHARS,
  type AppFailure,
  type RateLimiter,
  retryInSeconds,
} from "@agenteschat/adapters";
import { and, type Database, desc, type Executor, eq, lt, notInArray, schema, sql } from "@agenteschat/db";
import { UUID } from "../authority";
import { ForbiddenError, NotFoundError } from "../errors";
import { requireActiveMembership } from "../organizations";
import { appsPause, orgStanding } from "../standing";
import { type JsonSchema, validateJson } from "../tools/json-schema";
import type { WorkspaceApp } from "./apps";
import { type AppCallDeps, appToolName, callAppTool } from "./call";
import { isUpdating, onceUpdated } from "./migrations";
import { seesAppSql } from "./seen";
import { appVersionFiles, versionOf } from "./versions";

const { users, workspaceAppPageErrors, workspaceApps, workspaceAppVersions } = schema;

export interface AppPageDeps extends Omit<AppCallDeps, "db"> {
  db: Database;
  rateLimiter: RateLimiter;
}

interface Asking {
  orgId: string;
  userId: string;
  /** Its handle, as its address has it, or its id. */
  app: string;
}

/** Why an app is Paused: one of ADR 0414's reasons. `deleting`: the notice is the workspace's own line. */
export type AppPauseReason = NonNullable<ReturnType<typeof appsPause>>;
export interface AppStanding {
  state: "live" | "paused";
  reason?: AppPauseReason;
}

/** Whether the workspace's apps run now, whichever app it is. */
export async function appStanding(db: Database, orgId: string): Promise<AppStanding> {
  const reason = appsPause(await orgStanding(db, orgId));
  return reason ? { state: "paused", reason } : { state: "live" };
}

/** What the host needs to write an app's page and stand around it. */
export interface OpenedApp {
  app: { id: string; handle: string; name: string; draft: boolean };
  viewer: { id: string; name: string; level: "use" | "edit" };
  standing: AppStanding;
  /** Null: there is none to open, for `without`'s reason. */
  page: {
    version: number;
    /** The app's one language (ADR 0416). */
    language: string;
    /** The tools that only read. */
    reads: string[];
    /** The major of the App kit it was built for, and that kit's pieces it takes. */
    kit: number;
    pieces: string[];
    script: string;
  } | null;
  without: "nothing_live" | "no_page" | null;
}

/** The app and its live Version, for a person it is open to. */
async function openTo(db: Database, { orgId, userId, app }: Asking) {
  await requireActiveMembership(db, userId, orgId);
  const [found] = await db
    .select({
      app: workspaceApps,
      version: workspaceAppVersions,
      ownerName: users.name,
      updating: isUpdating,
      open: sql<boolean>`coalesce(${seesAppSql(userId)}, false)`,
    })
    .from(workspaceApps)
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .leftJoin(users, eq(users.id, workspaceApps.ownerUserId))
    .where(
      and(eq(workspaceApps.orgId, orgId), UUID.test(app) ? eq(workspaceApps.id, app) : eq(workspaceApps.handle, app)),
    );
  if (!found) throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
  if (!found.open)
    throw new ForbiddenError("This app isn't open to you", "workspace_app.not_open", {
      app: found.app.name,
      owner: found.ownerName,
    });
  return {
    app: found.app as Pick<WorkspaceApp, "id" | "orgId" | "handle" | "name">,
    version: found.version && versionOf(found.version),
    viewer: { id: userId, name: found.ownerName ?? "", level: "edit" as const },
    updating: found.updating,
  };
}

/** Opens an app's page for one person. Throws `workspace_app.not_found` and, outside its audience, `.not_open`. */
export async function openAppPage(deps: AppPageDeps, asking: Asking): Promise<OpenedApp> {
  const { app, version, viewer } = await openTo(deps.db, asking);
  const standing = await appStanding(deps.db, asking.orgId);
  const [script] = version ? await appVersionFiles(deps, version, "page") : [];
  const { id, handle, name } = app;
  const opened = { app: { id, handle, name, draft: true }, viewer, standing };
  if (!version) return { ...opened, page: null, without: "nothing_live" };
  if (!script || version.madeWith.kit === null) return { ...opened, page: null, without: "no_page" };
  return {
    ...opened,
    page: {
      version: version.number,
      language: version.declaration.language,
      reads: version.declaration.tools.filter(({ kind }) => kind === "read").map(appToolName),
      kit: version.madeWith.kit,
      pieces: version.pieces,
      script: new TextDecoder().decode(script.data),
    },
    without: null,
  };
}

/** A call's answer to a page. The host says a refusal in the viewer's words; an app's own come as it wrote them. */
export type AppPageAnswer = { ok: true; value: unknown } | { ok: false; error: AppFailure };

const refused = (code: string, more: Partial<AppFailure> = {}): AppPageAnswer => ({
  ok: false,
  error: { code, retryable: false, ...more },
});

/** Whether a value nests lists and objects past `most`, without going down into it by calls of its own. */
function valueNestsPast(value: unknown, most: number): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; level.length > 0; depth++) {
    level = level.flatMap((one) => (typeof one === "object" && one !== null ? [Object.values(one)] : [])).flat();
    if (level.length > 0 && depth >= most) return true;
  }
  return false;
}

/**
 * Runs a tool of the app's live Version for the person whose page asks. A refusal is an answer; only an app that isn't
 * theirs, or a workspace they can't use, throws. `watch`: the page keeps the answer fresh, which only a read can be.
 */
export async function callFromPage(
  deps: AppPageDeps,
  asking: Asking,
  call: { tool: string; input: unknown; watch: boolean; signal?: AbortSignal },
): Promise<AppPageAnswer> {
  const open = await openTo(deps.db, asking);
  const { app, viewer } = open;
  // Counted before it waits: a page can ask far more often than it may, and a call that waits looks again and again.
  const rule = { limit: APP_PAGE_CALLS_A_MINUTE, windowMs: 60_000 };
  const { allowed, resetAt } = await deps.rateLimiter.consume(`app-page:${app.id}:${asking.userId}`, rule);
  if (!allowed) {
    return refused("rate_limited", { seconds: retryInSeconds(resetAt), retryable: true });
  }
  const { version, updating } = open.updating ? await onceUpdated(() => openTo(deps.db, asking), call.signal) : open;
  if (updating) return refused("updating", { retryable: true });
  const tool = version?.declaration.tools.find((one) => appToolName(one) === call.tool);
  if (!version || !tool) return refused("unknown_tool");
  if (call.watch && tool.kind !== "read") return refused("not_a_read");
  // Looked at before anything goes down into it: writing or checking what nests too deep can hold the server.
  if (valueNestsPast(call.input, APP_PAGE_INPUT_DEPTH)) return refused("message_too_large", { reason: "depth" });
  const input = call.input ?? {};
  if (Buffer.byteLength(JSON.stringify(input)) > APP_PAGE_MESSAGE_BYTES) return refused("message_too_large");
  if (validateJson(tool.input as JsonSchema, input).length > 0) return refused("invalid_input");
  const { state, reason } = await appStanding(deps.db, asking.orgId);
  if (state === "paused" && tool.kind !== "read") return refused("paused", { reason });
  const answer = await callAppTool(deps, version, tool, {
    kind: tool.kind === "read" ? "read" : "action",
    input,
    caller: { via: "page", person: viewer },
    signal: call.signal,
  });
  return answer.ok ? { ok: true, value: answer.value } : { ok: false, error: answer.error };
}

export type AppPageErrorKind = schema.WorkspaceAppPageErrorKind;
export interface AppPageError {
  kind: AppPageErrorKind;
  message: string;
  stack: string | null;
  route: string;
  version: number;
  times: number;
  firstAt: Date;
  lastAt: Date;
}

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
/** PostgreSQL keeps no NUL, and half of a pair is no letter: a page may write either. */
const clean = (text: string, most: number) => cut(Buffer.from(text.replaceAll("\0", "")).toString(), most);

/** Keeps what went wrong in a page for its builder. False: this person's pages of the app said enough for now. */
export async function reportPageError(
  deps: Pick<AppPageDeps, "db" | "rateLimiter">,
  asking: Asking,
  error: { version: number; kind: AppPageErrorKind; message: string; stack?: string; route: string },
): Promise<boolean> {
  const { app } = await openTo(deps.db, asking);
  const rule = { limit: APP_PAGE_REPORTS_A_MINUTE, windowMs: 60_000 };
  if (!(await deps.rateLimiter.consume(`app-page-error:${app.id}:${asking.userId}`, rule)).allowed) return false;
  const [version] = await deps.db
    .select({ id: workspaceAppVersions.id })
    .from(workspaceAppVersions)
    .where(and(eq(workspaceAppVersions.appId, app.id), eq(workspaceAppVersions.number, error.version)));
  if (!version) return false;
  const message = clean(error.message.trim() || "The page threw nothing it can name", APP_PAGE_ERROR_CHARS);
  const stack = error.stack ? clean(error.stack, APP_PAGE_STACK_CHARS) : null;
  const route = clean(error.route, APP_PAGE_ERROR_CHARS);
  const digest = createHash("sha256")
    .update(JSON.stringify([error.kind, message, stack]))
    .digest("hex");
  await deps.db
    .insert(workspaceAppPageErrors)
    .values({ orgId: app.orgId, appId: app.id, versionId: version.id, digest, kind: error.kind, message, stack, route })
    .onConflictDoUpdate({
      target: [workspaceAppPageErrors.versionId, workspaceAppPageErrors.digest],
      set: { times: sql`${workspaceAppPageErrors.times} + 1`, lastAt: new Date(), route },
    });
  // The oldest go: a page that writes its clock into an error would keep one for each second.
  const newest = deps.db
    .select({ id: workspaceAppPageErrors.id })
    .from(workspaceAppPageErrors)
    .where(eq(workspaceAppPageErrors.appId, app.id))
    .orderBy(desc(workspaceAppPageErrors.lastAt), desc(workspaceAppPageErrors.id))
    .limit(APP_PAGE_ERRORS);
  await deps.db
    .delete(workspaceAppPageErrors)
    .where(and(eq(workspaceAppPageErrors.appId, app.id), notInArray(workspaceAppPageErrors.id, newest)));
  return true;
}

/** What went wrong in an app's pages, the newest first. The caller has found the app as its owner's. */
export async function appPageErrors(
  db: Executor,
  { id, orgId }: Pick<WorkspaceApp, "id" | "orgId">,
  most: number,
): Promise<AppPageError[]> {
  const errors = workspaceAppPageErrors;
  return db
    .select({
      kind: errors.kind,
      message: errors.message,
      stack: errors.stack,
      route: errors.route,
      version: workspaceAppVersions.number,
      times: errors.times,
      firstAt: errors.firstAt,
      lastAt: errors.lastAt,
    })
    .from(errors)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, errors.versionId))
    .where(and(eq(errors.appId, id), eq(errors.orgId, orgId)))
    .orderBy(desc(errors.lastAt), desc(errors.id))
    .limit(most);
}

/** Daily: the errors nobody met again for `APP_PAGE_ERROR_DAYS` go. */
export async function pruneAppPageErrors(db: Database, now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - APP_PAGE_ERROR_DAYS * 86_400_000);
  const gone = await db
    .delete(workspaceAppPageErrors)
    .where(lt(workspaceAppPageErrors.lastAt, before))
    .returning({ id: workspaceAppPageErrors.id });
  return gone.length;
}
