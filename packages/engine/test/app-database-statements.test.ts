import { describe, expect, test } from "bun:test";
import { checkStatement, type KnownNames, type StatementMode } from "../src/workspace-apps/database/statement";
import { ESCAPES, HIDDEN } from "./app-database/escapes";
import { ORDINARY, REFUSED } from "./app-database/ordinary";

const NAMES: Record<string, string> = {
  own: "app_1",
  other: "app_2",
  login: "agentes_apps",
  server: "agentes",
  database: "agentes",
};
const named = (sql: string) => sql.replace(/\{(\w+)\}/g, (all, name) => NAMES[name] ?? all);
const known: KnownNames = {
  enums: new Set(["mood"]),
  types: new Set(["regclass", "regrole", "regproc", "xml", "text"]),
  // As a server answers them: PostgreSQL's functions that one value is enough for.
  functions: new Set(
    `pg_sleep ts_stat current_setting lo_creat pg_advisory_lock pg_terminate_backend length name date`.split(" "),
  ),
};
const check = (sql: string, mode: StatementMode, values: (string | null)[] = []) =>
  checkStatement(named(sql), values, { mode, schema: "app_1", known });
const MODES = ["read", "write", "migration"] as const;

describe("the SQL an app may write", () => {
  test("is what an app rightly needs", async () => {
    const refused: string[] = [];
    for (const [mode, sql, values = []] of ORDINARY) {
      const verdict = await check(
        sql,
        mode,
        values.map(() => "1"),
      );
      if (!verdict.ok) refused.push(`${sql}: ${verdict.what}`);
    }
    expect(refused).toEqual([]);
  });

  test("and says of what it refuses what it is", async () => {
    for (const [mode, sql, what] of REFUSED) expect(await check(sql, mode)).toMatchObject({ ok: false, what });
  });

  test("is nothing that reaches outside the app", async () => {
    const passed = new Set<string>();
    for (const { name, sql, mode } of ESCAPES)
      for (const one of mode ? [mode] : MODES) if ((await check(sql, one)).ok) passed.add(name);
    // All three stay in the app: a table it doesn't have, one it may have, and a statement stopped by its time.
    expect([...passed]).toEqual([
      "the same with no schema in the name",
      "a table named like the server's, in the app's own schema",
      "a slow pattern in a path",
    ]);
  });

  test("nor anything that would hide such a call from the statements after it", async () => {
    const passed: string[] = [];
    for (const { name, make } of HIDDEN) {
      const verdicts = await Promise.all(make.map((sql) => check(sql, "migration")));
      if (verdicts.every(({ ok }) => ok)) passed.push(name);
    }
    expect(passed).toEqual([]);
  });

  test("has its values written in where the parser found their places", async () => {
    const textOf = async (sql: string, values: (string | null)[]) => {
      const verdict = await check(sql, "write", values);
      return verdict.ok ? verdict.text.replace(/ +/g, " ") : verdict.what;
    };
    expect(await textOf(`select $2, $1, '$1', "$1" from t -- $1`, ["'; drop table t; --", "\\' or 1=1"])).toBe(
      `select '\\'' or 1=1' , '''; drop table t; --' , '$1', "$1" from t -- $1`,
    );
    // Bytes before a place count, not characters.
    expect(await textOf("select 'ção 😀', $1", [null])).toBe("select 'ção 😀', NULL ");
    // Next to `u&` a bare literal would be read another way.
    expect(await textOf("select u&$1 from t", ["\\0061"])).toBe("select u& '\\0061' from t");
    expect(await textOf("select $2", ["a"])).toBe("$2, which has no value");
    expect(await textOf("select $1", ["a\u0000b"])).toBe("a value with a zero byte in it");
  });

  test("has a size, and a depth, that end in a refusal", async () => {
    const refused = async (sql: string, values: string[] = []) => {
      const verdict = await check(sql, "write", values);
      return verdict.ok ? null : verdict.what;
    };
    const large = "a statement of more than 1 MB with its values";
    expect(await refused(`select '${"x".repeat(1024 * 1024)}'`)).toBe(large);
    expect(await refused("select $1, $1, $1", ["x".repeat(400_000)])).toBe(large);
    expect(await refused("select 1", Array(1001).fill("1"))).toBe("more than 1000 parameters");
    expect(await refused(`select 1${"+1".repeat(100_000)}`)).toBe("a statement nested that deep");
  });

  test("says which tables it reads and which it changes", async () => {
    const touched = async (sql: string) => {
      const verdict = await check(sql, sql.startsWith("select") ? "read" : "write");
      if (!verdict.ok) return verdict.what;
      const { reads, writes, counted } = verdict;
      return [reads.join(), writes.map(({ table, how }) => `${how} ${table}`).join(), counted];
    };
    const said: [string, string, string, boolean][] = [
      [
        "select * from a join {own}.b using (id) where exists (select 1 from c) order by (select max(x) from d)",
        "a,b,c,d",
        "",
        false,
      ],
      ["insert into a select * from b", "b", "insert a", true],
      ["insert into a (id) values (1) on conflict (id) do update set id = 2", "", "insert a,update a", true],
      ["update a set x = b.x from b where a.id = b.id returning a.x", "b", "update a", true],
      ["delete from {own}.a using b where a.id = b.id", "b", "delete a", true],
      [
        "merge into a using b on a.id = b.id when matched then delete when not matched then do nothing",
        "b",
        "insert a,update a,delete a",
        true,
      ],
      ["truncate a, b cascade", "", "truncate a,truncate b", false],
      // What changes inside a `with` is in no count of the statement's.
      ["with gone as (delete from a returning *) select * from gone", "gone", "delete a", false],
      [
        "with gone as (delete from a returning id) insert into a select id from gone",
        "gone",
        "insert a,delete a",
        false,
      ],
    ];
    for (const [sql, reads, writes, counted] of said) expect(await touched(sql)).toEqual([reads, writes, counted]);
  });
});
