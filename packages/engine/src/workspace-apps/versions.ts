/**
 * The Versions of a Workspace app (ADR 0403 §5): source files go in, and either a stored Version with its Declaration
 * comes out or what the source is refused for, with nothing kept.
 */
import {
  APP_BUILD_NEEDED_MS,
  type AppBuildProblem,
  type AppCall,
  type AppDeclaration,
  type AppMadeWith,
  type AppProgram,
  type AppSandbox,
  type AppSourceFile,
  type BlobStoreResolver,
  type BuiltApp,
  type PubSub,
  type RateLimiter,
  type ReplacedPackage,
} from "@agenteschat/adapters";
import { and, type Database, desc, type Executor, eq, type SQL, schema, sql, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { mapInBatches } from "../batches";
import { ConflictError, NotFoundError } from "../errors";
import { publishListChanged } from "../events";
import { assertCanWork } from "../standing";
import { quotedUntrusted } from "../untrusted";
import { type ApprovedReach, accountsToApprove, approvedReach, declaredAccounts, isServed } from "./accounts/approved";
import { settleAccountFields } from "./accounts/connect";
import { appAskerRefusal, editsApp } from "./apps";
import { agentsToApprove } from "./assignments/approved";
import {
  consumeBuild,
  noSuchApp,
  notBuilt,
  outputOf,
  pruneAppBuilds,
  retireOldVersions,
  storeVersionFiles,
  type VersionFile,
} from "./builds";
import { type Compared, toldCounts, versionChanges } from "./compare";
import { away } from "./database/answers";
import { enqueueAppChanged } from "./database/changes";
import type { AppRef, AppTest } from "./database/records";
import type { AppDatabases } from "./database/service";
import { type AppMoving, moveExecutions } from "./executions/moving";
import { AppFilesLostError, noteLostFile, readAppFile, type StoredAppFile } from "./files";
import { peopleToApprove } from "./hand-offs/people";
import { ANY_SITE, declaredHosts, hostsToApprove } from "./hosts";
import { listenersToApprove } from "./listeners/approved";
import type { CopyRef } from "./listeners/holds";
import { settleListeners } from "./listeners/state";
import { type AppHeldBack, makeLive, migrationProblem, OVERTAKEN } from "./live";
import { makesToApprove } from "./made/approved";
import { lockHearing } from "./messages/state";
import {
  type AppShape,
  appliedMigrations,
  holdShape,
  migrationsOf,
  pendingMigrations,
  settleShape,
} from "./migrations";
import { forgetAppGrants, offeredTools, settleAppOffers } from "./offers";
import { feedLive } from "./operator-feed";
import { placeOf, placesToApprove } from "./places/approved";
import { trackLive } from "./product-events";
import { auditedAs, type ReachActor } from "./reach";
import { appArchived, askForNewTools, askForWaiting, askToGoLive, tellOfRequests } from "./requests";
import { settleSchedules } from "./schedules/state";
import { secretProblems } from "./secrets";
import { isDraftSql, isThereSql } from "./seen";
import { type AppSkill, appSkills } from "./skills";
import { assertAppCanWork, notePauses } from "./standing";
import { endTests, testsOf } from "./tests/end";
import { isOfNewest } from "./upgrades/served";
import { viewToApprove } from "./views/approved";
import { browsersToApprove, declaredBrowsers } from "./visits/approved";
import { declaredWebhooks, webhooksToApprove } from "./webhooks/approved";
import { haltUndeclared } from "./webhooks/state";

const { workspaceAppFiles, workspaceApps, workspaceAppVersionFiles, workspaceAppVersions } = schema;
type Role = schema.WorkspaceAppFileRole;

export interface AppVersionDeps {
  db: Database;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "build" | "retire">;
  /** Null, or left out: this server's database keeps no apps' data, so none with App migrations is built. */
  appDatabases?: Pick<AppDatabases, "checkMigrations" | "migrate"> | null;
  rateLimiter: RateLimiter;
  /** Tells the screens that list apps when one goes live or is called something else. */
  pubsub?: PubSub;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}

export interface AppSubmission {
  orgId: string;
  appId: string;
  /** The number of the Version the source was changed from, which has to be the app's newest. Null: its first. */
  base: number | null;
  /** The whole source as it is after the change. */
  files: readonly AppSourceFile[];
  /** What changed, in its maker's words. */
  message: string;
  /** Its builder tries it first: it is kept, and goes live only once somebody makes it so (ADR 0412 §4). */
  held?: boolean;
  /** A person, or an agent and whom it did it for. */
  by: { userId: string | null; agentId?: string | null };
  /**
   * It comes from an App package, where its Version had this number. `makes`: there is no app yet. It is made in the
   * transaction that keeps this, its first Version, so that a build that fails leaves nothing.
   */
  packaged?: { version: number; makes?: (tx: Transaction, declaration: AppDeclaration) => Promise<unknown> };
  /**
   * The source of this Version once more, by the platform, for a newer protocol number or App kit (ADR 0403 §10). It is
   * offered to the app's owner, and nothing makes it live by itself. `base` is its number.
   */
  rebuilds?: AppVersion;
  signal?: AbortSignal;
  /** When whoever asked stops listening, by `performance.now()`: App migrations still running then are undone. */
  until?: number;
}

export interface AppVersion {
  id: string;
  orgId: string;
  appId: string;
  number: number;
  base: number | null;
  /** The number of the Version whose source it is, where the platform built that again. */
  rebuiltOf: number | null;
  declaration: AppDeclaration & { skills: AppSkill[] };
  /** The opt-in pieces of the App kit its page imports. */
  pieces: string[];
  /** Its npm packages that the platform's own modules stand in for: `replacedLine` says one in words. */
  replaced: ReplacedPackage[];
  madeWith: AppMadeWith;
  message: string;
  /** Tried by its builder first, so neither live by itself nor offered to its owner. */
  held: boolean;
  /** When it last went live. */
  liveAt: Date | null;
  by: { userId: string | null; agentId: string | null };
  createdAt: Date;
  /** Set where a test of it runs its code (`testedAs`): `appId` is then the test's own row. */
  test?: AppTest;
}

/** What a Version came to, for the limits on it (ADR 0403 §14). */
export interface AppSizes {
  sourceFiles: number;
  sourceBytes: number;
  bundleBytes: number;
  /** Null: it has no page. */
  pageBytes: number | null;
  packages: number;
}

/**
 * What a new Version waits for (ADR 0401 §6): a person who approves something in it (`waitsFor`), its builder, who tries it
 * first, or its owner's word, for others use the app.
 */
export type AppVersionWaits = "approval" | "held" | "owner";

/**
 * `live`: the Version is the app's live one now, as a Draft's is unless it `waits` for somebody or, with `heldBack`, its
 * App migrations failed. `problems`: what in the source has to change, for whoever wrote it.
 */
export type AppSubmissionAnswer =
  | {
      ok: true;
      version: AppVersion;
      live: boolean;
      waits?: AppVersionWaits;
      heldBack?: AppHeldBack;
      sizes: AppSizes;
    }
  | { ok: false; problems: AppBuildProblem[] };

/** Something a Version declares that a person has to approve before it is live. `name`: as its code calls it, or a host. */
export interface WaitsForPiece {
  kind: "account" | "host" | "need" | "webhook" | "listener" | "view" | "makes";
  /** Null: any public site, or what of the workspace each person sees. Of what it makes there, which kind. */
  name: string | null;
  /** Of a Need: which, and what the app says it is for. */
  need?: { is: string; label: string };
  /** Of a host: a tool that only reads may `POST` to it. */
  postReads?: true;
  /** Of an App webhook: calls to it with no signature the platform checks. */
  unsigned?: true;
  /** Of an account or a Need: this server can't give one of its kind yet, so it can't be asked for. */
  unserved?: true;
}

/**
 * What holds a Version back until a person approves it (ADR 0401 §3): of what its Declaration reaches, whatever isn't
 * among the `approved` accounts, hosts, places, webhooks and Listeners, and that it may ask people for what they see. The one rule for it, asked anew each time, for either may be taken back at any
 * time. Its tools are none, since the agent that builds for the owner needs no approval to call them, and nor is an account
 * that nobody connected yet: that comes after (ADR 0408 §7).
 */
export function waitsFor(declaration: AppVersion["declaration"], approved: ApprovedReach): WaitsForPiece[] {
  const { needs } = declaration;
  const unapproved = accountsToApprove(declaredAccounts(declaration), approved.accounts).map(({ account }) => account);
  return [
    ...Object.entries(declaration.accounts).flatMap(([name, one]) => {
      if (!isServed(one)) return [{ kind: "account" as const, name, unserved: true as const }];
      return unapproved.includes(name) ? [{ kind: "account" as const, name }] : [];
    }),
    ...hostsToApprove(declaredHosts(declaration), approved.hosts).map(({ host, postReads }) => ({
      kind: "host" as const,
      name: host === ANY_SITE ? null : host,
      ...(postReads ? { postReads } : {}),
    })),
    ...Object.entries(needs).flatMap(([name, { need: is, label }]) => {
      const one = { kind: "need" as const, name, need: { is, label } };
      if (is === "agent") return agentsToApprove([{ need: name, label }], approved.agents).length > 0 ? [one] : [];
      if (is === "person") return peopleToApprove([{ need: name, label }], approved.people).length > 0 ? [one] : [];
      const browser = declaredBrowsers(declaration).filter(({ need }) => need === name);
      if (browser.length > 0) return browsersToApprove(browser, approved.browsers).length > 0 ? [one] : [];
      const place = placeOf(declaration, name);
      if (!place) return [{ ...one, unserved: true as const }];
      return placesToApprove([place], approved.places).length > 0 ? [one] : [];
    }),
    ...webhooksToApprove(declaredWebhooks(declaration), approved.webhooks).map(({ webhook, unsigned }) => ({
      kind: "webhook" as const,
      name: webhook,
      ...(unsigned ? { unsigned } : {}),
    })),
    ...listenersToApprove(declaration, approved.listeners).map((name) => ({ kind: "listener" as const, name })),
    ...(viewToApprove(declaration, approved.view) ? [{ kind: "view" as const, name: null }] : []),
    ...makesToApprove(declaration, approved.makes).map(({ what }) => ({ kind: "makes" as const, name: what })),
  ];
}
/** What a Version waits for as its app stands now. */
export const waitsNow = async (db: Executor, { appId, declaration }: Pick<AppVersion, "appId" | "declaration">) =>
  waitsFor(declaration, await approvedReach(db, appId));

/** Of these, what an app's request can't ask for yet. While a Version waits for any, nothing is asked: it wouldn't do. */
export const notAskable = (waits: readonly WaitsForPiece[]) =>
  waits.filter(({ kind, unserved }) => unserved || !ASKABLE.has(kind));
const ASKABLE = new Set<WaitsForPiece["kind"]>(["host", "account", "webhook", "need", "listener", "view", "makes"]);

/** Of a Need's label, which whoever wrote the app chose: what an agent reads of it, as quoted words. */
const LABEL_SAID = 300;
/** The same in words for an agent, a line each. */
export const waitsInWords = (waits: readonly WaitsForPiece[]): string[] =>
  waits.map(({ kind, name, need, postReads, unsigned }) => {
    if (kind === "account") return `the account "${name}"`;
    if (kind === "host")
      return name === null
        ? "any public site"
        : `the outside host ${name}${postReads ? ", whose POST only reads" : ""}`;
    if (kind === "need") return `the Need "${name}" (${need?.is}: ${quotedUntrusted(need?.label ?? "", LABEL_SAID)})`;
    if (kind === "webhook") return `the App webhook "${name}"${unsigned ? ", whose calls nobody checks" : ""}`;
    if (kind === "view") return "that it may ask people to lend it what they see of the workspace (lentView)";
    if (kind === "makes") return `that it makes ${name === "pages" ? "wiki pages" : name} in the workspace (makes)`;
    return `the Listener "${name}"`;
  });

/**
 * The Versions in the order of their sources, the newest first. One that the platform built again has the place of the one
 * it was made from: what was changed since is still newer than it.
 */
const changeNumber = sql<number>`coalesce(${workspaceAppVersions.rebuiltOf}, ${workspaceAppVersions.number})`;
export const newestFirst = () => [desc(changeNumber), desc(workspaceAppVersions.number)] as const;
type Numbered = Pick<AppVersion, "number" | "rebuiltOf">;
/** The number of the change it is: a rebuild's is the one of the Version it was made from. */
export const changeOf = ({ number, rebuiltOf }: Numbered): number => rebuiltOf ?? number;
/** Whether a Version comes after another in that order. */
export const isAfter = (one: Numbered, other: Numbered): boolean =>
  changeOf(one) > changeOf(other) || (changeOf(one) === changeOf(other) && one.number > other.number);

export const staleBase = (newest: number | null) =>
  new ConflictError(
    newest === null
      ? "The app has no Version yet: its first is made from none. Nothing was kept."
      : `The app's newest Version is ${newest}, and this change was made from another. Read Version ${newest}, make the change there and submit it again. Nothing was kept.`,
    "workspace_app.stale_base",
    { newest },
  );

/**
 * Builds a change and keeps it as the app's next Version. The caller has checked that whoever is behind it may change
 * the app. Throws where no build was made: `workspace_app.stale_base`, `workspace_app.no_memory` (the wait for it is up
 * to 5 minutes), `workspace_app.not_building`, `rate_limited`, a workspace that may not work now, a full storage.
 */
export async function submitAppVersion(deps: AppVersionDeps, change: AppSubmission): Promise<AppSubmissionAnswer> {
  const { db } = deps;
  const { orgId, appId, by, rebuilds } = change;
  const isNew = change.packaged?.makes !== undefined;
  const assertGoesOn = async () => {
    if (isNew) {
      await assertCanWork(db, orgId, by.agentId);
      const refusal = by.userId && (await appAskerRefusal(db, orgId, by.userId));
      if (refusal) throw refusal;
      return;
    }
    await assertAppCanWork(db, { id: appId, orgId }, by.agentId);
  };
  await assertGoesOn();
  await nextNumber(db, change);

  const { skills, problems } = appSkills(change.files);
  problems.push(...secretProblems(change.files));
  // Its tables have what a live Version brings, and may have more: it is looked at once somebody makes the rebuild live.
  const tables = rebuilds ? { shape: null, problems: [] } : await checkTables(deps, change);
  problems.push(...tables.problems);
  if (problems.length > 0) return { ok: false, problems };

  // What the platform does by itself is taken from nobody's hour.
  if (!rebuilds)
    await consumeBuild(deps.rateLimiter, isNew && by.userId ? { orgId, importer: by.userId } : { orgId, id: appId });
  const { files, signal } = change;
  const whose = rebuilds ? { byPlatform: true } : isNew ? { isUnmade: true as const } : {};
  const answer = await deps.appSandbox.build({ orgId, appId, ...whose, files, signal });
  if (!answer.ok && !("error" in answer)) return answer;
  // A build and its wait take minutes, and in them the workspace or the app may have been stopped, the app deleted or the
  // asker have left it: what ended the build, too.
  await assertGoesOn();
  if (!isNew && by.userId !== null && !(await editsApp(db, { orgId, userId: by.userId, app: appId })))
    throw noSuchApp();
  if (!answer.ok) throw notBuilt(answer.error);
  // The App sandbox is of a release before this one, or after it: what it makes would be behind as well.
  if (rebuilds && !isOfNewest(answer.built.madeWith)) throw notBuilt({ code: "unreachable", retryable: true });
  const { version, sizes, stands } = await keep(deps, change, answer.built, skills, tables.shape);
  // Whoever has the app's Versions open sees that there is one more. A live one is told with the rest (`wentLive`).
  if (stands !== null) await publishListChanged(deps.pubsub, orgId, "workspace_apps");
  if (stands === "approval") await tellOfRequests(deps, { orgId, appId });
  const kept = { ok: true, version, sizes } as const;
  if (stands === "migrations") {
    const heldBack = await makeLive(deps, version, "built", change);
    if (!heldBack) return { ...kept, live: true };
    // A host was taken back as it was about to go live.
    if (heldBack.why === "approval" && !version.held) await askForWaiting(deps, version, version.by);
    if (heldBack.why === "approval" || heldBack.why === "held" || heldBack.why === "owner")
      return { ...kept, live: false, waits: heldBack.why };
    return { ...kept, live: false, heldBack };
  }
  if (stands === null) await wentLive(deps, version);
  if (stands === "overtaken") return { ...kept, live: false, heldBack: OVERTAKEN };
  return { ...kept, live: stands === null, ...(stands ? { waits: stands } : {}) };
}

/** After a Version went live, and that was kept: the screens and agents hear of it, and its older ones make room. */
export async function wentLive(
  deps: Pick<AppVersionDeps, "db" | "blobs" | "pubsub" | "log"> & { appSandbox: Pick<AppSandbox, "retire"> },
  { orgId, appId }: Pick<AppVersion, "orgId" | "appId">,
): Promise<void> {
  forgetAppGrants(orgId);
  await publishListChanged(deps.pubsub, orgId, "workspace_apps");
  await tellOfRequests(deps, { orgId, appId });
  const app = { id: appId, orgId };
  // Neither undoes a go-live that is done: a process ends once idle, and the daily clean-up looks at every app.
  await Promise.all([retireOldVersions(deps, app), pruneAppBuilds(deps, app)]).catch((error) =>
    deps.log?.warn("an app's older Versions weren't cleaned up", { appId, error: String(error) }),
  );
}

/**
 * What is wrong with a source's App migrations that can be told before a build spends its memory: the database has its
 * say as they run. `shape`: how the app's tables stand where none of them is still to run, and null where one is.
 */
export async function checkTables(
  { db, appDatabases }: AppVersionDeps,
  { orgId, appId, files }: Pick<AppSubmission, "orgId" | "appId" | "files">,
): Promise<{ shape: AppShape | null; problems: AppBuildProblem[] }> {
  const { migrations, problems } = migrationsOf(files);
  if (problems.length > 0) return { shape: null, problems };
  const app = { id: appId, orgId };
  const shape = await settleShape(db, app);
  const { pending, problems: against } = pendingMigrations(
    migrations,
    await appliedMigrations(db, orgId, shape.versionId),
  );
  if (against.length > 0) return { shape: null, problems: against };
  if (pending.length === 0) return { shape, problems: [] };
  const failed = appDatabases ? await appDatabases.checkMigrations(app, pending) : { failure: away().failure };
  // Not the source's fault: nothing is built for what can't go live.
  if (failed && ["unreachable", "paused"].includes(failed.failure.code)) throw notBuilt(failed.failure);
  return { shape: null, problems: failed ? [migrationProblem(failed)] : [] };
}

/**
 * The number of the app's next Version, made from `base`. Throws `staleBase` where that isn't its newest: the platform's
 * rebuild of one, and the one it was built from, are the same source.
 */
async function nextNumber(
  db: Executor,
  { orgId, appId, base, rebuilds }: Pick<AppSubmission, "orgId" | "appId" | "base" | "rebuilds">,
): Promise<number> {
  const its = and(eq(workspaceAppVersions.orgId, orgId), eq(workspaceAppVersions.appId, appId));
  const numbers = { number: workspaceAppVersions.number, rebuiltOf: workspaceAppVersions.rebuiltOf };
  const [newest] = await db
    .select({ ...numbers, last: sql<number>`(max(${workspaceAppVersions.number}) over ())::int` })
    .from(workspaceAppVersions)
    .where(its)
    .orderBy(...newestFirst())
    .limit(1);
  if (!rebuilds && base !== (newest?.number ?? null)) {
    const from =
      base === null
        ? []
        : await db
            .select(numbers)
            .from(workspaceAppVersions)
            .where(and(its, eq(workspaceAppVersions.number, base)));
    if (!newest || !from[0] || changeOf(from[0]) !== changeOf(newest)) throw staleBase(newest?.number ?? null);
  }
  return (newest?.last ?? 0) + 1;
}

/** Who makes a Version live, and over which: the id of the one that was live as they decided, null where none was. */
export interface GoLive {
  over: string | null;
  by: ReachActor;
  /** An agent's hand: only while the app is a Draft (ADR 0412 §4). */
  asDraft?: boolean;
  /** What becomes of the executions in flight, where whoever makes it live chose (ADR 0405 §8). */
  moving?: AppMoving;
}
/**
 * How a Version comes to go live. `built`: by itself, right after its build, where its tier says so. `begun`: its App
 * migrations were applied, so it does whatever changed since. Or somebody makes it, an older one too.
 */
export type GoesLive = "built" | { begun: ReachActor | null } | GoLive;

/**
 * What stands against a Version going live now. `archived`: the app was put away. `overtaken`: another did meanwhile.
 * `live`: nothing, for it is already.
 */
export type StandsAgainst = AppVersionWaits | "archived" | "overtaken" | "live";
export async function standsAgainst(
  db: Executor,
  version: AppVersion,
  how: GoesLive,
): Promise<{ against: StandsAgainst | null; liveVersionId: string | null }> {
  const [now] = await db
    .select({
      liveVersionId: workspaceApps.liveVersionId,
      alone: workspaceApps.goesLiveAlone,
      archivedAt: workspaceApps.archivedAt,
      draft: isDraftSql,
      number: workspaceAppVersions.number,
      rebuiltOf: workspaceAppVersions.rebuiltOf,
    })
    .from(workspaceApps)
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(and(eq(workspaceApps.id, version.appId), eq(workspaceApps.orgId, version.orgId), isThereSql));
  if (!now) throw noSuchApp();
  const { liveVersionId } = now;
  const waits = await waitsNow(db, version);
  const against = (): StandsAgainst | null => {
    if (liveVersionId === version.id) return "live";
    // A host taken back meanwhile is refused at each call, while the tables wait for no one.
    if (how !== "built" && "begun" in how) return null;
    if (now.archivedAt) return "archived";
    // Nobody asked for it: it is offered, whoever the app is for, and asks for nothing by itself.
    if (how === "built" && version.rebuiltOf !== null) return "owner";
    if (waits.length > 0) return "approval";
    if (how === "built") {
      if (now.number !== null && isAfter({ number: now.number, rebuiltOf: now.rebuiltOf }, version)) return "overtaken";
      if (version.held) return "held";
      return now.draft || now.alone ? null : "owner";
    }
    if (how.over !== liveVersionId) return "overtaken";
    return how.asDraft && !now.draft ? "owner" : null;
  };
  return { against: against(), liveVersionId };
}

/** What a comparison of two Versions reads of their sources: every file, or those of one folder. */
export const sourceHashes = (db: Executor, versionId: string, folder = "") =>
  db
    .select({
      path: workspaceAppVersionFiles.path,
      sha256: workspaceAppFiles.sha256,
      size: workspaceAppFiles.size,
    })
    .from(workspaceAppVersionFiles)
    .innerJoin(workspaceAppFiles, eq(workspaceAppFiles.id, workspaceAppVersionFiles.fileId))
    .where(
      and(
        eq(workspaceAppVersionFiles.versionId, versionId),
        eq(workspaceAppVersionFiles.role, "source"),
        folder ? sql`starts_with(${workspaceAppVersionFiles.path}, ${folder})` : undefined,
      ),
    )
    .orderBy(workspaceAppVersionFiles.path);
export const comparedOf = ({ declaration, madeWith }: AppVersion, files: Compared["files"]): Compared => ({
  declaration,
  files,
  page: madeWith.kit !== null,
});

/**
 * Makes a Version live unless something stands against it, which it gives back. Its App migrations have run, and the
 * caller holds the app's row. The one place that does, so what it no longer offers agents ends with it: the caller goes
 * on with `wentLive` once `tx` is kept.
 */
export async function putLive(
  tx: Transaction,
  version: AppVersion,
  how: GoesLive,
): Promise<Exclude<StandsAgainst, "live"> | null> {
  const { id, appId, orgId, declaration } = version;
  const { against, liveVersionId } = await standsAgainst(tx, version, how);
  if (against) return against === "live" ? null : against;
  const now = new Date();
  const [replaced] = liveVersionId
    ? await tx
        .update(workspaceAppVersions)
        // Its calls that run go on, and one that began may still ask for its program.
        .set({ neededUntil: new Date(now.getTime() + APP_BUILD_NEEDED_MS) })
        .where(eq(workspaceAppVersions.id, liveVersionId))
        .returning()
    : [];
  const before = replaced ? versionOf(replaced) : null;
  const [chosen] = await tx
    .select({ moving: workspaceAppVersions.moving })
    .from(workspaceAppVersions)
    .where(eq(workspaceAppVersions.id, id));
  await tx
    .update(workspaceAppVersions)
    // By the database's clock, as an app's requests are: what was asked before this is told from what was asked since.
    .set({ liveAt: sql`clock_timestamp()`, held: false, moving: null })
    .where(eq(workspaceAppVersions.id, id));
  const [live] = await tx
    .update(workspaceApps)
    .set({ liveVersionId: id, name: declaration.name, updatedAt: now })
    .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId)))
    .returning();
  if (!live) throw noSuchApp();
  const by = how === "built" ? version.by : "begun" in how ? (how.begun ?? { userId: null }) : how.by;
  const changes = before
    ? versionChanges(
        comparedOf(before, await sourceHashes(tx, before.id, "skills/")),
        comparedOf(version, await sourceHashes(tx, id, "skills/")),
      )
    : [];
  await recordAudit(tx, {
    orgId,
    ...auditedAs(by),
    action: "workspace_app.version_live",
    target: { type: "workspace_app", id: appId },
    details: {
      app: live.name,
      handle: live.handle,
      version: version.number,
      before: before?.number ?? null,
      told: toldCounts(changes),
    },
  });
  await trackLive(tx, live, by.userId, before === null);
  await feedLive(tx, live, by.userId, version.number, before?.number ?? null);
  // Nobody tries it any more: it is the app from now on, with the app's own data (ADR 0412 §5).
  await endTests(tx, and(testsOf(appId), eq(workspaceApps.liveVersionId, id)) as SQL);
  await moveExecutions(tx, version, chosen?.moving ?? null);
  const halts = await haltUndeclared(tx, version, now);
  const settled = await settleSchedules(tx, version, now);
  await settleListeners(tx, version);
  // Whether anybody is told of messages it failed on goes by what the live Version listens to.
  const hears = (await lockHearing(tx, live))?.failedAt != null;
  const offered = await offeredTools(tx, appId);
  await settleAppOffers(tx, live, declaration, by);
  await settleAccountFields(tx, live, declaration);
  await askForNewTools(tx, live, { id, appId, declaration, by }, { declaration: before?.declaration ?? null, offered });
  await notePauses(tx, eq(workspaceApps.id, appId));
  await enqueueAppChanged(tx, live, halts || settled || hears ? { state: true } : {});
  return null;
}

/** All a Version holds. The install wrote the lockfile anew: that one is the source's from here on, and none where there are no packages. */
const filesOf = (source: readonly AppSourceFile[], built: BuiltApp): VersionFile[] => [
  ...source.flatMap(({ path, data }) => (path === "bun.lock" ? [] : [{ role: "source" as const, path, data }])),
  ...(built.lockfile ? [{ role: "source" as const, path: "bun.lock", data: built.lockfile }] : []),
  ...outputOf(built),
];

/** Object storage gives them side by side; more at a time holds more connections than one read may. */
const AT_A_TIME = 16;

const sizesOf = (files: VersionFile[]): AppSizes => {
  const of = (role: Role) => files.filter((file) => file.role === role);
  const bytesOf = (some: typeof files) => some.reduce((sum, { data }) => sum + data.byteLength, 0);
  const page = of("page");
  return {
    sourceFiles: of("source").length,
    sourceBytes: bytesOf(of("source")),
    bundleBytes: bytesOf(of("program").filter(({ path }) => path === "app.js")),
    pageBytes: page.length > 0 ? bytesOf(page) : null,
    packages: of("package").length,
  };
};

/**
 * Keeps a build as the app's next Version, live where nothing stands against it and the app's tables still stand as in
 * `shape`. `migrations`: they are to run first.
 */
async function keep(
  deps: AppVersionDeps,
  change: AppSubmission,
  built: BuiltApp,
  skills: AppSkill[],
  shape: AppShape | null,
) {
  const { orgId, appId, base, by, rebuilds } = change;
  const app = { id: appId, orgId };
  const files = filesOf(change.files, built);
  const { row, stands } = await storeVersionFiles(
    deps,
    app,
    files,
    async (tx) => {
      const { compatibilityDate, compatibilityFlags } = built.program;
      const [row] = await tx
        .insert(workspaceAppVersions)
        .values({
          orgId,
          appId,
          // The app's row is held: whatever was made from the same Version meanwhile is there by now.
          number: await nextNumber(tx, change),
          baseNumber: base,
          rebuiltOf: rebuilds ? changeOf(rebuilds) : null,
          declaration: { ...built.declaration, skills },
          pieces: built.pieces,
          replaced: built.replaced,
          protocol: built.madeWith.protocol,
          appPackage: built.madeWith.app,
          kitMajor: built.madeWith.kit,
          compatibilityDate,
          compatibilityFlags,
          message: change.message,
          held: change.held ?? false,
          userId: by.userId,
          agentId: by.agentId ?? null,
        })
        .returning();
      if (!row) throw noSuchApp();
      return { versionId: row.id, row };
    },
    async (tx, { row }) => {
      const [live] = await tx
        .update(workspaceApps)
        .set({ ...(by.agentId ? { builderAgentId: by.agentId } : {}), updatedAt: new Date() })
        .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId)))
        .returning();
      const version = versionOf(row);
      if (change.packaged && live)
        await recordAudit(tx, {
          orgId,
          ...auditedAs(by),
          action: "workspace_app.imported",
          target: { type: "workspace_app", id: appId },
          details: { app: live.name, handle: live.handle, version: version.number, packaged: change.packaged.version },
        });
      const { against, liveVersionId } = await standsAgainst(tx, version, "built");
      // Another went live while this was built: that one is looked at by itself.
      if (rebuilds && liveVersionId !== rebuilds.id)
        throw new ConflictError("Another Version went live meanwhile", "workspace_app.live_changed");
      const ready = shape !== null && (await holdShape(tx, app, shape));
      const stands = against ?? (ready ? await putLive(tx, version, "built") : ("migrations" as const));
      // Archived while this was built: nothing is kept.
      if (stands === "archived") throw appArchived();
      // One its builder tries first is asked for once it is offered.
      if (stands === "approval" && live && !version.held) await askToGoLive(tx, live, version);
      // Its people read on its page that there is one.
      if (stands !== null && live) await enqueueAppChanged(tx, live);
      return { row, stands: stands === "live" ? null : stands };
    },
    { signal: change.signal, makes: async (tx) => change.packaged?.makes?.(tx, built.declaration) },
  );
  return { version: versionOf(row), stands, sizes: sizesOf(files) };
}

export const versionOf = (row: typeof workspaceAppVersions.$inferSelect): AppVersion => ({
  id: row.id,
  orgId: row.orgId,
  appId: row.appId,
  number: row.number,
  base: row.baseNumber,
  rebuiltOf: row.rebuiltOf,
  declaration: row.declaration as unknown as AppVersion["declaration"],
  pieces: row.pieces,
  replaced: row.replaced,
  madeWith: { protocol: row.protocol, app: row.appPackage, kit: row.kitMajor },
  message: row.message,
  held: row.held,
  liveAt: row.liveAt,
  by: { userId: row.userId, agentId: row.agentId },
  createdAt: row.createdAt,
});

/**
 * A Version as its code runs for the row `appId`: its app, or a test of it (ADR 0412 §5), whose data is apart. `run`: what
 * the test's record names for what the code does.
 */
export const testedAs = (version: AppVersion, appId: string, run?: string): AppVersion =>
  appId === version.appId
    ? version
    : { ...version, appId, test: { of: version.appId, declaration: version.declaration, run } };
/** Whose a call of the Version's code is, from its start to the last it asks. */
export const refOf = ({ appId: id, orgId, test }: AppVersion, copy?: CopyRef): AppRef => ({
  id,
  orgId,
  ...(copy && { copy }),
  ...(test && { test }),
});
/** The process its code runs in: a test's is its own, also where the app still has executions on that Version. */
export const processOf = ({ id, appId, orgId, test }: AppVersion): AppCall["version"] => ({
  id: test ? appId : id,
  appId,
  orgId,
});

type ReadDeps = Pick<AppVersionDeps, "db" | "blobs">;
interface VersionRef {
  orgId: string;
  /** The Version's id. */
  id: string;
}

/** The files of one role in a Version, by their paths, without reading them. `folder`: only what is in it. */
export async function storedAppFiles(
  db: Executor,
  { orgId, id }: VersionRef,
  role: Role,
  folder = "",
): Promise<StoredAppFile[]> {
  return db
    .select({
      id: workspaceAppFiles.id,
      path: workspaceAppVersionFiles.path,
      size: workspaceAppFiles.size,
      sha256: workspaceAppFiles.sha256,
      blobKey: workspaceAppFiles.blobKey,
      storageConfigId: workspaceAppFiles.storageConfigId,
    })
    .from(workspaceAppVersionFiles)
    .innerJoin(workspaceAppFiles, eq(workspaceAppFiles.id, workspaceAppVersionFiles.fileId))
    .where(
      and(
        eq(workspaceAppVersionFiles.versionId, id),
        eq(workspaceAppVersionFiles.orgId, orgId),
        eq(workspaceAppVersionFiles.role, role),
        folder ? sql`starts_with(${workspaceAppVersionFiles.path}, ${folder})` : undefined,
      ),
    )
    .orderBy(workspaceAppVersionFiles.path);
}

/**
 * The files of one role in a Version, by their paths: its source, or its page's script. `folder`: `migrations/` alone.
 * Throws `AppFilesLostError` where the storage lost one, which is written down (`files.ts`).
 */
export async function appVersionFiles(
  deps: ReadDeps,
  version: VersionRef,
  role: Role,
  folder = "",
): Promise<AppSourceFile[]> {
  const rows = await storedAppFiles(deps.db, version, role, folder);
  try {
    return await mapInBatches(rows, AT_A_TIME, async (file) => ({
      path: file.path,
      data: await readAppFile(deps, version.orgId, file),
    }));
  } catch (error) {
    if (error instanceof AppFilesLostError) await noteLostFile(deps.db, error.fileId);
    throw error;
  }
}

/** What a process of the Version runs: `AppCall.program`. */
export async function appVersionProgram(deps: ReadDeps, ref: VersionRef): Promise<AppProgram> {
  const [version] = await deps.db
    .select({
      compatibilityDate: workspaceAppVersions.compatibilityDate,
      compatibilityFlags: workspaceAppVersions.compatibilityFlags,
    })
    .from(workspaceAppVersions)
    .where(and(eq(workspaceAppVersions.id, ref.id), eq(workspaceAppVersions.orgId, ref.orgId)));
  if (!version) throw new NotFoundError("This app has no such Version");
  const modules = await appVersionFiles(deps, ref, "program");
  return {
    ...version,
    main: "main.js",
    modules: Object.fromEntries(modules.map(({ path, data }) => [path, new TextDecoder().decode(data)])),
  };
}
