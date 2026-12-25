/** Telling whoever connected an account that it needs reconnecting (ADR 0408 §7), once each time, and nobody once it is over. */
import { and, desc, eq, inArray, isNotNull, isNull, ne, schema } from "@agenteschat/db";
import { adminsOf } from "../../notification-producers";
import { type NotificationLatest, type NotificationSource, notify, rewriteNotification } from "../../notifications";
import { getMembership } from "../../organizations";
import type { AppRef } from "../database/records";
import { appLevelSql } from "../seen";
import type { AppStateDeps } from "../states";
import { putAwaySince, resolveOthers, untold } from "../telling";
import { type AppVersion, versionOf } from "../versions";
import { isHeld } from "./approved";
import { awaitingAnswers, awaitingHosts } from "./own";

const { notifications, workspaceAppAccounts: accounts, workspaceApps, workspaceAppVersions } = schema;

/** As `latest.reason`, beside the words of `ACCOUNT_BREAKS`: it would go to a host its person hasn't agreed to. */
const NEW_HOST = "new_host";
/** And: the app asks for another account of someone whose work goes on without them (ADR 0409 §8), or for what they see. */
const NEW_ACCOUNT = "new_account";
const NEW_VIEW = "new_view";

const KIND = "workspace_app_account";
/** Where it opens, beside the app: what the person lends in their settings, or a page of the app. */
type Where = Pick<NotificationSource, "own" | "appHandle" | "appRoute">;
interface Told {
  account: string;
  where: Where;
  reason: string;
  groupKey: string;
  people: string[];
}
/** One question for each person, however many accounts are theirs. */
function cached<T>(ask: (userId: string) => Promise<T>): (userId: string) => Promise<T> {
  const asked = new Map<string, Promise<T>>();
  return (userId) => {
    const found = asked.get(userId) ?? ask(userId);
    asked.set(userId, found);
    return found;
  };
}

const accountGroup = (appId: string, rest = "") => `app-account:${appId}:${rest}`;

export async function tellOfAccounts(deps: AppStateDeps, { id, orgId }: AppRef): Promise<void> {
  const { db } = deps;
  const [app] = await db.select().from(workspaceApps).where(eq(workspaceApps.id, id));
  // One that a person said the app may hold, and hasn't signed in to yet, never worked: the app's page asks.
  const isDead = and(isNotNull(accounts.broken), ne(accounts.broken, "unpaired"));
  const broken =
    app && !app.archivedAt
      ? await db
          .select()
          .from(accounts)
          .where(and(eq(accounts.appId, id), isDead))
          .orderBy(desc(accounts.brokenAt), accounts.id)
      : [];
  // Only what somebody lent while away waits on them where they are not (ADR 0408 §7): the page says it to anyone else.
  const [live] =
    app?.liveVersionId && !app.archivedAt
      ? await db.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, app.liveVersionId))
      : [];
  const asking: Pick<AppVersion["declaration"], "accounts" | "lentView"> = live
    ? versionOf(live).declaration
    : { accounts: {} };
  const declared = asking.accounts;
  /** The page of the app where one that it holds itself is signed in to. */
  const pageOf = (name: string): Where | null => {
    const one = Object.hasOwn(declared, name) ? declared[name] : undefined;
    return one && isHeld(one) && app ? { appHandle: app.handle, appRoute: one.reconnectAt } : null;
  };
  const opensIt = cached(async (userId: string) => {
    const [found] = await db
      .select({ level: appLevelSql(userId) })
      .from(workspaceApps)
      .where(eq(workspaceApps.id, id));
    return !!found?.level;
  });
  const isMember = cached(async (userId: string) => (await getMembership(db, userId, orgId)) !== null);
  const managers = cached(() => adminsOf(deps, orgId, "manage_apps"));
  /** Whose own it is, and nobody else of what they lent. Of a shared one whoever connected it, else the app's owner, else whoever manages the workspace's apps. */
  const tellsWhom = async (one: (typeof broken)[number]): Promise<{ where: Where; people: string[] }> => {
    const { account, personUserId, connectedByUserId } = one;
    const page = pageOf(account);
    if (personUserId)
      return { where: page ?? { own: true }, people: (await isMember(personUserId)) ? [personUserId] : [] };
    for (const one of [connectedByUserId, app?.ownerUserId ?? null])
      if (one && (await isMember(one)) && (!page || (await opensIt(one)))) return { where: page ?? {}, people: [one] };
    return { where: {}, people: await managers("") };
  };
  const now: Told[] = [];
  /** Of a collection there is one notice for a person, whatever became of its accounts at once. */
  const collections = new Map<string, Told & { newest: Date; keys: string[] }>();
  for (const one of broken) {
    const { where, people } = await tellsWhom(one);
    const reason = one.broken as string;
    if (one.key === "")
      now.push({
        account: one.account,
        where,
        reason,
        groupKey: accountGroup(id, `${one.id}:${one.revision}`),
        people,
      });
    else
      for (const userId of people) {
        const groupKey = accountGroup(id, `all:${one.account}`);
        const its = collections.get(`${userId} ${groupKey}`);
        // The newest is first.
        if (its) its.keys.push(one.key);
        else
          collections.set(`${userId} ${groupKey}`, {
            ...{ account: one.account, where, reason, groupKey, people: [userId] },
            ...{ newest: one.brokenAt ?? new Date(), keys: [one.connectedAs ?? one.key] },
          });
      }
  }
  for (const { row, hosts } of await awaitingHosts(db, id, declared))
    now.push({
      account: row.account,
      where: { own: true },
      reason: NEW_HOST,
      groupKey: accountGroup(id, `${row.id}:${NEW_HOST}:${[...hosts].sort().join(" ")}`),
      people: [row.personUserId as string],
    });
  for (const { account, people } of await awaitingAnswers(db, id, asking))
    now.push({
      account: account ?? "",
      where: { appHandle: app?.handle },
      reason: account === null ? NEW_VIEW : NEW_ACCOUNT,
      groupKey: accountGroup(id, account === null ? NEW_VIEW : `${NEW_ACCOUNT}:${account}`),
      people,
    });
  await resolveOthers(deps, orgId, KIND, accountGroup(id), [...now, ...collections.values()]);
  if (!app) return;
  for (const { account, where, reason, groupKey, people } of now)
    await notify(deps, {
      orgId,
      userIds: await untold(db, orgId, groupKey, people),
      kind: KIND,
      groupKey,
      waiting: true,
      source: { workspaceAppId: id, label: app.name, ...where },
      latest: { title: account, reason },
    });
  for (const one of collections.values()) await tellOfCollection(deps, app, one);
}

/** Has a person's notice of a collection say how many of it need reconnecting now, unread again where one more does. */
async function tellOfCollection(
  deps: AppStateDeps,
  { id, orgId, name }: typeof workspaceApps.$inferSelect,
  { account, where, reason, groupKey, people, newest, keys }: Told & { newest: Date; keys: string[] },
): Promise<void> {
  const source = { workspaceAppId: id, label: name, ...where };
  const latest: NotificationLatest = {
    ...{ title: account, reason, accounts: keys.length },
    ...(keys.length === 1 ? { accountKey: keys[0] } : {}),
  };
  const [open] = await deps.db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, orgId),
        eq(notifications.kind, KIND),
        eq(notifications.groupKey, groupKey),
        inArray(notifications.userId, people),
        isNull(notifications.doneAt),
      ),
    );
  if (!open) {
    const putAway = await putAwaySince(deps.db, orgId, groupKey, people, newest);
    const userIds = people.filter((userId) => !putAway.has(userId));
    await notify(deps, { orgId, userIds, kind: KIND, groupKey, waiting: true, source, latest });
    return;
  }
  const unread = newest > open.updatedAt;
  const said = open.latest as NotificationLatest;
  if (unread || said.accounts !== keys.length || said.accountKey !== latest.accountKey)
    await rewriteNotification(deps, open.id, { count: 1, source, latest, unread });
}
