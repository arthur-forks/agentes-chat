/**
 * The accounts an app signs in to by itself (ADR 0408 §8): its code makes and keeps the sign-in, and the platform keeps the
 * record of it, as the code tells it. One the workspace shares is there once the code says it is connected. A person's own is
 * there from when they said the app may hold it, and is connected once the code says so. Here too what is true of any
 * collection, whoever fills it: its keys, its room, and what the code reads of it and lets go of.
 */
import {
  APP_ACCOUNT_KEY_CHARS,
  APP_ACCOUNT_SAID_CHARS,
  APP_ACCOUNTS_IN_ONE,
  APP_ACCOUNTS_KEPT,
  type AppCaller,
} from "@agenteschat/adapters";
import {
  and,
  asc,
  type Database,
  type Executor,
  eq,
  isNull,
  ne,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { noteChange } from "../account-changes/state";
import { refusal } from "../database/answers";
import { enqueueAppChanged } from "../database/changes";
import { type AppRef, appItself } from "../database/records";
import { holdApp, lockAccounts } from "../executions/state";
import { listeners, oneLine } from "../listeners/state";
import { isKeptSql } from "../seen";
import {
  accountsToApprove,
  approvedAccounts,
  type DeclaredAccount,
  declaredAccounts,
  isHeld,
  isOwn,
  isServed,
} from "./approved";
import { auditOwn, isLentNowSql, levelWord, notLent, presentIn, whoseOwn } from "./own";
import type { AccountsAsking } from "./service";

const {
  workspaceAppAccountFields: fields,
  workspaceAppAccounts: accounts,
  workspaceAppAccountSignIns: signIns,
} = schema;
const { workspaceApps } = schema;
type AccountRow = typeof accounts.$inferSelect;

/** Which account the code means. */
export interface HeldAsked {
  account: string;
  /** Its own key, of one of a collection. */
  key?: string;
  /** Whose, where it is each person's own and nobody is behind the call. */
  person?: string;
}
/** What a call that changes an account is held to, beside whose it may use. */
export interface HeldAsking extends AccountsAsking {
  readOnly: boolean;
  pause?: string | null;
}

/** The app's code holds this one itself. */
export const heldOf = ({ accounts: declared }: Pick<AccountsAsking, "accounts">, name: string) => {
  const one = Object.hasOwn(declared, name) ? declared[name] : undefined;
  return one && isHeld(one) ? one : null;
};

/** A collection, whoever connects its accounts. */
const manyOf = ({ accounts: declared }: Pick<AccountsAsking, "accounts">, name: string) => {
  const one = Object.hasOwn(declared, name) ? declared[name] : undefined;
  return one?.many ? one : null;
};

/** A key its code may give one of a collection: what people read of it on the app's manage page. */
export const isKey = (key: string | undefined): key is string =>
  key !== undefined && key.trim() !== "" && key.length <= APP_ACCOUNT_KEY_CHARS && !key.includes("\0");

/** One of a collection is asked for by its key, and one there is one of by none. */
export function requireKey({ many }: Pick<DeclaredAccount, "many">, key: string | undefined): void {
  if (many ? !isKey(key) : key !== undefined) throw refusal("limit_reached", { what: "account_key" });
}

/** Over the accounts: a deleted app has none, though its code still runs once to log out of them. */
const isOfKeptSql = sql`exists (select 1 from ${workspaceApps} where ${workspaceApps.id} = ${accounts.appId} and ${isKeptSql})`;
/** Over them: the person lent it, and for a call like this one. */
const isLentFor = (caller: AppCaller) => and(isLentNowSql, presentIn(caller) ? undefined : eq(accounts.away, true));

interface Which {
  /** Whose own. Null: the workspace shares it. */
  person: string | null;
  key: string;
  its: SQL | undefined;
}
function whichOf(
  app: AppRef,
  asking: AccountsAsking,
  declared: DeclaredAccount,
  { account, key, person }: HeldAsked,
): Which {
  requireKey(declared, key);
  const who = isOwn(declared) ? whoseOwn(asking.caller, person) : null;
  if (isOwn(declared) && !who) throw refusal("not_lent", notLent(account));
  return {
    person: who,
    key: key ?? "",
    its: and(
      eq(accounts.appId, app.id),
      eq(accounts.account, account),
      eq(accounts.key, key ?? ""),
      who ? eq(accounts.personUserId, who) : isNull(accounts.personUserId),
    ),
  };
}

/** The person behind a call, or whoever started the key of the Listener whose copy asks. Null: nobody is known. */
async function connecterOf(tx: Executor, app: AppRef, { person }: AppCaller): Promise<string | null> {
  if (person) return person.id;
  if (!app.copy) return null;
  const [key] = await tx.select({ by: listeners.startedByUserId }).from(listeners).where(eq(listeners.id, app.copy.id));
  return key?.by ?? null;
}

/**
 * Which limit keeps one more out: of all an app's accounts, or of this collection's. Null: there is room. The app's row, or
 * its accounts (`lockAccounts`), is held: two that connect at once are counted one after another.
 */
export async function fullOf(tx: Executor, app: Pick<AppRef, "id">, account: string): Promise<number | null> {
  const its = eq(accounts.appId, app.id);
  if ((await tx.$count(accounts, its)) >= APP_ACCOUNTS_KEPT) return APP_ACCOUNTS_KEPT;
  const ofIt = and(its, eq(accounts.account, account), isNull(accounts.personUserId));
  return (await tx.$count(accounts, ofIt)) >= APP_ACCOUNTS_IN_ONE ? APP_ACCOUNTS_IN_ONE : null;
}

export interface HeldDeps {
  db: Database;
  /** Words of the app's code, with no secret of its other accounts in them. */
  words(app: AppRef, asking: AccountsAsking, text: string): Promise<string>;
}

export function createHeldAccounts({ db, words }: HeldDeps) {
  /** Runs `change` with the app held, for a call that may write and an account its code may change. */
  const writing = <T>(
    app: AppRef,
    asking: HeldAsking,
    asked: HeldAsked,
    change: (tx: Transaction, declared: DeclaredAccount, which: Which) => Promise<T>,
  ): Promise<T> => {
    const { account } = asked;
    const declared = heldOf(asking, account) ?? manyOf(asking, account);
    if (!declared || !isServed(declared)) throw refusal("not_bound", { what: account });
    if (asking.readOnly) throw refusal("read_only", { what: account });
    if (asking.pause) throw refusal("paused", { reason: asking.pause });
    const which = whichOf(app, asking, declared, asked);
    return db.transaction(async (tx) => {
      const held = await holdApp(tx, app);
      if (!held || held.pause) throw refusal("paused", { reason: held?.pause ?? "archived" });
      await lockAccounts(tx, app.id);
      return change(tx, declared, which);
    });
  };
  const isApproved = async (tx: Executor, app: AppRef, name: string, one: DeclaredAccount) =>
    accountsToApprove(declaredAccounts({ accounts: { [name]: one } }), await approvedAccounts(tx, appItself(app).id))
      .length === 0;
  const appNamed = async (tx: Executor, { id }: AppRef) => {
    const [app] = await tx.select().from(workspaceApps).where(eq(workspaceApps.id, id));
    if (!app) throw refusal("paused", { reason: "archived" });
    return app;
  };
  /** What its code did of one the workspace shares, for whoever was behind it. */
  const audit = async (
    tx: Executor,
    app: AppRef,
    what: "connected" | "replaced" | "removed",
    { account, key, by }: { account: string; key: string; by: string | null },
  ) => {
    // A test's sign-in is the test's alone: nobody's account changed.
    if (app.test) return;
    const { name, handle } = await appNamed(tx, app);
    await recordAudit(tx, {
      orgId: app.orgId,
      actor: { type: "app", id: app.id },
      onBehalfOfUserId: by,
      action: `workspace_app.account_${what}`,
      target: { type: "workspace_app", id: app.id },
      details: { app: name, handle, account, ...(key ? { key } : {}) },
    });
  };

  /**
   * Whether whoever's own it is lets the app hold one of theirs, for a call like this. In a test that is what they said to
   * the app itself, and the sign-in is still the test's own, which begins without any (ADR 0412 §6).
   */
  const lentTo = async (tx: Executor, app: AppRef, { caller }: AccountsAsking, account: string, person: string) => {
    const its = and(eq(accounts.appId, appItself(app).id), eq(accounts.account, account), eq(accounts.key, ""));
    const [row] = await tx
      .select({ away: accounts.away, agreedHosts: accounts.agreedHosts })
      .from(accounts)
      .where(and(its, eq(accounts.personUserId, person), isLentFor(caller)));
    return row ?? null;
  };

  return {
    /** That it is connected: the app keeps all there is of it. */
    async get(app: AppRef, asking: AccountsAsking, asked: HeldAsked): Promise<{ revision: string }> {
      const { account } = asked;
      const declared = heldOf(asking, account);
      if (!declared) throw refusal("not_bound", { what: account });
      const { its, person } = whichOf(app, asking, declared, asked);
      const isTheirs = !person || (await lentTo(db, app, asking, account, person)) !== null;
      const [row] =
        isTheirs && (await isApproved(db, app, account, declared))
          ? await db.select().from(accounts).where(and(its, isOfKeptSql))
          : [];
      if (!row && app.test && person && isTheirs)
        throw refusal("needs_reconnect", { what: account, reason: "unpaired" });
      if (!row) throw person ? refusal("not_lent", notLent(account)) : refusal("not_bound", { what: account });
      if (row.broken) throw refusal("needs_reconnect", { what: account, reason: row.broken });
      return { revision: row.revision };
    },

    /** The app's code signed in. One that is connected so already, as the same and by nobody else, stays as it is. */
    async connected(app: AppRef, asking: HeldAsking, asked: HeldAsked & { as: string }): Promise<void> {
      const { account } = asked;
      const as = oneLine(await words(app, asking, asked.as), APP_ACCOUNT_SAID_CHARS);
      await writing(app, asking, asked, async (tx, declared, { its, key, person }) => {
        if (!(await isApproved(tx, app, account, declared))) throw refusal("not_bound", { what: account });
        const by = person ?? (await connecterOf(tx, app, asking.caller));
        // They never said the app may hold one of theirs, or not while they are away.
        const lent = person ? await lentTo(tx, app, asking, account, person) : null;
        if (person && !lent) throw refusal("not_lent", notLent(account));
        const [row] = await tx.select().from(accounts).where(its).for("update");
        // Taken back meanwhile, by whoever waited for its row first.
        if (person && !row && !app.test) throw refusal("not_lent", notLent(account));
        if (row && !row.broken && row.connectedAs === as && (!by || row.connectedByUserId === by)) return;
        if (!row && (await fullOf(tx, app, account)) !== null) throw refusal("limit_reached", { what: "accounts" });
        const isFirst = !row || row.broken === "unpaired";
        const set = {
          revision: crypto.randomUUID(),
          connectedAs: as,
          connectedByUserId: by ?? row?.connectedByUserId ?? null,
          connectedAt: new Date(),
          broken: null,
          brokenAt: null,
          brokenSaid: null,
        };
        if (row) {
          await tx.update(accounts).set(set).where(eq(accounts.id, row.id));
          // It was one the platform kept, before a Version whose code keeps it.
          await tx.delete(fields).where(eq(fields.accountId, row.id));
          await tx.delete(signIns).where(eq(signIns.accountId, row.id));
        } else
          await tx
            .insert(accounts)
            .values({ orgId: app.orgId, appId: app.id, account, key, personUserId: person, ...lent, ...set });
        if (person && row && !app.test)
          await auditOwn(tx, await appNamed(tx, app), person, isFirst ? "signed_in" : "renewed", account, {
            level: levelWord(row.away),
          });
        if (!person) await audit(tx, app, isFirst ? "connected" : "replaced", { account, key, by });
        await noteChange(tx, app, { account, key, personUserId: person }, isFirst ? "connected" : "replaced");
        await enqueueAppChanged(tx, app, { state: true });
      });
    },

    /** Every one of a collection that is connected, or needs it anew. */
    async list(app: AppRef, asking: AccountsAsking, account: string) {
      const declared = manyOf(asking, account);
      if (!declared) throw refusal("not_bound", { what: account });
      // A test signs in for itself, and what people filled in is the app's.
      const { id } = isHeld(declared) ? app : appItself(app);
      const rows = await db
        .select({ key: accounts.key, broken: accounts.broken })
        .from(accounts)
        .where(
          and(
            ...[eq(accounts.appId, id), eq(accounts.account, account), ne(accounts.key, "")],
            ...[isNull(accounts.personUserId), isOfKeptSql],
          ),
        )
        .orderBy(asc(accounts.key))
        .limit(APP_ACCOUNTS_IN_ONE);
      return rows.map(({ key, broken }) => ({ key, state: broken ? "needs_reconnect" : "connected" }));
    },

    /** The app has no more use for one of a collection. One that isn't there is gone already. */
    async remove(app: AppRef, asking: HeldAsking, asked: HeldAsked): Promise<void> {
      const { account } = asked;
      if (!manyOf(asking, account)) throw refusal("not_bound", { what: account });
      await writing(app, asking, asked, async (tx, declared, { its, key }) => {
        // What people filled in is the app's: a Version that isn't live drops nothing of it.
        if (app.test && !isHeld(declared)) return;
        const [gone] = await tx.delete(accounts).where(its).returning();
        if (!gone) return;
        await audit(tx, app, "removed", { account, key, by: asking.caller.person?.id ?? null });
        await noteChange(tx, app, gone, "removed");
        await enqueueAppChanged(tx, app, { state: true });
      });
    },

    /** The row its code means as it says one is dead. None: there is nothing to say it of. */
    async rowOf(app: AppRef, asking: AccountsAsking, asked: HeldAsked): Promise<AccountRow | undefined> {
      const declared = heldOf(asking, asked.account);
      if (!declared) return undefined;
      const [row] = await db
        .select()
        .from(accounts)
        .where(whichOf(app, asking, declared, asked).its);
      return row;
    },
  };
}
