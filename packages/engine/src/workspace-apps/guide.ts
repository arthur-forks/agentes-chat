/**
 * The Building guide (ADR 0409 §5): the skill that comes with the server and teaches an agent to write Workspace apps. It
 * is Markdown in the Authoring package, the same for every workspace, and no row of the skills' tables.
 */
import { type AuthoringFile, buildingGuideFiles } from "@agenteschat/adapters/app-sandbox/authoring";
import { and, asc, type Database, type Executor, eq, inArray, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { audienceSql } from "../audience";
import { requirePermission } from "../organizations";
import { parseSkillMarkdown } from "../skills";
import {
  APPS_BUILD_SCOPE,
  areAppsOn,
  grantedScopeKeys,
  grantKey,
  isAllowed,
  toolAccess,
  toolAllowScope,
  toolDenyScope,
} from "../tools/scopes";

export interface BuildingGuide {
  name: string;
  description: string;
  body: string;
  /** Its topics, read as an agent comes to them. */
  files: (AuthoringFile & { title: string })[];
}

let guide: BuildingGuide | undefined;
/** The guide, or null where this server builds no apps. */
export function buildingGuide(): BuildingGuide | null {
  if (!areAppsOn()) return null;
  if (!guide) {
    const files = buildingGuideFiles();
    const main = files.find(({ path }) => path === "SKILL.md");
    if (!main) throw new Error("the Authoring package holds no Building guide");
    const { name, description, body } = parseSkillMarkdown(main.text, { ours: true });
    const topics = files.filter((file) => file !== main);
    guide = { name, description, body, files: topics.map((file) => ({ ...file, title: titleOf(file) })) };
  }
  return guide;
}

/** A topic says what it is in its first line, `# Tools: what an app can do`. */
const titleOf = ({ path, text }: AuthoringFile) => /^# (.+)$/m.exec(text)?.[1] ?? path;

type BuildingTool = "create_app" | "read_app";
const buildsWith = (granted: Set<string>, tool: BuildingTool = "read_app") =>
  isAllowed(toolAccess(granted, { name: tool, scope: APPS_BUILD_SCOPE }));

const mayBuild = async (db: Executor, orgId: string, agentId: string): Promise<boolean> =>
  buildsWith(await grantedScopeKeys(db, orgId, agentId));

/** The workspace's agents that have one of the tools apps are built with, by name. `only`: narrows them. */
export async function agentsThatBuild(db: Executor, orgId: string, tool: BuildingTool, only?: SQL) {
  const { agents, agentScopes } = schema;
  const rows = await db
    .select({
      id: agents.id,
      name: agents.name,
      handle: agents.handle,
      scopes: sql<string[]>`array_agg(${agentScopes.scope})`,
    })
    .from(agents)
    .innerJoin(agentScopes, and(eq(agentScopes.orgId, agents.orgId), eq(agentScopes.agentId, agents.id)))
    .where(
      and(
        eq(agents.orgId, orgId),
        isNull(agents.archivedAt),
        isNull(agents.deletedAt),
        // Never a connector's: a tool of the server's own is granted by no connection.
        isNull(agentScopes.connectionId),
        inArray(agentScopes.scope, [APPS_BUILD_SCOPE, toolAllowScope(tool), toolDenyScope(tool)]),
        only,
      ),
    )
    .groupBy(agents.id)
    .orderBy(asc(agents.name), asc(agents.id));
  return rows.filter(({ scopes }) => buildsWith(new Set(scopes.map((scope) => grantKey(null, scope))), tool));
}

/** Those that make a new app for the person: the ones that have `create_app` and that they may talk to. */
export const buildersFor = (db: Executor, orgId: string, userId: string) =>
  agentsThatBuild(db, orgId, "create_app", audienceSql("agents", sql`${userId}::text`, { plan: false }));

/** The guide for an agent that may build apps (ADR 0401 §2), and for no other. */
export async function guideForAgent(db: Executor, orgId: string, agentId: string): Promise<BuildingGuide | null> {
  const found = buildingGuide();
  return found && (await mayBuild(db, orgId, agentId)) ? found : null;
}

/** The guide as the Skills screen shows it to any member, with the agents it loads for. Null where apps are off. */
export async function readBuildingGuide(
  db: Database,
  actorId: string,
  orgId: string,
): Promise<(BuildingGuide & { agentIds: string[] }) | null> {
  await requirePermission(db, actorId, orgId, "read");
  const found = buildingGuide();
  if (!found) return null;
  return { ...found, agentIds: (await agentsThatBuild(db, orgId, "read_app")).map(({ id }) => id) };
}
