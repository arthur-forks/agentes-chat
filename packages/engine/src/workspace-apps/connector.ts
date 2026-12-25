/** A Connector an agent makes (ADR 0401 §1): what an agent reads where a service has none. */
import { APP_LINE_CHARS, APP_NAME_CHARS } from "@agenteschat/adapters";
import { and, type Database, eq, isNotNull, isNull, schema } from "@agenteschat/db";
import type { MissingConnector } from "../connectors/listing";
import { oneLine } from "../mail/text";
import { place } from "../places";
import { BUILDING_GUIDE } from "../skills";
import { HOW_TO_GET, namesOne } from "../tools/directory";
import { APPS_BUILD_SCOPE, areAppsOn } from "../tools/scopes";
import { appAskerRefusal } from "./apps";
import { buildersFor } from "./guide";
import { agentsWithApps, appsForPrompt } from "./offers";
import { seesAppSql } from "./seen";
import { MADE_CONNECTOR } from "./told";

const { workspaceApps } = schema;

type Asking = { orgId: string; agentId: string; userId: string | null };
type MadeConnector = Omit<MissingConnector, "state"> & { state: "usable" | "not_given" };

/** The guide's topic on making one. */
export const CONNECTOR_TOPIC = "connector.md";
/**
 * The apps made here that already connect agents to something, and how this one stands with each. Only those that the
 * person who asked may use: of any other, an agent that has none of its tools says nothing.
 */
export async function connectorsMade(db: Database, { orgId, agentId, userId }: Asking): Promise<MadeConnector[]> {
  if (!areAppsOn() || !userId) return [];
  const theirs = await db
    .select({ id: workspaceApps.id })
    .from(workspaceApps)
    .where(
      and(
        eq(workspaceApps.orgId, orgId),
        isNull(workspaceApps.archivedAt),
        isNotNull(workspaceApps.liveVersionId),
        seesAppSql(userId),
      ),
    );
  const offered = await appsForPrompt(
    db,
    orgId,
    theirs.map(({ id }) => id),
  );
  const held = await agentsWithApps(db, orgId, offered, ({ id }) => id === agentId);
  return offered.flatMap(({ app, version, tools }) =>
    tools.length === 0
      ? []
      : [
          {
            label: oneLine(app.name, APP_NAME_CHARS),
            description: oneLine(version.declaration.description, APP_LINE_CHARS),
            names: [app.name, app.handle],
            state: held.get(app.id) ? ("usable" as const) : ("not_given" as const),
            connectionIds: [app.id],
          },
        ],
  );
}

/** What an agent asked to connect `service` is told where an app made here connects it. Empty: none does. */
export async function connectorMadeFor(db: Database, asking: Asking, service: string): Promise<string> {
  const found = (await connectorsMade(db, asking)).filter(({ names }) => namesOne(service, names));
  return found
    .map(({ label, description, state }) =>
      state === "usable"
        ? `${label} is a connector made in this workspace, and you have tools of it: find them with find_tools. ${description}`
        : `${label} is a connector made in this workspace: ${description} ${HOW_TO_GET[state](label)} Tell the person this.`,
    )
    .join("\n");
}

/**
 * How a service with no Connector still gets one, for the agent to tell the person who asked: by its own hand, by a
 * colleague's, or who lets one of them. Empty where the server runs no apps, and with nobody behind the run.
 */
export async function connectorByHand(db: Database, { orgId, agentId, userId }: Asking): Promise<string> {
  if (!areAppsOn() || !userId) return "";
  const when = "If the service has no MCP server but has an API, its connector can be made here";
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
