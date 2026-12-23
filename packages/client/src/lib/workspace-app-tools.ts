import type { TFunction } from "i18next";
import type { WorkspaceAppTool } from "../api/types";

/** What a Workspace app goes by where an agent's connectors are listed and on its approvals (the engine's word). */
export const WORKSPACE_APP = "workspace_app";

/** Whether a call's service (`workspace_app:orders`) is one of the workspace's own apps. */
export const isAppService = (service: string | null | undefined) => service?.startsWith(`${WORKSPACE_APP}:`) ?? false;

/** What a tool may do, as its row says it (ADR 0409 §2). */
export const appToolKindWords = (t: TFunction, kind: WorkspaceAppTool["kind"]) => t(`workspaceApps.tools.kind.${kind}`);

/** The choices of a tool's row, in order: letting the app decide only where its own code does. */
export const appToolChoices = (tool: Pick<WorkspaceAppTool, "decides">): WorkspaceAppTool["choice"][] =>
  tool.decides ? ["ask", "app", "never"] : ["ask", "never"];
