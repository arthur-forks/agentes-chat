/**
 * A database restored from a backup, and its apps (ADR 0404 §5, §13): the backup service's own command, the restores of
 * SELF_HOSTING.md on servers that never saw the apps' roles, and dumps somebody changed. Run by
 * `scripts/app-database-test.sh`; skipped without it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppRefusal } from "@agenteschat/adapters";
import { createDatabase, dumpPglite, eq, pgliteUrl, schema, sql } from "@agenteschat/db";
import { BusyJobError, dropAppDatabase, runAppDeletion } from "../../src/index";
import { BACKUP_LOCK } from "../../src/workspace-apps/database/shape";
import {
  type App,
  appOf,
  ask,
  type Client,
  type Cluster,
  cluster,
  connect,
  nameOf,
  run,
  SERVER,
  serve,
  stopClusters,
} from "./servers";

const refused = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error) => (error instanceof AppRefusal ? error.failure : Promise.reject(error)),
  );

const TABLES = [
  "create type size as enum ('s', 'm')",
  "create table orders (id int generated always as identity primary key, cut size not null default 's', at timestamptz default now())",
  "create view cuts as select cut, count(*)::int as n from orders group by cut",
  "insert into orders (cut) values ('m')",
];
/** What an app of `TABLES` answers with every row and right where it was. */
const works = async (databases: Parameters<typeof ask>[0], app: App) => {
  await ask(databases, app, "insert into orders (cut) values ('s')");
  expect(await ask(databases, app, "select cut, n from cuts order by cut")).toMatchObject({
    rows: [
      ["s", "1"],
      ["m", "1"],
    ],
  });
  await ask(databases, app, "delete from orders where cut = 's'");
};

/** An install as docker-compose.yml makes it: its user, a superuser, and its database are both called `agentes`. */
async function install(own: Cluster, as = own.user) {
  if (as === own.user) await run(["createdb", ...own.at, "-U", as, "agentes"]);
  const url = own.url("agentes", as);
  const handle = createDatabase({ url, poolMax: 1 });
  await handle.migrate();
  const [org] = await handle.db.insert(schema.organizations).values({ name: "Acme" }).returning();
  await handle.close();
  const server = await serve(url);
  expect(await server.databases.start()).toEqual({ state: "on" });
  const app = async () => {
    const made = await appOf(server.db, org?.id as string);
    await server.databases.changeTables(made, TABLES);
    return made;
  };
  return { ...server, own, orgId: org?.id as string, app, admin: connect(own.url("agentes")) };
}
type Install = Awaited<ReturnType<typeof install>>;

/** The backup service's own command, with a bucket that is a folder. Answers the dump's path. */
async function backup(own: Cluster, more: { user?: string } = {}) {
  const bucket = "/tmp/bucket";
  const env = { DATABASE_URL: own.inside("agentes", more.user), S3_BACKUP_BUCKET: "backups", BUCKET: bucket };
  const { out } = await run(["sh", "-c", "PATH=/tmp:$PATH exec sh /tmp/backup.sh now"], { env });
  const [, name] = /(agentes-\S+\.dump) uploaded/.exec(out) ?? [];
  const dump = `/tmp/${name}.${crypto.randomUUID()}`;
  await run(["mv", `${bucket}/${name}`, dump]);
  return dump;
}

/** SELF_HOSTING.md's restore, on this install's PostgreSQL or on a new one's. */
async function restore(own: Cluster, dump: string, database = "agentes") {
  const as = [...own.at, "-U", own.user];
  await run(["dropdb", ...as, "--if-exists", "--force", database]);
  await run(["createdb", ...as, database]);
  await run(["pg_restore", ...as, "-d", database, "--no-owner", "--no-acl", "--exit-on-error", dump]);
}

/** Until `sql` answers a row. */
async function until(client: Client, sql: string) {
  for (let tries = 0; tries < 400; tries++) {
    if ((await client.unsafe(sql)).length > 0) return;
    await Bun.sleep(25);
  }
  throw new Error(`never: ${sql}`);
}

/** SELF_HOSTING.md's restore by a user who is no superuser, whose admin made the `vector` extension. */
const MANAGED = `
  pg_restore --list "$DUMP" | grep -v 'COMMENT - EXTENSION vector' > /tmp/restore.list
  pg_restore -d "$DATABASE_URL" --use-list=/tmp/restore.list --no-owner --no-acl --exit-on-error "$DUMP"`;

const closing: (() => Promise<unknown>)[] = [];
const serving = async (...asked: Parameters<typeof serve>) => {
  const server = await serve(...asked);
  closing.push(server.close);
  return server;
};
const admin = (url: string): Client => {
  const client = connect(url);
  closing.push(() => client.end({ timeout: 1 }));
  return client;
};

let first: Install;
beforeAll(async () => {
  if (!SERVER) return;
  const script = await Bun.file(new URL("../../../../deploy/backup/backup.sh", import.meta.url)).text();
  const rclone = `#!/bin/sh
    case $1 in copyto) shift $(($# - 2)); mkdir -p "$BUCKET"; cp "$1" "$BUCKET/\${2##*/}" ;; esac\n`;
  await run(["sh", "-c", "cat > /tmp/backup.sh"], { stdin: script });
  await run(["sh", "-c", "cat > /tmp/rclone && chmod +x /tmp/rclone"], { stdin: rclone });
  first = await install(await cluster());
}, 60_000);
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  if (SERVER) await stopClusters(first.own);
});
afterAll(async () => {
  if (!SERVER) return;
  await first.close();
  await first.admin.end({ timeout: 1 });
  await stopClusters();
});

describe.skipIf(!SERVER)("the guide's restore", () => {
  test("on a new server brings the apps back, whichever of its processes starts first, and none runs before", async () => {
    const apps = await Promise.all(Array.from({ length: 12 }, () => first.app()));
    const [app] = apps as [App];
    const dump = await backup(first.own);
    const own = await cluster();
    await restore(own, dump);
    const url = own.url("agentes");
    const servers = await Promise.all([1, 2, 3].map(() => serving(url)));
    const look = admin(url);
    const name = await nameOf(first.db, app);
    /** Whether the app's data is its own again, as the database's superuser sees it. */
    const itsOwn = async () => {
      const [row] =
        await look.unsafe(`select (select nspowner::regrole::text from pg_namespace where nspname = '${name}') = '${name}'
        and not exists (select 1 from pg_proc p where p.proname like '${name}%' and (p.proowner::regrole::text <> '${name}'
          or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g where g.grantee = 0))) as yes`);
      return row?.yes;
    };
    let ready = false;
    const calls = servers.map(async ({ databases }) => {
      const answers = [];
      while (!ready) {
        const failure = await refused(ask(databases, app, "select cut from orders"));
        answers.push(failure ? failure.code : (await itsOwn()) ? "its own" : "open");
        await Bun.sleep(5);
      }
      return answers;
    });
    await Bun.sleep(50);
    const starts = servers.map(async ({ databases }, i) => {
      // One is still at it while another serves apps.
      await Bun.sleep(i * 20);
      return databases.start();
    });
    expect(await Promise.all(starts)).toEqual(Array(3).fill({ state: "on" }));
    await Bun.sleep(50);
    ready = true;
    for (const answers of await Promise.all(calls)) {
      const from = answers.indexOf("its own");
      expect(new Set(answers.slice(0, from))).toEqual(new Set(["unreachable"]));
      // Once it runs it goes on: no other server's start takes it apart again.
      expect(new Set(answers.slice(from))).toEqual(new Set(["its own"]));
    }
    for (const { databases, log } of servers) {
      for (const one of apps) await works(databases, one);
      expect(log.filter(({ level }) => level === "error")).toEqual([]);
    }
    // Each app was put right once, by one of them.
    const rebuilt = servers.flatMap(({ log }) => log.flatMap(({ fields }) => fields?.databases ?? []));
    expect(rebuilt.reduce((sum: number, some) => sum + Number(some), 0)).toBe(apps.length);
  }, 60_000);
});

describe.skipIf(!SERVER)("the guide's restore on a database someone else runs", () => {
  test("brings the apps back to a user who is no superuser, and without the server's secret they run too", async () => {
    const own = await cluster("service_admin");
    const root = admin(own.url("postgres"));
    const password = new URL(own.url("x")).password;
    // As such a service leaves it: a user who owns the database and makes roles, and an admin who makes the extension.
    await root.unsafe(`create role agentes login createrole password '${password}'`);
    await root.unsafe(`create role reader login in role pg_read_all_data password '${password}'`);
    await root.unsafe("create database agentes owner agentes");
    await admin(own.url("agentes")).unsafe("create extension vector");
    const from = await install(own, "agentes");
    closing.push(from.close, () => from.admin.end({ timeout: 1 }));
    const app = await from.app();
    const dump = await backup(own, { user: "reader" });

    // On another server of the service's, with the commands of the guide.
    const to = await cluster("service_admin");
    const there = admin(to.url("postgres"));
    await there.unsafe(`create role agentes login createrole password '${password}'`);
    await there.unsafe("create database agentes owner agentes");
    await admin(to.url("agentes")).unsafe("create extension vector");
    await run(["sh", "-ec", MANAGED], { env: { DUMP: dump, DATABASE_URL: to.inside("agentes", "agentes") } });
    for (const secret of [undefined, "another-secret-than-the-one-it-had-0123456789"]) {
      const { databases, log } = await serving(to.url("agentes", "agentes"), { secret });
      expect(await databases.start()).toEqual({ state: "on" });
      await works(databases, app);
      expect(log.filter(({ level }) => level !== "info")).toEqual([]);
    }
  }, 60_000);
});

describe.skipIf(!SERVER)("the guide's move to Docker", () => {
  test("an install with its database built in, which has no apps, has them where it moves to", async () => {
    const folder = mkdtempSync(join(tmpdir(), "app-restore-"));
    closing.push(async () => rmSync(folder, { recursive: true, force: true }));
    const native = createDatabase({ url: pgliteUrl(join(folder, "db")), poolMax: 1 });
    await native.migrate();
    const [org] = await native.db.insert(schema.organizations).values({ name: "Acme" }).returning();
    await native.close();
    const dump = await dumpPglite(join(folder, "db"));

    const own = await cluster();
    const as = [...own.at, "-U", "agentes"];
    await run(["createdb", ...as, "agentes"]);
    await run(["psql", ...as, "-d", "agentes", "-v", "ON_ERROR_STOP=1"], { stdin: dump });
    const { db, databases } = await serving(own.url("agentes"));
    expect(await databases.start()).toEqual({ state: "on" });
    const app = await appOf(db, org?.id as string);
    await databases.changeTables(app, TABLES);
    await works(databases, app);
  }, 60_000);
});

describe.skipIf(!SERVER)("a copy restored beside the database it came from", () => {
  test("has its apps, and one deleted in it is still whole in the other", async () => {
    const [kept, gone] = [await first.app(), await first.app()];
    await restore(first.own, await backup(first.own), "copy");
    const { db, databases } = await serving(first.own.url("copy"));
    expect(await databases.start()).toEqual({ state: "on" });
    await db.transaction((tx) => dropAppDatabase(tx, { orgId: gone.orgId, appId: gone.id }));
    await works(databases, kept);
    await works(first.databases, gone);
    expect(await first.databases.check()).toEqual([]);
    expect(await databases.check()).toEqual([]);
  }, 60_000);
});

describe.skipIf(!SERVER)("a backup and a deletion take turns", () => {
  const drop = (app: App) => first.db.transaction((tx) => dropAppDatabase(tx, { orgId: app.orgId, appId: app.id }));
  const waiting = (on: string) => until(first.admin, `select 1 from pg_locks where not granted and ${on}`);

  test("a deletion that meets a dump comes back after it, and so does a start that has apps to put right", async () => {
    const [kept, gone] = [await first.app(), await first.app()];
    const { promise: end, resolve: release } = Promise.withResolvers<void>();
    const { promise: held, resolve: taken } = Promise.withResolvers<void>();
    // The dump waits for this app's table, among all it has listed by then.
    const name = await nameOf(first.db, kept);
    const holding = first.admin.begin(async (tx) => {
      await tx.unsafe(`lock table ${name}.orders in access exclusive mode`);
      taken();
      await end;
    });
    await held;
    const dumping = backup(first.own);
    await waiting(`relation = '${name}.orders'::regclass`);
    const refusal = await drop(gone).catch((error) => error);
    expect(refusal).toBeInstanceOf(BusyJobError);
    const look = admin(first.own.url("agentes"));
    await look.unsafe(`alter role ${name} createdb`);
    const late = await serving(first.own.url("agentes"));
    expect(await late.databases.start()).toEqual({ state: "starting" });
    expect(late.log).toEqual([
      { level: "info", message: "Workspace apps wait for a backup of the database to end", fields: undefined },
    ]);
    release();
    await holding;
    const dump = await dumping;
    await drop(gone);
    expect(await late.databases.start()).toEqual({ state: "on" });
    // Whole, with the app that was deleted since.
    const own = await cluster();
    await restore(own, dump);
    const { databases } = await serving(own.url("agentes"));
    expect(await databases.start()).toEqual({ state: "on" });
    await works(databases, gone);
    await works(databases, kept);
  }, 60_000);

  test("an app that is Paused already keeps no other from a server that starts while a dump runs", async () => {
    const [kept, odd] = [await first.app(), await first.app()];
    const planted = `${await nameOf(first.db, odd)}.planted()`;
    await first.admin.unsafe(`create function ${planted} returns int language sql as 'select 1'`);
    expect((await first.databases.check()).map(({ wrong }) => wrong)).toContain(
      "its schema holds a function, which no App migration makes",
    );
    const { databases } = await serving(first.own.url("agentes"));
    await first.admin.begin(async (tx) => {
      await tx.unsafe(`select pg_advisory_xact_lock_shared(${BACKUP_LOCK})`);
      expect(await databases.start()).toEqual({ state: "on" });
    });
    await works(databases, kept);
    expect(await refused(ask(databases, odd, "select 1 as one"))).toMatchObject({ code: "paused", reason: "database" });
    await first.admin.unsafe(`drop function ${planted}`);
    expect(await first.databases.check()).toEqual([]);
  }, 60_000);

  test("a dump waits for a deletion that began before it", async () => {
    const [kept, gone] = [await first.app(), await first.app()];
    let ended = false;
    let dumping: Promise<string> | undefined;
    await first.db.transaction(async (tx) => {
      await dropAppDatabase(tx, { orgId: gone.orgId, appId: gone.id });
      dumping = backup(first.own).finally(() => {
        ended = true;
      });
      await waiting("locktype = 'advisory'");
      expect(ended).toBe(false);
    });
    const own = await cluster();
    await restore(own, (await dumping) as string);
    const { databases } = await serving(own.url("agentes"));
    expect(await databases.start()).toEqual({ state: "on" });
    await works(databases, kept);
  }, 60_000);
});

describe.skipIf(!SERVER)("a dump taken in the middle of a deletion", () => {
  test("brings back what was left of the app, whose deletion comes to its end there too, and every other app whole", async () => {
    const [kept, gone] = [await first.app(), await first.app()];
    const name = await nameOf(first.db, gone);
    // As its first steps leave it: marked, and with some of its tables dropped.
    await first.db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .update(schema.workspaceApps)
        .set({ handle: `deleted-${gone.id}`, archivedAt: now, deletedAt: now, eraseFrom: now })
        .where(eq(schema.workspaceApps.id, gone.id));
      await tx.execute(sql.raw(`drop table ${name}.orders cascade`));
    });
    const dump = await backup(first.own);
    const own = await cluster();
    await restore(own, dump);
    const { db, databases } = await serving(own.url("agentes"));
    expect(await databases.start()).toEqual({ state: "on" });
    await runAppDeletion({ db }, gone);
    const look = admin(own.url("agentes"));
    expect(await look.unsafe(`select 1 from pg_namespace where nspname = '${name}'`)).toHaveLength(0);
    expect(await db.$count(schema.workspaceApps, eq(schema.workspaceApps.id, gone.id))).toBe(0);
    await works(databases, kept);
    await runAppDeletion({ db: first.db }, gone);
  }, 60_000);
});

describe.skipIf(!SERVER)("a dump somebody changed", () => {
  test("has each app put right or Paused with what was found, and the ones beside it run", async () => {
    const from = await install(await cluster());
    closing.push(from.close, () => from.admin.end({ timeout: 1 }));
    // The server's own, for what is planted to call.
    await from.admin.unsafe(`
      create or replace function public.planted_text() returns text language sql security definer as 'select ''x''::text';
      create or replace function public.planted_trigger() returns trigger language plpgsql security definer as 'begin return new; end'`);
    const fn = (kind: string) => `agentes_apps_run.{app}_${kind}`;
    const source = async (name: string) => {
      const [row] = await from.admin.unsafe(
        `select pg_get_functiondef('${fn("run(text)").replace("{app}", name)}'::regprocedure) as def`,
      );
      return String(row?.def);
    };
    /** What is planted before the dump, and what the standing check says of it once the server started. Null: put right. */
    const planted: [string, string | ((name: string) => Promise<string>), string | string[] | null][] = [
      [
        "another source, without its own check",
        async (name) => (await source(name)).replace(/if current_user.*end if;/, ""),
        null,
      ],
      ["a function that runs as its caller", `alter function ${fn("run(text)")} security invoker`, null],
      ["a function without its settings", `alter function ${fn("rows(text, bigint, bigint)")} reset all`, null],
      ["no function", `drop function ${fn("run(text)")}`, null],
      [
        "one more function, under its name",
        `create function ${fn("run(int)")} returns int language sql as 'select 1'`,
        null,
      ],
      ["another owner of its tables", "alter table {app}.orders owner to agentes", null],
      [
        "a schema and tables open to everyone",
        "grant usage on schema {app} to public; grant all on all tables in schema {app} to public",
        null,
      ],
      [
        "a trigger",
        "create trigger planted before insert on {app}.orders for each row execute function public.planted_trigger()",
        "a trigger",
      ],
      ["a function", "create function {app}.planted() returns int language sql as 'select 1'", "a function"],
      [
        "a default",
        "alter table {app}.orders alter at set default public.planted_text()::timestamptz",
        ["what calls a function off the server's list", "what uses something outside it"],
      ],
      [
        "a view",
        "create view {app}.planted as select name from public.organizations",
        "what uses something outside it",
      ],
      ["a rule", "create rule planted as on insert to {app}.orders do instead nothing", "a rule"],
      [
        "a table others hold on to",
        "create table public.planted (id int references {app}.orders)",
        "a table that another schema's refers to",
      ],
    ];
    const honest = await from.app();
    const apps: App[] = [];
    for (const [name, plant] of planted) {
      const app = await from.app();
      const schemaName = await nameOf(from.db, app);
      const text = typeof plant === "string" ? plant.replaceAll("{app}", schemaName) : await plant(schemaName);
      await from.admin.unsafe(text).catch((error) => Promise.reject(new Error(`${name}: ${error}`)));
      apps.push(app);
    }
    // And of the server's own: an older one of its functions, and one of nobody's.
    await from.admin.unsafe(`
      create or replace function agentes_apps_run.receipt(a_step uuid, a_claim uuid, a_what uuid, a_answer text) returns text language sql as 'select null::text';
      create function agentes_apps_run.still(a_app uuid) returns text language sql security definer as 'select ''yes''::text';
      create function agentes_apps_run.planted() returns text language sql security definer as 'select name from public.organizations limit 1'`);
    const dump = await backup(from.own);

    // On the same PostgreSQL, whose roles are still there: one that may log in, and more.
    const [loose] = apps as [App];
    await from.admin.unsafe(
      `alter role ${await nameOf(from.db, loose)} login password 'planted' inherit createdb bypassrls`,
    );
    for (const target of [await cluster(), from.own]) {
      // Beside the install it was taken from, it is a copy under another name.
      const database = target === from.own ? "restored" : "agentes";
      await restore(target, dump, database);
      const { db, databases, log } = await serving(target.url(database));
      expect(await databases.start()).toEqual({ state: "on" });
      await works(databases, honest);
      const found: [string, string | null][] = [];
      for (const [at, [name]] of planted.entries()) {
        const app = apps[at] as App;
        const failure = await refused(ask(databases, app, "select 1 as one"));
        const [row] = await db
          .select({ broken: schema.workspaceAppDatabases.broken })
          .from(schema.workspaceAppDatabases)
          .where(eq(schema.workspaceAppDatabases.appId, app.id));
        expect([name, failure]).toEqual([
          name,
          row?.broken ? { code: "paused", reason: "database", retryable: false } : null,
        ]);
        found.push([name, row?.broken ?? null]);
        if (!row?.broken) await works(databases, app);
      }
      expect(found).toEqual(
        planted.map(([name, , what]) => [
          name,
          what &&
            [what]
              .flat()
              .map((one) => `its schema holds ${one}, which no App migration makes`)
              .join("; "),
        ]),
      );
      expect(
        log.find(({ message }) => message.startsWith("functions the server has no use for"))?.fields?.functions,
      ).toHaveLength(3);
    }
  }, 90_000);
});
