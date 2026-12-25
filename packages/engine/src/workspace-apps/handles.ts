/**
 * Which handles an app may not have (ADR 0409 §3). An agent sees an app's tools as `<handle>_<tool>`, beside our own
 * tools and those of the workspace's connections: a handle that starts the name of any of them would let an app's
 * tool pass for one, or be hidden by it.
 */
import { type Executor, eq, schema, sql } from "@agenteschat/db";
import { CONNECTOR_CATALOG } from "../connectors/catalog";

/** The first word of each of our own tools' names. A test holds the list to the tools there are. */
const OWN_TOOL_WORDS = new Set(
  `add agentes answer apps ask browser cancel change coding command comment commit complete computer create delete
  desktop edit expand explain export fetch find follow forget generate get git gitserver hand ignore image import invite join
  keep leave link list load look machine mail mcp mission move notebook offer open organize pass permission personal pg
  phone post prepare product propose publish query react read record refresh release remember report request restore resume
  review run save say schedule search send set share show start steer stop submit suggest task team tell test undo update upload use
  vault wait watch web why widget wiki withdraw work workspace write`.split(/\s+/),
);

/** Whether the handle is a word our own tools or a connector of the catalog start their names with. */
export const isReservedHandle = (handle: string) =>
  OWN_TOOL_WORDS.has(handle) || Object.hasOwn(CONNECTOR_CATALOG, handle);

/** Whether a connection whose tools start with `prefix` could name one as a tool of the app with this handle. */
export const handleStarts = (handle: string, prefix: string) => prefix === handle || prefix.startsWith(`${handle}_`);

/** One at a time in a workspace: an app's handle, or a connection's prefix, being chosen. */
export const lockHandles = (tx: Executor, orgId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`workspace-apps:${orgId}`}))`);

export async function appHandles(db: Executor, orgId: string): Promise<string[]> {
  const rows = await db
    .select({ handle: schema.workspaceApps.handle })
    .from(schema.workspaceApps)
    .where(eq(schema.workspaceApps.orgId, orgId));
  return rows.map(({ handle }) => handle);
}
