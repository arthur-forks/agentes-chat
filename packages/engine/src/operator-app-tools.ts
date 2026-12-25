/**
 * An agent's call of a Workspace app's tool, as the operator reads it (ADR 0414 §9): `workspace_app`, whichever app and
 * tool it was. An agent names those after what a workspace does, and calls them `<handle>_<tool>`, so neither the name
 * nor a search for one, nor how often each was called, leaves the server. One module for the reads that tell tools.
 */
import { type SQL, schema, sql } from "@agenteschat/db";
import type { APP_READ_SCOPE, APP_WRITE_SCOPE, WORKSPACE_APP } from "./workspace-apps/offers";

const { approvals, workspaceApps } = schema;

// Its words, written here too: what is below is made as the engine loads, before the module that gives them.
const TOOL_WORD = "workspace_app" satisfies typeof WORKSPACE_APP;
const SCOPES = sql.raw(
  `('${"app:read" satisfies typeof APP_READ_SCOPE}', '${"app:write" satisfies typeof APP_WRITE_SCOPE}')`,
);

/**
 * Whether `name` is an app's tool. `marked`: what was kept beside the call says so, which holds once the app is gone or
 * has another handle. Without a mark, as for a tool an agent only made up, one that starts as an app's here do is taken
 * for one, also under the prefix a CLI gives our tools.
 */
export const isAppToolSql = (name: SQL, orgId: SQL, marked: SQL) => sql<boolean>`(coalesce(${marked}, false)
  or exists (select 1 from ${workspaceApps} its_app where its_app.org_id = ${orgId}
    and (starts_with(${name}, its_app.handle || '_') or strpos(${name}, '__' || its_app.handle || '_') > 0)))`;

/** The tool as it leaves: its name, or `workspace_app`. */
export const toolWordSql = (name: SQL, isApps: SQL) =>
  sql<string | null>`case when ${isApps} then ${sql.raw(`'${TOOL_WORD}'`)} else ${name} end`;

/** A tool call's step says whose tool it is by its `service`. */
export const appServiceSql = (data: SQL) =>
  sql<boolean>`starts_with(${data}->>'service', ${sql.raw(`'${TOOL_WORD}:'`)})`;
/** The tool an approval is of: the scope of the call that asked says whose it is. */
export const approvalTool = toolWordSql(
  sql`${approvals.tool}`,
  isAppToolSql(sql`${approvals.tool}`, sql`${approvals.orgId}`, sql`${approvals.scope} in ${SCOPES}`),
);
