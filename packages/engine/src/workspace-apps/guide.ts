/**
 * The Building guide (ADR 0409 §5): the skill that comes with the server and teaches an agent to write Workspace apps. It
 * is Markdown in the Authoring package, the same for every workspace, and no row of the skills' tables.
 */
import { type AuthoringFile, buildingGuideFiles } from "@agenteschat/adapters/app-sandbox/authoring";
import type { Executor } from "@agenteschat/db";
import { parseSkillMarkdown } from "../skills";
import { APPS_BUILD_SCOPE, areAppsOn, grantedScopeKeys, isAllowed, toolAccess } from "../tools/scopes";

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

/** The guide for an agent that may build apps (ADR 0401 §2), and for no other. */
export async function guideForAgent(db: Executor, orgId: string, agentId: string): Promise<BuildingGuide | null> {
  const found = buildingGuide();
  if (!found) return null;
  const granted = await grantedScopeKeys(db, orgId, agentId);
  return isAllowed(toolAccess(granted, { name: "read_app", scope: APPS_BUILD_SCOPE })) ? found : null;
}
