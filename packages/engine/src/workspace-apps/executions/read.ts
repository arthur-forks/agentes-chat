/** What an app's own code reads of its executions (ADR 0405 §11), and what a pass of a body is handed. */
import { APP_EXECUTIONS_LISTED, APP_HISTORY_BYTES } from "@agenteschat/adapters";
import { and, desc, type Executor, eq, isNull, lt, rowsOf, type SQL, sql } from "@agenteschat/db";
import { assignments, isOpenSql } from "../assignments/state";
import type { AppRef } from "../database";
import { waitOfSql } from "./away";
import { type Execution, type ExecutionStep, executions, type OpRef, opOf, steps } from "./state";

/**
 * Where it is: what it runs or waits for now, the first of them, or the Step it halted on. The table is named in full: a
 * select from it alone writes its columns bare, and in there `id` is the Step's.
 */
const step = sql<string | null>`coalesce(${executions.halt}->>'op', (
  select s.name from ${steps} s where s.execution_id = workspace_app_executions.id and s.state = 'open'
  order by s.aside, s.kind = 'do' desc, s.created_at, s.id limit 1))`;
/** The agent whose answer it waits for (ADR 0409 §12), and whether that began. */
const agent = sql<{ need: string; state: "waiting" | "working" } | null>`(
  select json_build_object('need', a.need, 'state', case when a.state = 'running' then 'working' else 'waiting' end)
  from ${steps} s join ${assignments} a on a.id = s.waits_for_assignment
  where s.execution_id = workspace_app_executions.id and s.state = 'open' and ${isOpenSql(sql`a.state`)}
  order by s.created_at limit 1)`;
const listed = () => ({
  id: executions.id,
  key: executions.key,
  title: executions.title,
  link: executions.link,
  state: executions.state,
  step,
  agent,
  browser: waitOfSql(sql`workspace_app_executions.id`),
  startedAt: executions.createdAt,
  endedAt: executions.endedAt,
});
const ofFunction = (app: AppRef, name: string, ...more: (SQL | undefined)[]) =>
  and(eq(executions.appId, app.id), eq(executions.orgId, app.orgId), eq(executions.name, name), ...more);

/** The newest first. `cursor`: the last one's id of the page before. */
export async function listExecutions(
  db: Executor,
  app: AppRef,
  { name, state, limit, cursor }: { name: string; state?: Execution["state"]; limit?: number; cursor?: string },
) {
  const most = Math.min(limit ?? APP_EXECUTIONS_LISTED, APP_EXECUTIONS_LISTED);
  const rows = await db
    .select(listed())
    .from(executions)
    .where(ofFunction(app, name, state && eq(executions.state, state), cursor ? lt(executions.id, cursor) : undefined))
    .orderBy(desc(executions.id))
    .limit(most + 1);
  const page = rows.slice(0, most);
  return { executions: page, cursor: rows.length > most ? (page.at(-1)?.id ?? null) : null };
}

/** One with its result, as JSON for the app's code. */
export async function readExecution(
  db: Executor,
  app: AppRef,
  { name, id }: { name: string; id: string },
): Promise<string> {
  const [row] = await db
    .select({ ...listed(), result: executions.result })
    .from(executions)
    .where(ofFunction(app, name, eq(executions.id, id)));
  if (!row) return "null";
  const { result, ...its } = row;
  return `${JSON.stringify(its).slice(0, -1)},"result":${result ?? "null"}}`;
}

/** What of it ended after `after` and up to `until`, in that order, a page of `APP_HISTORY_BYTES` at a time, as JSON. */
export async function historyPage(
  db: Executor,
  ex: Pick<Execution, "id" | "input">,
  { after, until, step }: { after: number; until: number; step?: { op: OpRef; key: string; attempt: number } },
): Promise<string> {
  // Weighed without being read: a result is out of its row, and only the page's own are brought in.
  const rows = rowsOf<Pick<ExecutionStep, "kind" | "name" | "nth" | "result" | "error" | "seq">>(
    await db.execute(sql`
      select s.kind, s.name, s.nth, s.result, s.error, s.seq from (
        select id, seq, sum(coalesce(octet_length(result), 0) + 200) over (order by seq) as bytes,
          row_number() over (order by seq) as nth
        from workspace_app_execution_steps
        where execution_id = ${ex.id} and seq > ${after} and seq <= ${until}
      ) p join workspace_app_execution_steps s on s.id = p.id
      where p.bytes <= ${APP_HISTORY_BYTES} or p.nth = 1
      order by s.seq`),
  );
  const last = rows.at(-1)?.seq ?? until;
  const records = rows.map((row) => {
    const op = JSON.stringify(opOf(row));
    return row.error ? `{"op":${op},"failed":${JSON.stringify(row.error)}}` : `{"op":${op},"value":${row.result}}`;
  });
  const more: string[] = [`"records":[${records.join(",")}]`, `"after":${last < until ? last : null}`];
  if (after === 0) {
    more.push(`"input":${ex.input}`, `"execution":${JSON.stringify(ex.id)}`);
    if (step) more.push(`"step":${JSON.stringify(step)}`);
    else {
      const open = await db
        .select({ kind: steps.kind, name: steps.name, nth: steps.nth })
        .from(steps)
        .where(and(eq(steps.executionId, ex.id), eq(steps.state, "open"), isNull(steps.seq), eq(steps.aside, false)));
      more.push(`"open":${JSON.stringify(open.map(opOf))}`);
    }
  }
  return `{${more.join(",")}}`;
}
