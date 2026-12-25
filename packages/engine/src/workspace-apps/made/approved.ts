/**
 * What an app may make in the workspace (ADR 0409 §9): files of the Drive, wiki pages and tasks, each its own piece of
 * Reach. What its source says of each, and which somebody who manages the workspace's apps approved.
 */
import { and, type Executor, eq, inArray, schema, type Transaction } from "@agenteschat/db";
import { refusal } from "../database/answers";
import type { AppVersion } from "../versions";

const { workspaceAppMakesReach: reach } = schema;

export type Makes = schema.WorkspaceAppMakes;
export const MAKES = ["files", "pages", "tasks"] as const satisfies readonly Makes[];

/** `label`: what the app says it makes them for. */
export interface MakesAsk {
  what: Makes;
  label: string;
}
export const declaredMakes = ({ makes }: Pick<AppVersion["declaration"], "makes">): MakesAsk[] =>
  MAKES.flatMap((what) => (makes?.[what] ? [{ what, label: makes[what].label }] : []));

export interface ApprovedMakes {
  what: Makes;
  approvedAt: Date;
}
export const approvedMakes = (db: Executor, appId: string): Promise<ApprovedMakes[]> =>
  db.select({ what: reach.what, approvedAt: reach.approvedAt }).from(reach).where(eq(reach.appId, appId));

/** What a Version makes that nobody approved yet. */
export const makesToApprove = (
  declaration: Pick<AppVersion["declaration"], "makes">,
  approved: readonly Pick<ApprovedMakes, "what">[],
): MakesAsk[] => declaredMakes(declaration).filter(({ what }) => !approved.some((one) => one.what === what));

export const approveMakes = (tx: Executor, app: { id: string; orgId: string }, what: Makes, by: string) =>
  tx.insert(reach).values({ appId: app.id, orgId: app.orgId, what, approvedByUserId: by }).onConflictDoNothing();

/** Which of them it lost. What it made before stays, and is no longer the app's to change. */
export async function dropMakes(tx: Transaction, appId: string, what: readonly Makes[]): Promise<Makes[]> {
  const its = and(eq(reach.appId, appId), inArray(reach.what, [...what]));
  return (await tx.delete(reach).where(its).returning({ what: reach.what })).map((one) => one.what);
}

/** Held until the transaction ends: whoever takes it back waits for that, or was first. */
export async function requireMakes(tx: Transaction, appId: string, what: Makes): Promise<void> {
  const [row] = await tx
    .select({ what: reach.what })
    .from(reach)
    .where(and(eq(reach.appId, appId), eq(reach.what, what)))
    .for("share");
  if (!row) throw refusal("not_bound", { what });
}
