import { and, type Executor, eq, schema, sql } from "@agenteschat/db";

const { agentRunSteps: steps } = schema;

/**
 * Whether a run that works for an app got something of the workspace from a tool: every answer counts but those the Tool
 * Gateway marked as holding nothing from inside (`saysNothingInside`), a tool added later too. The brief isn't one: it is
 * the app's own words, which the app may send where a person let it.
 */
export async function readHere(db: Executor, orgId: string, runId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: steps.id })
    .from(steps)
    .where(
      and(
        eq(steps.orgId, orgId),
        eq(steps.runId, runId),
        eq(steps.kind, "tool_result"),
        sql`${steps.data}->>'nothingInside' is distinct from 'true'`,
      ),
    )
    .limit(1);
  return row !== undefined;
}
