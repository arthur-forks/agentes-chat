/**
 * That an app may ask the people who use it for a Lent view (ADR 0409 §7): what its source says of it, and whether somebody
 * who manages the workspace's apps approved it. Approving gives the app no view: each person says yes for themselves.
 */
import { type Executor, eq, schema } from "@agenteschat/db";
import type { AppVersion } from "../versions";

const { workspaceAppViewReach: reach } = schema;

/** `label`: what the app says it is for. */
export interface ViewAsk {
  label: string;
}
export const declaredView = ({ lentView }: Pick<AppVersion["declaration"], "lentView">): ViewAsk | null =>
  lentView ? { label: lentView.label } : null;

export async function isViewApproved(db: Executor, appId: string): Promise<boolean> {
  const [row] = await db.select({ appId: reach.appId }).from(reach).where(eq(reach.appId, appId));
  return row !== undefined;
}
/** What a Version asks of a view that nobody approved yet. */
export const viewToApprove = (
  declaration: Pick<AppVersion["declaration"], "lentView">,
  approved: boolean,
): ViewAsk | null => (approved ? null : declaredView(declaration));
