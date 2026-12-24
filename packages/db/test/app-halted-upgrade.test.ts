import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { migrateInSteps, migrationsFolder } from "../src/client";
import { PGLITE_EXTENSIONS } from "../src/pglite";

test("what was Halted before anybody was told of it waits from the upgrade on, and nothing else does", async () => {
  const before = readMigrationFiles({ migrationsFolder }).findIndex(({ sql }) =>
    sql.some((one) => one.includes('ADD COLUMN "halted_at"')),
  );
  expect(before).toBeGreaterThan(0);
  const pg = new PGlite({ extensions: PGLITE_EXTENSIONS });
  try {
    const db = drizzle(pg);
    await migrateInSteps(db, migrationsFolder, before);
    // Only their own rows matter here, not the workspace, the app and the Version they are of.
    await pg.query("set session_replication_role = replica");
    for (const [name, state, ended] of [
      ["stopped", "halted", null],
      ["goes", "running", null],
      ["over", "done", "2026-01-02"],
    ])
      await pg.query(
        `insert into workspace_app_executions(id,org_id,app_id,version_id,name,input,started_by,state,ended_at)
         values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),$1,'{}','{"via":"page"}',$2,$3)`,
        [name, state, ended],
      );
    await migrateInSteps(db, migrationsFolder, before + 1);
    const { rows } = await pg.query(
      "select name, halted_at is not null as dated from workspace_app_executions order by 1",
    );
    expect(rows).toEqual([
      { name: "goes", dated: false },
      { name: "over", dated: false },
      { name: "stopped", dated: true },
    ]);
  } finally {
    await pg.close();
  }
}, 180_000);
