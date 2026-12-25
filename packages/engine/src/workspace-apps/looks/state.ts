/**
 * An agent's look at an app's page (ADR 0412 §11), as the person it works for. Its browser is given a one-time address and
 * nothing of theirs: no session, no cookie. The address is good for one opening, which gives the page a key in its place, and
 * the key for that page's own asking, as long as the look lasts. A look at the live Version runs nothing that changes
 * something (`AppPageAsking.isLook`), whatever the page or its code tries.
 */
import { createHash, randomBytes } from "node:crypto";
import { APP_LOOK_LIVES_MS, APP_PAGE_ERROR_CHARS, APP_PAGE_STACK_CHARS } from "@agenteschat/adapters";
import { and, type Database, eq, gt, isNotNull, isNull, lt, schema, sql } from "@agenteschat/db";
import { NotFoundError } from "../../errors";
import { type AppPageAsking, type AppPageDeps, callFromPage, LOOK_ONLY, type OpenedApp, openAppPage } from "../page";

const { organizations, users, workspaceAppLooks: looks } = schema;

/** What a look keeps of what went wrong in the page, and of what it asked for and was refused. */
const FAULTS = 10;
const REFUSED = 20;

const digestOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const over = () => new NotFoundError("This look at the app is over", "workspace_app.look_over");

/** `ticket` opens the page once. `app`: the app, or its test, by whose id the page asks for everything. */
export async function beginLook(
  db: Database,
  { orgId, app, userId, agentId, run }: { orgId: string; app: string; userId: string; agentId: string; run?: string },
): Promise<{ id: string; ticket: string }> {
  const ticket = secret();
  const [row] = await db
    .insert(looks)
    .values({
      ...{ orgId, appId: app, userId, agentId, testRunId: run ?? null },
      ...{ digest: digestOf(ticket), endsAt: new Date(Date.now() + APP_LOOK_LIVES_MS) },
    })
    .returning({ id: looks.id });
  if (!row) throw over();
  return { id: row.id, ticket };
}

/** The look ends here, and with it its address and its key. What the page said of itself meanwhile. */
export async function endLook(
  db: Database,
  id: string,
): Promise<{ opened: boolean; refused: string[]; faults: schema.WorkspaceAppLookFault[] }> {
  const [row] = await db.delete(looks).where(eq(looks.id, id)).returning();
  return { opened: !!row?.openedAt, refused: row?.refused ?? [], faults: row?.faults ?? [] };
}

/** Every minute: a server that ended in the middle of one left it. */
export async function forgetLooks(db: Database, now = new Date()): Promise<void> {
  await db.delete(looks).where(lt(looks.endsAt, now));
}

type Row = typeof looks.$inferSelect;
const askingOf = ({ orgId, appId, userId, testRunId }: Row): AppPageAsking => ({
  ...{ orgId, userId, app: appId, isLook: true },
  ...(testRunId ? { played: { run: testRunId } } : {}),
});

export interface OpenedLook {
  /** What the page asks by from here on. */
  key: string;
  opened: OpenedApp;
  /** Of the person it is a look of: null, they never chose one. */
  locale: string | null;
  accent: string | null;
}
/** Opens the page an address stands for, once. */
export async function openLook(deps: AppPageDeps, ticket: string): Promise<OpenedLook> {
  const key = secret();
  const now = new Date();
  const [row] = await deps.db
    .update(looks)
    .set({ digest: digestOf(key), openedAt: now })
    .where(and(eq(looks.digest, digestOf(ticket)), isNull(looks.openedAt), gt(looks.endsAt, now)))
    .returning();
  if (!row) throw over();
  const [opened, [person]] = await Promise.all([
    openAppPage(deps, askingOf(row)),
    deps.db
      .select({ locale: users.locale, accent: organizations.accent })
      .from(users)
      .innerJoin(organizations, eq(organizations.id, row.orgId))
      .where(eq(users.id, row.userId)),
  ]);
  return { key, opened, locale: person?.locale ?? null, accent: person?.accent ?? null };
}

async function lookBy(db: Database, key: string): Promise<Row> {
  const its = and(eq(looks.digest, digestOf(key)), isNotNull(looks.openedAt), gt(looks.endsAt, new Date()));
  const [row] = await db.select().from(looks).where(its);
  if (!row) throw over();
  return row;
}

/** What the page of a look asks as, for whatever a page may ask. Throws once the look is over. */
export const askingOfLook = async (db: Database, key: string): Promise<AppPageAsking> =>
  askingOf(await lookBy(db, key));

/** Runs a tool for the page of a look: on the live Version a read alone. */
export async function callFromLook(
  deps: AppPageDeps,
  key: string,
  call: Omit<Parameters<typeof callFromPage>[2], "held">,
) {
  const row = await lookBy(deps.db, key);
  const { seen: _, stale: __, ...answer } = await callFromPage(deps, askingOf(row), call);
  if (answer.ok || answer.error.code !== "read_only" || answer.error.reason !== LOOK_ONLY) return answer;
  const said = JSON.stringify([call.tool]);
  await deps.db
    .update(looks)
    .set({ refused: sql`${looks.refused} || ${said}::jsonb` })
    .where(
      and(
        eq(looks.id, row.id),
        sql`jsonb_array_length(${looks.refused}) < ${REFUSED}`,
        sql`not ${looks.refused} @> ${said}::jsonb`,
      ),
    );
  return answer;
}
/** Something the page broke on. Its words are the app's. */
export async function faultOfLook(
  db: Database,
  key: string,
  { message, stack }: schema.WorkspaceAppLookFault,
): Promise<void> {
  const { id } = await lookBy(db, key);
  const clean = (text: string, most: number) => Buffer.from(text.slice(0, most).replaceAll("\0", "")).toString();
  const fault = {
    message: clean(message, APP_PAGE_ERROR_CHARS),
    ...(stack ? { stack: clean(stack, APP_PAGE_STACK_CHARS) } : {}),
  };
  await db
    .update(looks)
    .set({ faults: sql`${looks.faults} || ${JSON.stringify([fault])}::jsonb` })
    .where(and(eq(looks.id, id), sql`jsonb_array_length(${looks.faults}) < ${FAULTS}`));
}
