/** A Connector an agent makes (ADR 0401 §1): what an agent reads where a service has none. */
import type { Database } from "@agenteschat/db";
import { place } from "../places";
import { BUILDING_GUIDE } from "../skills";
import { APPS_BUILD_SCOPE, areAppsOn } from "../tools/scopes";
import { appAskerRefusal } from "./apps";
import { buildersFor } from "./guide";
import { MADE_CONNECTOR } from "./told";

/** The guide's topic on making one. */
export const CONNECTOR_TOPIC = "connector.md";
/**
 * How a service with no Connector still gets one, for the agent to tell the person who asked: by its own hand, by a
 * colleague's, or who lets one of them. Empty where the server runs no apps, and with nobody behind the run.
 */
export async function connectorByHand(
  db: Database,
  { orgId, agentId, userId }: { orgId: string; agentId: string; userId: string | null },
): Promise<string> {
  if (!areAppsOn() || !userId) return "";
  const when = "If it has no MCP server but has an API, its connector can be made here";
  if (await appAskerRefusal(db, orgId, userId))
    return `${when}, as ${MADE_CONNECTOR}, but the person who asked may not have one built: whoever manages the workspace's roles lets them. Say so.`;
  const builders = await buildersFor(db, orgId, userId);
  if (builders.some(({ id }) => id === agentId))
    return `${when}, by you: ${MADE_CONNECTOR}. Offer that in one line, and once the person says yes load the skill ${BUILDING_GUIDE} and read its file ${CONNECTOR_TOPIC} before create_app.`;
  if (builders.length > 0) {
    const named = builders.slice(0, 3).map(({ name, handle }) => `@${handle} (${name})`);
    return `${when}, as ${MADE_CONNECTOR}. You may not build one, and ${named.join(", ")} may: say so, and who to ask.`;
  }
  return `${when}, as ${MADE_CONNECTOR}, but no agent this person talks to may build one. An admin lets you on your page, in ${place("agent_access")} (or by request_permission for "${APPS_BUILD_SCOPE}", if you have that tool). Say so.`;
}
