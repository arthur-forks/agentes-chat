/**
 * Bringing an app in from an App package (ADR 0403 §11): this server builds its source with every check it has for any
 * other, and it arrives as a Draft of whoever brought it, with nothing approved and nothing bound. What the file says of
 * itself is shown, and decides nothing but what is offered.
 */
import {
  APP_FILE_SHOWN_CHARS,
  APP_PACKAGE_SHOWN_CHARS,
  APP_PACKAGES_AT_ONCE,
  type AppBuildProblem,
} from "@agenteschat/adapters";
import { and, type Database, desc, eq, isNull, schema, sql } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { ConflictError, TooManyError } from "../../errors";
import { requireActiveMembership } from "../../organizations";
import { personLocale } from "../../requester";
import { assertCanWork } from "../../standing";
import type { ApprovedReach } from "../accounts/approved";
import {
  appAskerRefusal,
  appRoom,
  appVersion,
  editableApp,
  newApp,
  proposedHandle,
  readableText,
  type WorkspaceApp,
} from "../apps";
import { consumeBuild, notBuilt } from "../builds";
import { type AppVersionChange, versionChanges } from "../compare";
import { FOLDER } from "../migrations";
import { packagesIn } from "../publish";
import { secretProblems } from "../secrets";
import { isThereSql } from "../seen";
import { appSkills } from "../skills";
import { heldSql } from "../standing";
import {
  type AppSubmissionAnswer,
  type AppVersion,
  type AppVersionDeps,
  checkTables,
  notAskable,
  submitAppVersion,
  type WaitsForPiece,
  waitsFor,
} from "../versions";
import { type AppPackageSays, readAppPackage } from "./format";

const { workspaceApps } = schema;

/** Whoever brings it: a person, or an agent they asked. */
interface Importing {
  orgId: string;
  userId: string;
  agentId?: string | null;
}

/** An app of theirs that the package is of too, so it may become the next Version of it. */
export interface AppOfPackage {
  id: string;
  handle: string;
  name: string;
  /** The number of its newest Version. */
  version: number;
}

/** What an App package comes to, built here, before anything of it is kept. */
export interface AppPackageLook {
  /** What the file says of itself, which nobody checked. */
  says: { name: string; version: number };
  /** What was built: all below is of that. */
  app: Pick<AppVersion["declaration"], "name" | "description" | "language">;
  /** Everything it declares, each as something new. */
  declares: AppVersionChange[];
  /** What it declares that this server can't give an app yet: it doesn't go live before that. */
  unserved: WaitsForPiece[];
  /** How many App migrations make its tables. */
  migrations: number;
  /** The npm packages it names, and how many more those bring. */
  packages: { name: string; version: string }[];
  packagesMore: number;
  /** Its source. `text` null: no text, or with `cut` more than is sent at once. */
  files: { path: string; size: number; text: string | null; cut: boolean }[];
  /** Kept as an app of its own: the handle it would have, or why there can be no such now. */
  copy: { handle: string; refusal: Pick<ConflictError, "message" | "code" | "params"> | null };
  /** Kept as the next Version of one of these, which it says it is of. */
  yours: AppOfPackage[];
}

export type AppPackageAnswer<T> = ({ ok: true } & T) | { ok: false; problems: AppBuildProblem[] };

/** What an app has as it arrives. */
const NOTHING_APPROVED: ApprovedReach = {
  hosts: [],
  accounts: [],
  webhooks: [],
  places: [],
  listeners: [],
  view: false,
  agents: [],
  makes: [],
  browsers: [],
  people: [],
};

async function assertMayImport(db: Database, { orgId, userId, agentId }: Importing) {
  await requireActiveMembership(db, userId, orgId);
  await assertCanWork(db, orgId, agentId);
  const refusal = await appAskerRefusal(db, orgId, userId);
  if (refusal) throw refusal;
}

/** By workspace and person: how many of them this server builds now. */
const building = new Map<string, number>();

/** `work` on a file of theirs, whose bytes this server holds until it is done: only so many at once for one person. */
async function oneOfFew<T>({ orgId, userId }: Importing, work: () => Promise<T>): Promise<T> {
  const key = `${orgId} ${userId}`;
  const now = building.get(key) ?? 0;
  if (now >= APP_PACKAGES_AT_ONCE)
    throw new TooManyError(
      `This person has ${now} App packages being built already. Wait for one of them to end.`,
      "rate_limited",
      { retryAfter: 60 },
    );
  building.set(key, now + 1);
  try {
    return await work();
  } finally {
    const left = (building.get(key) ?? 1) - 1;
    if (left > 0) building.set(key, left);
    else building.delete(key);
  }
}

/** Of which the person's own apps the package is, by what it says: they came from the same one. */
async function appsOf(db: Database, { orgId, userId }: Importing, originId: string): Promise<AppOfPackage[]> {
  return db
    .select({
      id: workspaceApps.id,
      handle: workspaceApps.handle,
      name: workspaceApps.name,
      version: sql<number>`(select coalesce(max(v.number), 0)::int from workspace_app_versions v where v.app_id = workspace_apps.id)`,
    })
    .from(workspaceApps)
    .where(
      and(
        eq(workspaceApps.orgId, orgId),
        eq(workspaceApps.ownerUserId, userId),
        eq(workspaceApps.originId, originId),
        isNull(workspaceApps.archivedAt),
        isThereSql,
        sql`not ${heldSql}`,
      ),
    )
    .orderBy(desc(workspaceApps.updatedAt));
}

/**
 * Builds an App package and tells what came of it, with nothing kept. Throws what the file is refused for
 * (`readAppPackage`), what a build is (`submitAppVersion`), and why this person may bring none in.
 */
export const lookAtAppPackage = (
  deps: AppVersionDeps,
  importing: Importing,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<AppPackageAnswer<AppPackageLook>> => oneOfFew(importing, () => lookAt(deps, importing, bytes, signal));

async function lookAt(
  deps: AppVersionDeps,
  importing: Importing,
  bytes: Uint8Array,
  signal: AbortSignal | undefined,
): Promise<AppPackageAnswer<AppPackageLook>> {
  const { db } = deps;
  const { orgId, userId } = importing;
  await assertMayImport(db, importing);
  const { says, files } = readAppPackage(bytes);
  const { skills, problems } = appSkills(files);
  problems.push(...secretProblems(files));
  // There is no app, and there may never be one.
  const appId = Bun.randomUUIDv7();
  problems.push(...(await checkTables(deps, { orgId, appId, files })).problems);
  if (problems.length > 0) return { ok: false, problems };
  await consumeBuild(deps.rateLimiter, { orgId, importer: userId });
  const answer = await deps.appSandbox.build({ orgId, appId, isUnmade: true, files, signal });
  if (!answer.ok && !("error" in answer)) return answer;
  // In the minutes a build takes the workspace may have been stopped, which ends the build too.
  await assertMayImport(db, importing);
  if (!answer.ok) throw notBuilt(answer.error);
  const { built } = answer;
  const declaration = { ...built.declaration, skills };
  const { name, description, language } = declaration;
  const [handle, { refusal }, yours] = await Promise.all([
    proposedHandle(db, orgId, name),
    appRoom(db, orgId, { id: null, ownerUserId: userId }),
    appsOf(db, importing, says.origin.id),
  ]);
  return {
    ok: true,
    says: { name: says.name, version: says.origin.version },
    app: { name, description, language },
    declares: declaredBy(declaration, built.page !== null),
    unserved: notAskable(waitsFor(declaration, NOTHING_APPROVED)),
    migrations: files.filter(({ path }) => path.startsWith(FOLDER)).length,
    ...packagesIn(built.lockfile),
    files: shown(files),
    copy: {
      handle,
      refusal: refusal && { message: refusal.message, code: refusal.code, params: refusal.params },
    },
    yours,
  };
}

/** All a Version declares, as what it has that an app with nothing in it hasn't. */
function declaredBy(declaration: AppVersion["declaration"], page: boolean): AppVersionChange[] {
  const nothing: AppVersion["declaration"] = {
    ...declaration,
    needs: {},
    accounts: {},
    hosts: [],
    tools: [],
    durable: {},
    schedules: {},
    webhooks: {},
    listeners: {},
    messages: [],
    lentView: undefined,
    makes: undefined,
    skills: [],
  };
  return versionChanges({ declaration: nothing, files: [], page: false }, { declaration, files: [], page });
}

function shown(files: ReturnType<typeof readAppPackage>["files"]): AppPackageLook["files"] {
  let room = APP_PACKAGE_SHOWN_CHARS;
  return [...files]
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map(({ path, data }) => {
      const whole = readableText(data);
      const one = { path, size: data.byteLength };
      if (whole === null) return { ...one, text: null, cut: false };
      const text = whole.slice(0, APP_FILE_SHOWN_CHARS);
      if (text.length > room) return { ...one, text: null, cut: true };
      room -= text.length;
      return { ...one, text, cut: text.length < whole.length };
    });
}

export type AppImported = {
  app: WorkspaceApp;
  /** What the package said of itself. */
  says: AppPackageSays;
  answer: Extract<AppSubmissionAnswer, { ok: true }>;
};

/**
 * Builds an App package and keeps it: as an app of its own, a Draft of whoever brings it, or with `into` as the next
 * Version of one of theirs that it is of, through the tiers as any other. A build that fails keeps nothing. Throws as
 * `lookAtAppPackage` does, and `workspace_app.not_of_package` where `into` is no such app.
 */
export const importAppPackage = (
  deps: AppVersionDeps,
  importing: Importing,
  bytes: Uint8Array,
  how: ImportHow = {},
): Promise<AppPackageAnswer<AppImported>> => oneOfFew(importing, () => bringIn(deps, importing, bytes, how));

interface ImportHow {
  /** The app's id or its handle. */
  into?: string;
  /** Of an app of its own. Left out, it comes from the name. */
  handle?: string;
  signal?: AbortSignal;
  until?: number;
}

async function bringIn(
  deps: AppVersionDeps,
  importing: Importing,
  bytes: Uint8Array,
  { into, handle, signal, until }: ImportHow,
): Promise<AppPackageAnswer<AppImported>> {
  const { db } = deps;
  const { orgId, userId, agentId = null } = importing;
  await assertMayImport(db, importing);
  const { says, files } = readAppPackage(bytes);
  const { id: originId, version: number } = says.origin;
  const by = { userId, agentId };
  const locale = await personLocale(db, userId);
  const message = serverText(locale, "workspaceApps.package.message", { version: String(number) });
  const change = { orgId, files, message, by, signal, until };

  if (into !== undefined) {
    const found = (await appsOf(db, importing, originId)).find((one) => one.id === into || one.handle === into);
    if (!found)
      throw new ConflictError(
        "The App package isn't of that app, or the app isn't this person's. It can be kept as an app of its own.",
        "workspace_app.not_of_package",
      );
    const app = await editableApp(db, { orgId, userId, handle: found.handle });
    const base = (await appVersion(db, app))?.number ?? null;
    const answer = await submitAppVersion(deps, { ...change, appId: app.id, base, packaged: { version: number } });
    return answer.ok ? { ok: true, app: goneLive(app, answer), says, answer } : answer;
  }

  // Before the minutes a build may take; it is asked again as the app is made.
  const { refusal } = await appRoom(db, orgId, { id: null, ownerUserId: userId });
  if (refusal) throw refusal;
  const id = Bun.randomUUIDv7();
  const made: { app?: WorkspaceApp } = {};
  const answer = await submitAppVersion(deps, {
    ...change,
    appId: id,
    base: null,
    packaged: {
      version: number,
      makes: async (tx, { name }) => {
        made.app = await newApp(tx, { orgId, ownerUserId: userId, agentId, name, handle, packaged: { id, originId } });
      },
    },
  });
  if (!answer.ok) return answer;
  if (!made.app) throw new Error("a Version was kept of an app that was never made");
  return { ok: true, app: goneLive(made.app, answer), says, answer };
}

const goneLive = (app: WorkspaceApp, { live, version }: AppImported["answer"]): WorkspaceApp =>
  live ? { ...app, name: version.declaration.name, liveVersionId: version.id } : app;
