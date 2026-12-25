import type { PageLook, PageLookRequest, PageLookState } from "@agenteschat/adapters";
import type { ToolContext } from "../../tools/types";

/** Who shows an agent a page of this server's (ADR 0412 §11): a browser on the agent's computer, by its tool source. */
export interface PageLooker {
  /** Why there is none that could now, in words for the agent. Null: there is one. */
  whyNot(ctx: ToolContext): Promise<string | null>;
  look(ctx: ToolContext, request: PageLookRequest): Promise<{ look: PageLook; state: PageLookState } | { why: string }>;
}
