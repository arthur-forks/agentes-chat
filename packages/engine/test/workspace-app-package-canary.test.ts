/**
 * What an App package takes out of a workspace (ADR 0403 §11): the source, and nothing else. An app with one of everything
 * has a word planted in every column of every table that knows of it, in its own tables, its files and its accounts, and
 * its package holds none of them, nor any id.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { exportAppPackage, makeVersionLive, readAppPackage, readZip } from "../src/index";
import { executionsSandbox, TABLES } from "./executions-app";
import { code, everything, outsideService, type TestedApp, testedApp } from "./tested-app";

setDefaultTimeout(120_000);
const sandbox = executionsSandbox();
const service = outsideService();
let t: TestedApp;
const FILLS = code(`await ctx.sql.exec("insert into notes (what) values ('CANARY row')");
  await ctx.files.write("CANARY.txt", "CANARY file");
  await ctx.notifications.raise({ key: "CANARY", to: "audience", title: "CANARY notice" });
  await ctx.durable.sleeps.start({ who: "CANARY input" }); return "done"`);
beforeAll(async () => {
  t = await testedApp(sandbox, { outside: service.outside });
}, 120_000);
afterAll(async () => {
  await t.close();
  await sandbox.close();
  await service.stop();
});

const rows = async <T>(query: SQL) => rowsOf<T>(await t.f.db.execute(query));

/** What the export itself goes by: where the source lies, whose the app is, and what the source declares. */
const NEEDED = new Set([
  "workspace_app_files.blob_key",
  "workspace_app_files.sha256",
  "workspace_app_version_files.path",
  "workspace_app_version_files.role",
  "workspace_app_versions.declaration",
]);
/** Plants a word in each column of text or JSON of each row about apps, and in the names of whoever and whatever is there. */
async function plant(): Promise<string[]> {
  const columns = await rows<{ table: string; column: string; json: boolean }>(sql`
    select c.relname as "table", a.attname as "column", a.atttypid = 'jsonb'::regtype as json
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.atttypid in ('text'::regtype, 'jsonb'::regtype)
      and (c.relname like 'workspace\\_app%' or (c.relname, a.attname) in
        (('organizations', 'name'), ('organizations', 'slug'), ('users', 'name'), ('users', 'email'), ('channels', 'name'), ('agents', 'name')))
    order by 1, 2`);
  const planted: string[] = [];
  for (const { table, column, json } of columns) {
    const name = `${table}.${column}`;
    if (NEEDED.has(name)) continue;
    const at = sql`${sql.identifier(table)}`;
    const word = json ? sql`jsonb_build_object('is', 'CANARY ' || ctid::text)` : sql`'CANARY ' || ctid::text`;
    // One whose words are a list in the database's own hands takes none.
    const had = await t.f.db
      .transaction((tx) => tx.execute(sql`update ${at} set ${sql.identifier(column)} = ${word} returning 1 as one`))
      .catch(() => null);
    if (had && rowsOf(had).length > 0) planted.push(name);
  }
  return planted;
}

test("an App package holds the source it was built from, and nothing that people, the app or the workspace put anywhere", async () => {
  const { l, f } = t;
  const index = everything({ more: "Taken out" });
  const files = { "index.ts": index, ...TABLES };
  const version = await t.next(index);
  await makeVersionLive(t.deps, l.asking, { version: 2, live: 1 });
  expect(await l.call("act", { code: FILLS })).toBe("done");

  const planted = await plant();
  // The ones that hold what people gave, among all the others.
  expect(planted).toEqual(
    expect.arrayContaining([
      "organizations.name",
      "users.name",
      "workspace_app_account_fields.stand_in",
      "workspace_app_accounts.connected_as",
      "workspace_app_hosts.host",
      "workspace_app_notices.notice",
      "workspace_app_stored_files.path",
      "workspace_app_versions.message",
      "workspace_apps.name",
    ]),
  );

  const { bytes } = await exportAppPackage(t.deps, { ...l.asking, app: l.app.id }, 2);
  const held = readZip(bytes, { maxFiles: 5000, maxBytes: 32 * 1024 * 1024 }).map(
    ({ path, data }) => [path, new TextDecoder().decode(data)] as const,
  );
  expect(held.filter(([path, text]) => `${path} ${text}`.includes("CANARY"))).toEqual([["index.ts", index]]);
  const { "agentes-app.json": says = "", ...source } = Object.fromEntries(held);
  expect(source).toEqual(files);
  // All it says of itself is of the source as anybody builds it, but for which app it is and the number it had.
  const { declaration, ...more } = JSON.parse(says);
  expect(declaration).toEqual(version.declaration);
  const [app] = await f.db.select().from(schema.workspaceApps);
  expect(more).toEqual({
    ...{ format: "agenteschat.app", formatVersion: 1, name: "Long work", mark: null },
    origin: { id: app?.originId as string, version: 2 },
  });
  // What somebody connected its account with, by its value too.
  for (const secret of ["CANARY", "the key of shop", "our own name"]) expect(says).not.toContain(secret);

  // No id of anything there is, whichever table it is in, nor of a person.
  const known = await rows<{ id: string }>(sql`
    select distinct m[1] as id from (
      select t::text as said from workspace_apps t union all select t::text from organizations t
      union all select t::text from users t union all select t::text from workspace_app_versions t
      union all select t::text from workspace_app_accounts t union all select t::text from agents t
      union all select t::text from channels t union all select t::text from machines t
    ) all_rows, regexp_matches(said, '([0-9a-f]{8}-[0-9a-f-]{27}|user_[a-z]+_[0-9a-f]+)', 'g') m`);
  expect(known.length).toBeGreaterThan(10);
  expect(known.map(({ id }) => id).filter((id) => says.includes(id))).toEqual([app?.originId as string]);
  expect(readAppPackage(bytes).says.origin.id).not.toBe(app?.id as string);
});
