/**
 * What the host of a test's page says beside it (ADR 0412 §9): which Version it is of, and how the pairing of the accounts
 * the app holds itself stands there. The page is told none of it.
 */
import { and, type Database, desc, eq, sql } from "@agenteschat/db";
import { isHeld } from "../accounts/approved";
import { ownNames } from "../accounts/own";
import type { AppRef } from "../database/records";
import { isWanted, type ListenerRow, listeners } from "../listeners/state";
import type { AppVersion } from "../versions";
import { declaredView } from "../views/approved";

/** Of the accounts its code signs in to by itself. A test begins with none of them connected, whatever the app has. */
export interface PairingOfTest {
  /** The routes of its page where a person pairs one. */
  at: string[];
  /** Until when the Listener that keeps one runs: the platform stops it by itself. Null: none runs. */
  until: Date | null;
  /** One ran and ended, and can be started for as long again. */
  startable: boolean;
}
export interface TestOfPage {
  /** The app's own id. */
  of: string;
  version: number;
  /** The Test run this page was opened as, by which what it does is read after. */
  run: string | null;
  /** Null: the app holds no account itself. */
  pairing: PairingOfTest | null;
  /**
   * Something it asks each person to lend it, for its host to play that they didn't: one of their accounts by its name in the
   * app, or, `account` null, what they see of the workspace. Null: it asks nothing of theirs.
   */
  lends: { account: string | null } | null;
}

type Key = Pick<ListenerRow, "name" | "key" | "declared" | "stoppedAt" | "haltedAt" | "endsAt">;
/** The one that is to run the longest comes first, then the one that ended last. */
export const listenersOfTest = (db: Database, { id }: Pick<AppRef, "id">): Promise<Key[]> => {
  const { name, key, declared, stoppedAt, haltedAt, endsAt } = listeners;
  return db
    .select({ name, key, declared, stoppedAt, haltedAt, endsAt })
    .from(listeners)
    .where(and(eq(listeners.appId, id), listeners.declared))
    .orderBy(sql`${stoppedAt} is not null`, desc(endsAt), name, key);
};
export const isGoing = (key: Key, now: Date): boolean => isWanted(key) && key.endsAt !== null && key.endsAt > now;

export async function pairingOf(
  db: Database,
  app: Pick<AppRef, "id">,
  { declaration }: AppVersion,
  now = new Date(),
): Promise<PairingOfTest> {
  const held = Object.values(declaration.accounts).filter(isHeld);
  const keys = await listenersOfTest(db, app);
  const [going] = keys.filter((key) => isGoing(key, now));
  return {
    at: [...new Set(held.flatMap(({ reconnectAt }) => reconnectAt ?? []))],
    until: going?.endsAt ?? null,
    startable: !going && keys.length > 0,
  };
}

const lendsOf = (declaration: AppVersion["declaration"]): TestOfPage["lends"] => {
  const [account] = ownNames(declaration.accounts);
  return account !== undefined ? { account } : declaredView(declaration) ? { account: null } : null;
};

export async function testOfPage(
  db: Database,
  app: AppRef,
  version: AppVersion,
  run: string | null,
): Promise<TestOfPage> {
  const holds = Object.values(version.declaration.accounts).some(isHeld);
  return {
    ...{ of: app.test?.of ?? app.id, version: version.number, run },
    pairing: holds ? await pairingOf(db, app, version) : null,
    lends: lendsOf(version.declaration),
  };
}
