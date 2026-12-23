/** Which Workspace apps a person sees (ADR 0401 §5, §7): the one rule for every list of them and for opening a page. */
import { eq, type SQL, schema } from "@agenteschat/db";

/** Over a row of `workspace_apps`. Every app is still a Draft, so its owner is its whole audience. */
export const seesAppSql = (userId: string): SQL => eq(schema.workspaceApps.ownerUserId, userId);
