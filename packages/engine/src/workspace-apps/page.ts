/**
 * An app's page (ADR 0410): who may open it, what its host is told, its calls to the app's tools as the person looking,
 * and what went wrong in it, kept for its builder. The page runs in a sealed frame and reaches nothing but these.
 */
import { createHash } from "node:crypto";
import {
  APP_FILE_REF_FRESH_MS,
  APP_INPUT_DEPTH,
  APP_PAGE_CALLS_A_MINUTE,
  APP_PAGE_ERROR_CHARS,
  APP_PAGE_ERROR_DAYS,
  APP_PAGE_ERRORS,
  APP_PAGE_MESSAGE_BYTES,
  APP_PAGE_REPORTS_A_MINUTE,
  APP_PAGE_STACK_CHARS,
  APP_PAGE_WATCH_RUNS_A_MINUTE,
  type AppFailure,
  type RateLimiter,
  retryInSeconds,
} from "@agenteschat/adapters";
import { and, type Database, desc, type Executor, eq, isNotNull, lt, notInArray, schema, sql } from "@agenteschat/db";
import { UUID } from "../authority";
import { ConflictError, ForbiddenError, NotFoundError, TooManyError } from "../errors";
import { requireActiveMembership } from "../organizations";
import { type JsonSchema, validateJson } from "../tools/json-schema";
import { type AppLendingAsk, holdsOf, lendingAsked } from "./accounts/own";
import type { WorkspaceApp } from "./apps";
import { type AppCallDeps, appToolName, callAppTool, valueNestsPast } from "./call";
import type { AppDatabases } from "./database";
import { type AppRef, appItself } from "./database/records";
import { AppFilesLostError } from "./files";
import { isUpdating, onceUpdated } from "./migrations";
import { readyVersion } from "./publish";
import { type AppLevel, appLevelSql, appNamed, asksSql, isDraftSql, managesApp } from "./seen";
import { type AppStanding, type AppState, appHeld, isAppHeld, stateColumns, stateOf } from "./standing";
import { type TestOfPage, testOfPage } from "./tests/pairing";
import { isKept } from "./upgrades/served";
import { type AppVersion, appVersionFiles, testedAs, versionOf } from "./versions";
import type { AppWatchers, HeldWatch } from "./watchers";
import { whileAllowed } from "./while-allowed";

const {
  users,
  workspaceAppPageErrors,
  workspaceAppRevisions,
  workspaceApps,
  workspaceAppTestRecords: testRecords,
  workspaceAppVersions,
} = schema;

export interface AppPageDeps extends Omit<AppCallDeps, "db"> {
  db: Database;
  rateLimiter: RateLimiter;
  appDatabases?: (Pick<AppDatabases, "run" | "written"> & Partial<Pick<AppDatabases, "changed">>) | null;
  watchers: Pick<AppWatchers, "seal" | "stale" | "inLine">;
}

export interface AppPageAsking {
  orgId: string;
  userId: string;
  /** Its handle, as its address has it, or its id. Of a page opened as a test, the test's own id (`tests/page.ts`). */
  app: string;
  /** What the host of a test's page plays. The app's own page has no such thing: there it is as if left out. */
  played?: {
    /** The Test run the page was opened as. */
    run?: string;
    /** Who is looking, as the code is told it. What the person may really do stays as it is. */
    level?: AppLevel;
  };
  /** An agent's look at it (`looks/state.ts`): of the live app nothing that changes something is run. */
  isLook?: boolean;
}
/** Why a call that changes something wasn't run: nothing is wrong with the tool's code. */
export const LOOK_ONLY = "look";

/** What the host needs to write an app's page and stand around it. */
export interface OpenedApp {
  app: { id: string; handle: string; name: string; draft: boolean };
  viewer: { id: string; name: string; level: AppLevel };
  /** Whether the viewer shares it and takes that back: its owner, and whoever manages the workspace's apps. */
  manages: boolean;
  /** Whether it asks to reach something now, for whoever manages it. */
  asks: boolean;
  /** What it asks the viewer to lend it, and hasn't been given (ADR 0409 §8). Null: nothing. */
  lending: AppLendingAsk | null;
  /** Whether it asks people for something of theirs, or holds something of the viewer's: they may look at what. */
  holds: boolean;
  /** The number of a newer Version that could go live, for whoever may read it. */
  ready: number | null;
  standing: AppState;
  /** Null: nobody's, once their account is gone. */
  owner: { id: string; name: string } | null;
  /** Of a page opened as a test, what only its host knows (ADR 0412 §9). Null: it is the app's own page. */
  test: TestOfPage | null;
  /** For its host to hold beside the page's Watches: out of date once `appPageNow` may say something else. */
  seen: string;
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
  without: "archived" | "held" | "nothing_live" | "no_page" | "files_lost" | "needs_update" | null;
}

/** The app, or a test of it, as whoever may open it has it. */
interface OpenApp {
  /** With `test`: `id` is the test's own, by which all it keeps is apart, and the handle and the name are the app's. */
  app: Pick<WorkspaceApp, "id" | "orgId" | "handle" | "name"> & Pick<AppRef, "test">;
  /** The one its page is of: the live one, or the one that is tried. */
  version: AppVersion | null;
  viewer: OpenedApp["viewer"];
  draft: boolean;
  manages: boolean;
  asks: boolean;
  /** Its tables are being changed right now. */
  updating: boolean;
  revision: number;
  standing: AppState;
  owner: OpenedApp["owner"];
}

/** The app and its live Version, for a person it is open to. Throws where it isn't, or is gone. */
export async function openAppTo(db: Database, asking: AppPageAsking): Promise<OpenApp> {
  const { orgId, userId, app } = asking;
  const membership = await requireActiveMembership(db, userId, orgId);
  const [found] = await db
    .select({
      app: workspaceApps,
      version: workspaceAppVersions,
      ownerId: users.id,
      ownerName: users.name,
      viewerName: sql<string>`(select viewer.name from ${users} viewer where viewer.id = ${userId})`,
      updating: isUpdating,
      level: appLevelSql(userId),
      draft: isDraftSql,
      asks: asksSql,
      revision: workspaceAppRevisions.revision,
      ...stateColumns(),
    })
    .from(workspaceApps)
    .leftJoin(workspaceAppRevisions, eq(workspaceAppRevisions.appId, workspaceApps.id))
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .leftJoin(users, eq(users.id, workspaceApps.ownerUserId))
    .where(appNamed(orgId, app));
  if (!found) {
    const test = UUID.test(app) && (await openTestTo(db, asking));
    if (test) return test;
    throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
  }
  if (!found.level) throw notOpen(found.app.name, found.ownerName);
  const { id, handle, name } = found.app;
  return {
    app: { id, orgId, handle, name },
    version: found.version && versionOf(found.version),
    viewer: { id: userId, name: found.viewerName, level: found.level },
    draft: found.draft,
    manages: managesApp(membership, userId, found.app.ownerUserId),
    asks: found.asks,
    updating: found.updating,
    revision: found.revision ?? 0,
    standing: stateOf(found),
    owner: found.ownerId === null ? null : { id: found.ownerId, name: found.ownerName ?? "" },
  };
}

const notOpen = (app: string, owner: string | null) =>
  new ForbiddenError("This app isn't open to you", "workspace_app.not_open", { app, owner });

/**
 * A test of a Version by its own id (ADR 0412 §9), for a person who may have its app changed: whoever is out of the edit
 * level is out of the test as well, by the look every call takes. Null: there is no such test.
 */
async function openTestTo(db: Database, asking: AppPageAsking): Promise<OpenApp | null> {
  const { orgId, userId, played = {} } = asking;
  const run = played.run && UUID.test(played.run) ? played.run : null;
  const [found] = await db
    .select({
      id: workspaceApps.id,
      of: workspaceApps.testOf,
      deletedAt: workspaceApps.deletedAt,
      version: workspaceAppVersions,
      updating: isUpdating,
      revision: workspaceAppRevisions.revision,
      // Another's run, or one of another test, is none of theirs to act under.
      isTheirs: sql<boolean>`exists (select 1 from ${testRecords} ran where ran.id = ${run}::uuid
        and ran.app_id = ${workspaceApps.id} and ran.what = 'run' and ran.said->'by'->>'userId' = ${userId})`,
      ...stateColumns(),
    })
    .from(workspaceApps)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .leftJoin(workspaceAppRevisions, eq(workspaceAppRevisions.appId, workspaceApps.id))
    .where(and(eq(workspaceApps.orgId, orgId), eq(workspaceApps.id, asking.app), isNotNull(workspaceApps.testOf)));
  if (!found?.of) return null;
  const itself = await openAppTo(db, { orgId, userId, app: found.of });
  if (itself.viewer.level !== "edit") throw notOpen(itself.app.name, itself.owner?.name ?? null);
  if (found.deletedAt) throw new NotFoundError("This test is over", "workspace_app.test_over");
  const version = testedAs(versionOf(found.version), found.id, found.isTheirs && run ? run : undefined);
  return {
    ...itself,
    app: { ...itself.app, id: found.id, test: version.test },
    version,
    viewer: { ...itself.viewer, level: played.level ?? itself.viewer.level },
    updating: found.updating,
    revision: found.revision ?? 0,
    // It follows the app's own by itself (`standing.ts`).
    standing: stateOf(found),
  };
}

/** Nothing is asked for a page that isn't drawn. */
export function requireDrawn(standing: AppStanding) {
  if (standing.state === "archived") throw new ConflictError("This app is archived", "workspace_app.archived");
  if (isAppHeld(standing)) throw appHeld();
}
/** Counts one of what the person's pages of an app ask for in a minute, a test's among them, and refuses the one too many. */
export async function countOfPage(
  { rateLimiter }: Pick<AppPageDeps, "rateLimiter">,
  { app, userId }: { app: AppRef; userId: string },
  [what, limit]: [string, number],
) {
  const key = `${what}:${appItself(app).id}:${userId}`;
  const { allowed, resetAt } = await rateLimiter.consume(key, { limit, windowMs: 60_000 });
  if (!allowed)
    throw new TooManyError("The page asked too often", "rate_limited", { seconds: retryInSeconds(resetAt) });
}

/** Why it isn't open to the person any more. Null: it is. */
export const appClosedTo = (db: Database, asking: AppPageAsking): Promise<Error | null> =>
  openAppTo(db, asking).then(
    () => null,
    (error) => {
      if (error instanceof ForbiddenError || error instanceof NotFoundError) return error;
      throw error;
    },
  );

/** All that stands around its page, which may change while that is open. */
async function around(deps: AppPageDeps, asking: AppPageAsking) {
  const { app, version, viewer, draft, manages, asks, revision, standing, owner } = await openAppTo(deps.db, asking);
  const { id, handle, name } = app;
  const seen = sealPage(deps, app, viewer.id, revision);
  const isHeld = isAppHeld(standing);
  const reads = !isHeld && !app.test && (manages || viewer.level === "edit");
  const ready = reads ? await readyVersion(deps.db, app, version) : null;
  // What a person lends they lend to the app, on its own page (ADR 0409 §8). A test says no more than that it has none.
  if (app.test && version) {
    const none = { manages: false, asks: false, lending: null, holds: false, ready };
    const test = await testOfPage(deps.db, app, version, asking.played?.run ?? null);
    return { opened: { app: { id, handle, name, draft }, viewer, ...none, test, standing, owner, seen }, version };
  }
  const [lending, holds] = await Promise.all([
    lendingAsked(deps.db, app, version?.declaration ?? { accounts: {} }, viewer.id, standing),
    holdsOf(deps.db, app, version?.declaration ?? null, viewer.id),
  ]);
  const around = {
    viewer,
    manages,
    asks: manages && asks && !isHeld,
    lending,
    holds,
    ready,
    test: null,
    standing,
    owner,
    seen,
  };
  const opened = { app: { id, handle, name, draft }, ...around };
  return { opened, version };
}

/** Opens an app's page for one person. Throws `workspace_app.not_found` and, outside its audience, `.not_open`. */
export async function openAppPage(deps: AppPageDeps, asking: AppPageAsking): Promise<OpenedApp> {
  const { opened, version } = await around(deps, asking);
  // Its host draws the notice and nothing of the app's: the page itself may be the harm (ADR 0410 §2).
  if (isAppHeld(opened.standing)) return { ...opened, page: null, without: "held" };
  if (opened.standing.state === "archived") return { ...opened, page: null, without: "archived" };
  if (!version) return { ...opened, page: null, without: "nothing_live" };
  const read = await appVersionFiles(deps, version, "page").catch((error) => {
    if (error instanceof AppFilesLostError) return null;
    throw error;
  });
  // Paused for it by now.
  if (!read) return { ...(await around(deps, asking)).opened, page: null, without: "files_lost" };
  const [script] = read;
  if (!script || version.madeWith.kit === null) return { ...opened, page: null, without: "no_page" };
  // Its App kit is no longer kept (ADR 0410 §9). What the app does without its page goes on.
  if (!(await isKept(deps.db, "kit", version.madeWith.kit))) return { ...opened, page: null, without: "needs_update" };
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

/** No table is the page's own: only what changes everything is news to it. */
const sealPage = (
  { watchers }: AppPageDeps,
  { id, orgId }: Pick<WorkspaceApp, "id" | "orgId">,
  userId: string,
  at: number,
) => watchers.seal({ orgId, appId: id, userId }, { revision: at, tables: [] });

/** What the host of an open page asks when it hears that something about the app itself may have changed. */
export async function appPageNow(
  deps: AppPageDeps,
  asking: AppPageAsking,
): Promise<Omit<OpenedApp, "page" | "without"> & { version: number | null }> {
  const { opened, version } = await around(deps, asking);
  return { ...opened, version: version?.number ?? null };
}

/** A call's answer to a page. The host says a refusal in the viewer's words; an app's own come as it wrote them. */
export type AppPageAnswer = { ok: true; value: unknown } | { ok: false; error: AppFailure };

const refused = (code: string, more: Partial<AppFailure> = {}): AppPageAnswer => ({
  ok: false,
  error: { code, retryable: false, ...more },
});

/** What the page's host alone is told with an answer. */
export interface AppPageNews {
  /** With a Watch's: what it was read from, sealed, for the host to hold. */
  seen?: string;
  /** With a Watch's that shows files: in how many seconds to run it again, for what stands for them ends (ADR 0415 §5). */
  again?: number;
  /** With a call's that ran: the held Watches to run again. Left out: nobody can say, so all of them. */
  stale?: number[];
}

/**
 * Runs a tool of the app's live Version for the person whose page asks. A refusal is an answer; only an app that isn't
 * theirs, or a workspace they can't use, throws. `watch`: the page keeps the answer fresh, which only a read can be.
 * `first`: somebody waits for that answer. `held`: the page's Watches, to hear which of them the call put out of date.
 */
export async function callFromPage(
  deps: AppPageDeps,
  asking: AppPageAsking,
  call: {
    tool: string;
    input: unknown;
    watch: boolean;
    first?: boolean;
    held?: readonly HeldWatch[];
    signal?: AbortSignal;
  },
): Promise<AppPageAnswer & AppPageNews> {
  const open = await openAppTo(deps.db, asking);
  const { app } = open;
  const reader = { orgId: app.orgId, appId: app.id, userId: asking.userId };
  // Counted before it waits: a page can ask far more often than it may, and a call that waits looks again and again.
  // Watches apart: what others change must not use up what the person may do.
  const [counted, limit] = call.watch
    ? ["app-page-watch", APP_PAGE_WATCH_RUNS_A_MINUTE]
    : ["app-page", APP_PAGE_CALLS_A_MINUTE];
  const rule = { limit, windowMs: 60_000 };
  // A test has no allowance of its own (ADR 0412 §5).
  const { id: itself } = appItself(app);
  const { allowed, resetAt } = await deps.rateLimiter.consume(`${counted}:${itself}:${asking.userId}`, rule);
  if (app.test) await noteTestUsed(deps.db, app);
  /** Refused before its code is asked, where the App sandbox's own count doesn't see it. */
  const counts = (answer: AppPageAnswer) => {
    if (!answer.ok) deps.appSandbox.meter?.refused(app, answer.error);
    return answer;
  };
  if (!allowed) {
    return counts(refused("rate_limited", { seconds: retryInSeconds(resetAt), retryable: true }));
  }
  if (!call.watch) {
    const { answer, ran } = await runFromPage(deps, asking, open, call);
    if (!ran) return answer;
    const kept = await deps.appDatabases?.written(app.id);
    return kept === false ? answer : { ...answer, stale: await deps.watchers.stale(reader, call.held ?? []) };
  }
  const tables = new Set<string>();
  const reads = (names: string[]) => {
    for (const name of names) tables.add(name);
  };
  let again: number | undefined;
  const shows = () => {
    again = APP_FILE_REF_FRESH_MS / 1000;
  };
  const { answer, revision } = (await deps.watchers.inLine(itself, call, async (waited) =>
    runFromPage(deps, asking, waited ? await openAppTo(deps.db, asking) : open, call, { reads, shows }),
  )) ?? {
    answer: counts(refused("limit_reached", { what: "calls_in_flight", retryable: true })),
    revision: open.revision,
  };
  // One that failed, or read no table, may have another answer after any change.
  const known = answer.ok && tables.size > 0;
  return { ...answer, again, seen: deps.watchers.seal(reader, { revision, tables: known ? [...tables] : null }) };
}

/** How long a test's use may go unwritten: it ends after days without any. */
const TEST_USED_EVERY = sql`interval '1 minute'`;
const noteTestUsed = (db: Database, { id }: Pick<AppRef, "id">) =>
  db
    .update(workspaceApps)
    .set({ testUsedAt: sql`now()` })
    .where(and(eq(workspaceApps.id, id), sql`${workspaceApps.testUsedAt} < now() - ${TEST_USED_EVERY}`));

async function runFromPage(
  deps: AppPageDeps,
  asking: AppPageAsking,
  opened: Awaited<ReturnType<typeof openAppTo>>,
  call: { tool: string; input: unknown; watch: boolean; signal?: AbortSignal },
  hears?: { reads: (tables: string[]) => void; shows: () => void },
): Promise<{ answer: AppPageAnswer; ran: boolean; revision: number }> {
  const { version, updating, viewer, revision, standing } = opened.updating
    ? await onceUpdated(() => openAppTo(deps.db, asking), call.signal)
    : opened;
  const not = (code: string, more?: Partial<AppFailure>) => {
    deps.appSandbox.meter?.refused(opened.app, { code });
    return { answer: refused(code, more), ran: false, revision };
  };
  if (updating) return not("updating", { retryable: true });
  const tool = version?.declaration.tools.find((one) => appToolName(one) === call.tool);
  if (!version || !tool) return not("unknown_tool");
  const isRead = tool.kind === "read";
  if (call.watch && !isRead) return not("not_a_read");
  // Here, by the Version this very call would run: one that went live since the page was opened may do other things.
  if (asking.isLook && !opened.app.test && !isRead) return not("read_only", { reason: LOOK_ONLY });
  // Looked at before anything goes down into it: writing or checking what nests too deep can hold the server.
  if (valueNestsPast(call.input, APP_INPUT_DEPTH)) return not("message_too_large", { reason: "depth" });
  const input = call.input ?? {};
  if (Buffer.byteLength(JSON.stringify(input)) > APP_PAGE_MESSAGE_BYTES) return not("message_too_large");
  if (validateJson(tool.input as JsonSchema, input).length > 0) return not("invalid_input");
  const called = await whileAllowed(
    () => appClosedTo(deps.db, asking),
    call.signal,
    (signal) =>
      callAppTool(deps, version, tool, standing, {
        kind: isRead ? "read" : "action",
        input,
        caller: { via: "page", person: viewer },
        signal,
        ...hears,
      }),
  );
  const answer: AppPageAnswer = called.ok ? { ok: true, value: called.value } : { ok: false, error: called.error };
  return { answer, ran: !isRead, revision };
}

export type AppPageErrorKind = schema.WorkspaceAppPageErrorKind;
export interface AppPageError {
  kind: AppPageErrorKind;
  message: string;
  stack: string | null;
  /** The Version's id, until its places are named (`inSourceOf`). */
  builtAs?: string;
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
  asking: AppPageAsking,
  error: { version: number; kind: AppPageErrorKind; message: string; stack?: string; route: string },
): Promise<boolean> {
  // One of a test is the app's to repair, and is kept with the Version it is of.
  const app = appItself((await openAppTo(deps.db, asking)).app);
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

/** What went wrong in an app's pages, the newest first. The caller has found the app as one the person may change. */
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
      builtAs: errors.versionId,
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
