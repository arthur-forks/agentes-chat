/**
 * A test's tables, for whoever builds the app (ADR 0412 §2, ADR 0404 §3): what is in them, and SQL on them, by which one is
 * filled to test with. Every statement passes what the app's own do, and runs as the test's own role.
 */
import { APP_TEST_ROWS, APP_TEST_ROWS_CHARS } from "@agenteschat/adapters";
import { type Database, rowsOf, sql } from "@agenteschat/db";
import type { AppDatabases } from "../database";
import { refusal } from "../database/answers";
import { readingApp } from "../database/read";
import { type AppRef, appDatabaseOf } from "../database/records";
import { namesOf } from "../database/shape";
import { splitStatements } from "../database/statement";
import { type AppTable, look } from "../tables";

export interface TestTable extends AppTable {
  columns: { name: string; type: string; isRequired: boolean }[];
}

/** Null: its database failed the server's check, and nobody reads it. */
export async function testTables(db: Database, test: AppRef): Promise<TestTable[] | null> {
  const found = await appDatabaseOf(db, test);
  if (!found) return [];
  if (found.broken !== null) return null;
  const { schema: name } = namesOf(found.id);
  const tables = await look(db, name);
  const columns = await readingApp(db, name, {}, async (tx) =>
    rowsOf<{ table: string; name: string; type: string; isRequired: boolean }>(
      await tx.execute(sql`
        select c.relname as "table", a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
          a.attnotnull as "isRequired"
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${name} and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        order by c.relname, a.attnum`),
    ),
  );
  return tables.map((table) => ({
    ...table,
    columns: columns.flatMap(({ table: of, ...column }) => (of === table.name ? [column] : [])),
  }));
}

/** What one statement answered, its values as PostgreSQL writes them. */
export interface TestAnswer {
  names: string[];
  /** As many as fit, of `count`. */
  rows: (string | null)[][];
  count: number;
}

const EXPLAIN = /^\s*explain\b/i;
const OPTIONS = /^\s*explain\s*(?:\(|(?:analy[sz]e|verbose)\b)/i;

/**
 * Runs statements on a test's tables, all or none of them, and never on an app's. Its answer is cut to `APP_TEST_ROWS` rows
 * and `APP_TEST_ROWS_CHARS` characters over all of them. Throws the `AppRefusal` that the app's own code would meet.
 */
export async function runOnTest(
  appDatabases: Pick<AppDatabases, "run">,
  test: AppRef,
  text: string,
  signal?: AbortSignal,
): Promise<TestAnswer[] | { plan: string[] }> {
  if (!test.test) throw refusal("sql_refused", { what: "the app's own data" });
  if (EXPLAIN.test(text)) {
    if (OPTIONS.test(text)) throw refusal("sql_refused", { what: "EXPLAIN with ANALYZE or any other option" });
    const [plan = []] = await appDatabases
      .run<string>(test, await statementsOf(text.replace(EXPLAIN, ""), 1), {
        ...{ readOnly: false, explain: true, signal },
      })
      .then((answer) => JSON.parse(answer) as string[][]);
    return { plan };
  }
  const answer = await appDatabases.run<string>(test, await statementsOf(text), { readOnly: false, signal });
  return cut(JSON.parse(answer) as (Pick<TestAnswer, "count"> & Partial<TestAnswer>)[]);
}

async function statementsOf(text: string, most?: number) {
  const split = await splitStatements(text);
  if (!split.ok) throw refusal("sql_refused", { what: split.what });
  const statements = split.statements.map((one) => ({ text: one.text, values: [] }));
  if (statements.length === 0) throw refusal("sql_refused", { what: "a text with no statement in it" });
  if (most && statements.length > most) throw refusal("sql_refused", { what: "EXPLAIN of more than one statement" });
  return statements;
}

/** One that gives no rows says only how many it changed. */
function cut(answers: (Pick<TestAnswer, "count"> & Partial<TestAnswer>)[]): TestAnswer[] {
  const left = { rows: APP_TEST_ROWS, chars: APP_TEST_ROWS_CHARS };
  return answers.map(({ names = [], rows = [], count }) => {
    const shown: TestAnswer["rows"] = [];
    for (const row of rows) {
      const chars = row.reduce((sum, value) => sum + (value?.length ?? 4), 0);
      if (left.rows === 0 || chars > left.chars) break;
      left.rows--;
      left.chars -= chars;
      shown.push(row);
    }
    return { names, rows: shown, count };
  });
}
