/**
 * App skills (ADR 0409 §4): what an app carries to say how to work with it. They come with its tools, for an agent that
 * was given at least one, and leave with them. None is a skill of the workspace: nobody edits, shares or learns one, and
 * no script of one runs.
 */
import type { Database } from "@agenteschat/db";
import { parseSkillMarkdown } from "../skills";
import { areAppsOn, grantedScopeKeys, isAllowed, toolAccess } from "../tools/scopes";
import type { ToolContext } from "../tools/types";
import { readAppFile, type StoredAppFile } from "./files";
import { type AppOffering, appsForPrompt, appToolScope, heldConnections } from "./offers";
import { agentSkillName, isAppSkill } from "./told";
import { type AppVersionDeps, storedAppFiles } from "./versions";

/** The apps an agent may call something of now. */
async function usableApps(db: Database, orgId: string, agentId: string): Promise<AppOffering[]> {
  if (!areAppsOn()) return [];
  const granted = await grantedScopeKeys(db, orgId, agentId);
  const offerings = await appsForPrompt(db, orgId, heldConnections(granted));
  return offerings.filter(({ app, tools }) =>
    tools.some(({ name, kind }) =>
      isAllowed(toolAccess(granted, { name, scope: appToolScope(kind), connectionId: app.id })),
    ),
  );
}

/** Whether the agent was given an app that carries skills: it reads them even where it has no other skill. */
export async function hasAppSkills(ctx: Pick<ToolContext, "db" | "orgId" | "agentId">): Promise<boolean> {
  const apps = await usableApps(ctx.db, ctx.orgId, ctx.agentId);
  return apps.some(({ version }) => version.declaration.skills.length > 0);
}

export interface FoundAppSkill {
  name: string;
  /** The app's name, which stands beside its words. */
  app: string;
  body: string;
  files: StoredAppFile[];
  read(file: StoredAppFile): Promise<Uint8Array>;
}

/** An App skill by the name it is listed under. Null: this agent has none by it. */
export async function appSkillNamed(
  deps: Pick<AppVersionDeps, "blobs">,
  ctx: Pick<ToolContext, "db" | "orgId" | "agentId">,
  named: string,
): Promise<FoundAppSkill | null> {
  const name = named.trim().toLowerCase();
  if (!isAppSkill(name)) return null;
  for (const { app, version } of await usableApps(ctx.db, ctx.orgId, ctx.agentId)) {
    const skill = version.declaration.skills.find((one) => agentSkillName(app.handle, one.name) === name);
    if (!skill) continue;
    const folder = `skills/${skill.name}/`;
    const stored = await storedAppFiles(ctx.db, version, "source", folder);
    const read = (file: StoredAppFile) => readAppFile(deps, version.orgId, file);
    const main = stored.find(({ path }) => path === `${folder}SKILL.md`);
    if (!main) return null;
    const { body } = parseSkillMarkdown(new TextDecoder().decode(await read(main)));
    return {
      name,
      app: app.name,
      body,
      files: stored.filter((file) => file !== main).map((file) => ({ ...file, path: file.path.slice(folder.length) })),
      read,
    };
  }
  return null;
}
