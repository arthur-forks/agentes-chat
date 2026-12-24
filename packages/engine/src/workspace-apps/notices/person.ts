/** What a person does about an app's notifications outside the inbox (ADR 0409 §11): mutes it, opens its pages. */
import { and, eq, inArray, isNull, schema, sql } from "@agenteschat/db";
import { NotFoundError } from "../../errors";
import { type AppNoticeCount, appNoticeCounts, inboxVisible, publishCounts } from "../../notifications";
import { requirePermission } from "../../organizations";
import { appNamed, seesAppSql } from "../seen";
import type { AppNoticeDeps } from "./deliver";
import { APP_NOTICE_KIND } from "./push";

const { notifications, workspaceAppNoticePeople: people, workspaceApps } = schema;

/** A person and one app of theirs, by its handle or its id. */
export interface AppNoticePerson {
  orgId: string;
  userId: string;
  app: string;
}

async function seenApp({ db }: AppNoticeDeps, { orgId, userId, app }: AppNoticePerson): Promise<string> {
  await requirePermission(db, userId, orgId, "read");
  const [found] = await db
    .select({ id: workspaceApps.id })
    .from(workspaceApps)
    .where(and(appNamed(orgId, app), seesAppSql(userId)));
  if (!found) throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
  return found.id;
}

/**
 * The person's own, on every device: a muted app sends no push and no banner and shows no quiet count. The inbox keeps
 * everything, and what waits on them still counts.
 */
export async function muteApp(deps: AppNoticeDeps, person: AppNoticePerson, muted: boolean): Promise<AppNoticeCount> {
  const { orgId, userId } = person;
  const appId = await seenApp(deps, person);
  const mutedAt = muted ? (deps.now?.() ?? new Date()) : null;
  await deps.db
    .insert(people)
    .values({ orgId, appId, userId, mutedAt })
    .onConflictDoUpdate({ target: [people.appId, people.userId], set: { mutedAt } });
  await publishCounts(deps, orgId, userId);
  const counts = await appNoticeCounts(deps, orgId, userId);
  return counts?.[appId] ?? { waiting: 0, unread: 0, muted };
}

/** The person opened a page of the app: what only informs and links there is read. Says how many were. */
export async function appPageRead(
  deps: AppNoticeDeps,
  person: AppNoticePerson,
  route: string,
): Promise<{ read: number }> {
  const { db } = deps;
  const { orgId, userId } = person;
  const appId = await seenApp(deps, person);
  const now = deps.now?.() ?? new Date();
  const unread = await db
    .select({ id: notifications.id, route: sql<string | null>`${notifications.source}->>'appRoute'` })
    .from(notifications)
    .where(
      and(
        inboxVisible(orgId, userId, now),
        eq(notifications.kind, APP_NOTICE_KIND),
        sql`${notifications.source}->>'workspaceAppId' = ${appId}`,
        eq(notifications.waiting, false),
        isNull(notifications.readAt),
      ),
    );
  const ids = unread.flatMap((one) => (one.route && leadsTo(one.route, route) ? [one.id] : []));
  if (ids.length === 0) return { read: 0 };
  await db.update(notifications).set({ readAt: now }).where(inArray(notifications.id, ids));
  await publishCounts(deps, orgId, userId);
  return { read: ids.length };
}

/** The page the link names, with all the link asks of it: what the page adds to its own address changes nothing. */
function leadsTo(link: string, route: string): boolean {
  const [to, at] = [link, route].map((path) => URL.parse(path, "http://app"));
  if (!to || !at || pathOf(to) !== pathOf(at)) return false;
  return [...to.searchParams].every(([name, value]) => at.searchParams.getAll(name).includes(value));
}
const pathOf = ({ pathname }: URL) => pathname.replace(/\/+$/, "") || "/";
