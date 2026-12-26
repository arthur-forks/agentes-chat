/**
 * The tools of the workspace's own apps, for the agents they were given to (ADR 0409 §2, §3): a source of the Tool
 * Gateway beside the connectors', which checks each call as it does theirs. An agent that was given nothing of any app
 * lists none, and where apps are off nobody does.
 */
import {
  APP_DESCRIPTION_CHARS,
  APP_INPUT_BYTES,
  APP_INPUT_DEPTH,
  type AppAnswer,
  type AppCaller,
  type AppFailure,
} from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { getAgentCached } from "../agents";
import { cutText } from "../format";
import { personBehindCall } from "../requester";
import { AgentHeldError, AgentsPausedError, standingRefusal } from "../standing";
import type { JsonSchema } from "../tools/json-schema";
import { areAppsOn, freshGrantedKeys, grantedScopeKeys, isAllowed, toolAccess } from "../tools/scopes";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import { type AppCallDeps, appToolName, callAppTool, valueNestsPast } from "./call";
import { onceUpdated } from "./migrations";
import {
  type AppOffering,
  appOfferingNow,
  appsForPrompt,
  appToolScope,
  choiceOf,
  heldConnections,
  type OfferedAppTool,
  offerWhileRunning,
  outgrew,
  WORKSPACE_APP,
} from "./offers";
import { whileAllowed } from "./while-allowed";

export type AppAgentDeps = Omit<AppCallDeps, "db">;

/** What a refusal of the platform's says to the agent that called. Any other is a failure of the app's. */
const REFUSED: Record<string, string> = {
  denied: "The app doesn't allow this call. Nobody can approve it from here: say so, and don't try another way.",
  paused: "The app is paused, so it does nothing now. Say so: trying again won't help until it goes on.",
  updating: "The app is being updated to a new Version. Nothing ran.",
  unknown_tool:
    "The app has this tool no longer, or it isn't offered to agents any more. Nothing ran. Look at which of the app's tools you have now. If none does it, say so.",
  tool_changed:
    "The app changed while you called, and this tool does more or asks more than it did. Nothing ran. Read its description again, and call it again if it is still what you need.",
  invalid_input: "The app doesn't take this input. Nothing ran.",
  message_too_large: "The input is too large for the app. Nothing ran.",
  answer_too_large: "The app's answer is too large to return. Ask it for less.",
  timed_out: "The app took too long and was stopped. It may have done part of it: look before you call it again.",
  rate_limited: "The app was called too often.",
  limit_reached: "The app has reached one of its limits.",
  unreachable: "The app can't be reached now.",
  read_only: "This tool only reads, and its code tried to change something. The app's builder has to fix it.",
  host_not_approved:
    "The app called an outside address that nobody approved for it, or that no app may call. Its owner has the app changed to ask for that address, and someone who manages apps approves it.",
  store_full: "The app has no room left for its data.",
  not_lent:
    "The app needs the own account of whoever you work for, and they haven't lent it for this. Say so: they lend it on the app's page, and you can't do it for them. Never ask for a password or a key.",
  needs_reconnect:
    "An account the app uses doesn't work any more. Say so: whoever connected it connects it again on the app's page. Never ask for a password or a key.",
  taken_back:
    "This tool was taken back from you while it ran, so it was stopped. It may have done part of it. Say so, and don't look for another way.",
};
/** What ends a call whose tool isn't the agent's any more. */
class TakenBack extends Error {}

function refusal(app: string, { code, what, reason, appCode, message, seconds, retryable }: AppFailure): ToolOutput {
  const again =
    seconds !== undefined ? ` Try again in ${seconds} s.` : retryable ? " It may work if you call it again." : "";
  const words =
    code === "app_error"
      ? `${app} refused: ${message ?? ""} (${appCode})`
      : `${REFUSED[code] ?? "The app failed. Say so: whoever builds it has to look into it."} (${[code, what, reason].filter(Boolean).join(", ")})`;
  return { content: `${words}${again}`, isError: true, data: { code: `workspace_app.${code}` } };
}
const platformRefuses = (app: string, code: string, more: Partial<AppFailure> = {}) =>
  refusal(app, { code, retryable: false, ...more });

const said = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

export function createAppAgentToolSource(deps: AppAgentDeps): ToolSource {
  async function callerOf(ctx: ToolContext): Promise<AppCaller> {
    const [agent, personId] = await Promise.all([
      getAgentCached(ctx.db, ctx.orgId, ctx.agentId),
      personBehindCall(ctx),
    ]);
    const [person] = personId
      ? await ctx.db
          .select({ id: schema.users.id, name: schema.users.name })
          .from(schema.users)
          .where(eq(schema.users.id, personId))
      : [];
    return { via: "agent", agent: { id: ctx.agentId, name: agent?.name ?? "" }, ...(person ? { person } : {}) };
  }

  /**
   * Runs the tool, or only asks its approval function, in the Version that is live once the app isn't updating: `listed`
   * is what the call was judged by, and a tool that outgrew it isn't called. An answer, or the refusal the agent reads.
   */
  async function ask(
    ctx: ToolContext,
    { app }: AppOffering,
    listed: OfferedAppTool,
    kind: "tool" | "approval",
    input: Record<string, unknown>,
    decidedBy?: string,
  ): Promise<(Extract<AppAnswer, { ok: true }> & { versionId: string }) | ToolOutput> {
    // A turn that was under way as its agent was held, or as an admin paused them all, still comes to its next tool (ADR 0414 §5).
    // A workspace's hold is the app's own to say.
    const stopped = await standingRefusal(ctx.db, ctx.orgId, ctx.agentId);
    if (stopped instanceof AgentHeldError || stopped instanceof AgentsPausedError)
      return { content: stopped.message, isError: true, data: { code: stopped.code } };
    // Looked at before anything goes down into it: writing what nests too deep can hold the server.
    const isTooDeep = valueNestsPast(input, APP_INPUT_DEPTH);
    if (isTooDeep || Buffer.byteLength(JSON.stringify(input)) > APP_INPUT_BYTES) {
      deps.appSandbox.meter?.refused({ id: app.id, orgId: ctx.orgId }, { code: "message_too_large" });
      return platformRefuses(app.name, "message_too_large", isTooDeep ? { reason: "depth" } : {});
    }
    const { offering, updating } = await onceUpdated(() => appOfferingNow(ctx.db, app), ctx.signal);
    if (updating) return platformRefuses(app.name, "updating", { retryable: true });
    const now = offering?.tools.find(({ tool }) => appToolName(tool) === appToolName(listed.tool));
    if (!offering || !now) return platformRefuses(app.name, "unknown_tool");
    const { version, standing } = offering;
    // What one Version's code decided of a call says nothing of the next one's.
    const undecided = decidedBy !== undefined && decidedBy !== version.id && choiceOf(now) === "app";
    if (outgrew(now, listed) || undecided) return platformRefuses(app.name, "tool_changed");
    const caller = await callerOf(ctx);
    try {
      const answer = await whileAllowed(
        async () => ((await mayGoOn(ctx, app, listed, version)) ? null : new TakenBack()),
        ctx.signal,
        (signal) => callAppTool({ ...deps, db: ctx.db }, version, now.tool, standing, { kind, input, caller, signal }),
      );
      return answer.ok ? { ...answer, versionId: version.id } : refusal(app.name, answer.error);
    } catch (error) {
      if (error instanceof TakenBack) return platformRefuses(app.name, "taken_back");
      throw error;
    }
  }

  /** Whether no person took the tool back meanwhile, from every agent or from this one. */
  async function mayGoOn(
    ctx: ToolContext,
    app: AppOffering["app"],
    listed: OfferedAppTool,
    runs: AppOffering["version"],
  ): Promise<boolean> {
    // The grants first: a Version that goes live between the two takes them along with the offer, and the offer says so.
    const granted = await freshGrantedKeys(ctx.db, ctx.orgId, ctx.agentId);
    const now = await offerWhileRunning(ctx.db, app, listed, runs);
    if (now.stands !== "offered") return now.stands === "until_it_ends";
    return isAllowed(toolAccess(granted, { name: now.name, scope: appToolScope(now.kind), connectionId: app.id }));
  }

  function definition(offering: AppOffering, offered: OfferedAppTool): ToolDefinition {
    const { app, version } = offering;
    const { tool, name, kind, approval } = offered;
    const { language, skills, description } = version.declaration;
    const path = appToolName(tool);
    const title = tool.title ?? path;
    /** The Version whose code decided whether this call asks. */
    let decidedBy: string | undefined;
    return {
      name,
      description: cutText(`[${app.name}] ${tool.description}`, APP_DESCRIPTION_CHARS),
      inputSchema: tool.input as JsonSchema,
      scope: appToolScope(kind),
      connectionId: app.id,
      connectorLabel: app.name,
      service: `${WORKSPACE_APP}:${app.handle}`,
      toolPrefix: app.handle,
      workspaceApp: {
        handle: app.handle,
        name: app.name,
        description,
        language,
        tool: path,
        title,
        kind,
        neverAsks: approval === "never",
        skills,
      },
      sensitive: choiceOf(offered) === "ask",
      rememberAs: path,
      // Whatever the app returns is somebody's words, a visitor's of its App webhook among them.
      external: true,
      describe: (input) => ({ title: `${app.name}: ${title}`, detail: JSON.stringify(input) }),
      ...(tool.approval === "code"
        ? {
            asksWhen: async (input: Record<string, unknown>, ctx: ToolContext) => {
              const answer = await ask(ctx, offering, offered, "approval", input);
              if (!("ok" in answer)) return answer;
              decidedBy = answer.versionId;
              if (answer.value === "denied") return platformRefuses(app.name, "denied");
              return answer.value === "approved" ? "approved" : "ask";
            },
          }
        : {}),
      execute: async (input, ctx) => {
        const answer = await ask(ctx, offering, offered, "tool", input, decidedBy);
        if (!("ok" in answer)) return answer;
        return { content: said(answer.value) ?? "Done." };
      },
    };
  }

  return {
    name: "workspace-apps",
    async tools(ctx) {
      if (!areAppsOn()) return [];
      const ids = heldConnections(await grantedScopeKeys(ctx.db, ctx.orgId, ctx.agentId));
      const offerings = await appsForPrompt(ctx.db, ctx.orgId, ids);
      return offerings.flatMap((offering) => offering.tools.map((offered) => definition(offering, offered)));
    },
  };
}
