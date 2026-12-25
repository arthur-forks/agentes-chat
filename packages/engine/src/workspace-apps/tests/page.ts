/**
 * A Version's page opened as a test (ADR 0412 §9). It is a Test run that a person begins by looking: the Version's own page,
 * on its Test database, asked for from then on by the test's own id, where a live page is by its app's. So nothing that the
 * page asks, holds or is told of can be the other one's (`openAppTo`).
 */
import { AppRefusal, type AppSandbox } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { ConflictError, ForbiddenError, NotFoundError } from "../../errors";
import { appVersion } from "../apps";
import type { AppDatabases } from "../database";
import { type AppPageAsking, type AppPageDeps, type OpenedApp, openAppPage, openAppTo, requireDrawn } from "../page";
import { noVersion } from "../publish";
import { type AppVersion, refOf } from "../versions";
import { isGoing, listenersOfTest, type PairingOfTest, pairingOf } from "./pairing";
import { requireApproved } from "./reach";
import { type RunSaid, recordRow } from "./records";
import { consumeTestRun, openTest } from "./state";

const { workspaceApps } = schema;

export interface TestPageDeps extends Omit<AppPageDeps, "appSandbox" | "appDatabases"> {
  appSandbox: AppPageDeps["appSandbox"] & Pick<AppSandbox, "build">;
  appDatabases?: (NonNullable<AppPageDeps["appDatabases"]> & Pick<AppDatabases, "migrate">) | null;
}

/** Whoever may have the app changed tries its Versions: managing the workspace's apps alone isn't enough. */
export async function requireTester(deps: Pick<AppPageDeps, "db">, asking: AppPageAsking) {
  const opened = await openAppTo(deps.db, asking);
  if (opened.viewer.level !== "edit")
    throw new ForbiddenError("Only whoever may change the app tries its Versions", "workspace_app.not_editor");
  return opened;
}

/** `anew`: what the test kept so far goes first, its files, its pairing and what it had running too. */
export async function openTestPage(
  deps: TestPageDeps,
  asking: Omit<AppPageAsking, "played">,
  {
    version: number,
    agentId = null,
    ...how
  }: {
    version: number;
    anew?: boolean;
    signal?: AbortSignal;
    /** The agent that looks at it for the person (`../looks`). Left out: they open it themselves. */
    agentId?: string | null;
  },
): Promise<OpenedApp> {
  const { app, standing } = await requireTester(deps, asking);
  requireDrawn(standing);
  const version = await appVersion(deps.db, app, number);
  if (!version) throw noVersion(number);
  await consumeTestRun(deps.rateLimiter, app.id);
  const run = Bun.randomUUIDv7();
  const { version: tried } = await openTest(deps, version, { run, ...how });
  if (!tried.test) throw isLive(number);
  await writeDown(deps, tried, run, { userId: asking.userId, agentId });
  return openAppPage(deps, { ...asking, app: tried.appId, played: { run } });
}

const isLive = (version: number) =>
  new ConflictError(`Version ${version} is live: its page is the app's own`, "workspace_app.is_live", { version });

/**
 * Has what a test's accounts are paired through run again for its time, or ends it now (ADR 0412 §9): whoever may open the
 * test, from its host's strip. Ended, it is the one that ended last that starts.
 */
export async function runTestPairing(
  deps: Pick<TestPageDeps, "db" | "executions">,
  asking: AppPageAsking,
  act: "start" | "stop",
): Promise<PairingOfTest> {
  const { app, version } = await openAppTo(deps.db, asking);
  const door = deps.executions?.listeners;
  if (!app.test || !version || !door) throw new NotFoundError("This page is of no test", "workspace_app.not_found");
  const keys = await listenersOfTest(deps.db, app);
  const now = door.now?.() ?? new Date();
  const going = keys.filter((key) => isGoing(key, now));
  try {
    if (act === "stop") for (const { name, key } of going) await door.stop(app, { name, key });
    else if (going.length === 0 && keys[0]) {
      const { name, key } = keys[0];
      await requireApproved(deps.db, app, "listener", name);
      await door.startByHand(app, { name, key }, asking.userId, false);
    }
  } catch (error) {
    if (!(error instanceof AppRefusal)) throw error;
    const { code, reason, what } = error.failure;
    throw new ConflictError("The test can't do this now", "workspace_app.test_refused", {
      ...{ code, reason: reason ?? null, what: what ?? null },
    });
  }
  return pairingOf(deps.db, app, version, now);
}

const writeDown = ({ db }: TestPageDeps, version: AppVersion, id: string, by: RunSaid["by"]) =>
  db.transaction(async (tx) => {
    const app = refOf(version);
    const its = eq(workspaceApps.id, app.id);
    const [row] = await tx.select({ id: workspaceApps.id }).from(workspaceApps).where(its).for("key share");
    const said: RunSaid = { does: "page", by };
    if (row) await recordRow(tx, app, { id, what: "run", said, at: new Date() });
  });
