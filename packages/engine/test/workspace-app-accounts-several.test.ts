/** "Add several": a collection of App accounts filled from a CSV file and the certificates it names (ADR 0408 §7). */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { APP_ACCOUNTS_IN_ONE, APP_ACCOUNTS_SILENT } from "@agenteschat/adapters";
import { eq, schema, sql } from "@agenteschat/db";
import {
  beginSeveral,
  changeAppState,
  connectAppAccount,
  listAppAccounts,
  listAudit,
  type SeveralGiven,
  type SeveralLine,
} from "../src/index";
import { hasOpenssl, makeCertificate, packCertificate } from "./certificate-files";
import { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { type HeldApp, heldApp } from "./held-app";
import { PORTAL_TABLES, type PortalService, portalApp, portalService } from "./portals-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let portal: PortalService;
let h: HeldApp;
const opens = async (index = portalApp()) => {
  h = await heldApp(sandbox, { index, ...PORTAL_TABLES }, portal);
};
beforeEach(() => {
  portal = portalService();
  for (const who of ["ada", "bob", "cleo", "dan"]) portal.doors.set(who, `pass of ${who}`);
}, 60_000);
afterEach(async () => {
  await h.close();
  portal.stop();
}, 60_000);

/** A file, gone through to its end or to where whoever reads stops. */
async function* goes(given: SeveralGiven, options: { signal?: AbortSignal } = {}, asking = h.asking, deps = h.deps) {
  const adding = await beginSeveral(deps, asking, "portal");
  try {
    yield* adding.connect(given, options);
  } finally {
    adding.end();
  }
}
type Files = { name: string; content: Uint8Array }[];
const csvOf = (...lines: string[]) => new TextEncoder().encode(lines.join("\r\n"));
const add = async (
  csv: Uint8Array,
  { certificates = [] as Files, signal, userId = h.f.owner.id } = {} as {
    certificates?: Files;
    signal?: AbortSignal;
    userId?: string;
  },
) => {
  const lines: SeveralLine[] = [];
  const asking = { ...h.asking, userId };
  for await (const line of goes({ csv, certificates }, { signal }, asking)) lines.push(line);
  return lines;
};
/** What a file is refused for, before any of it is tried. */
const refusedFor = (csv: Uint8Array, certificates?: Files) =>
  add(csv, { certificates }).then(
    () => null,
    ({ code, params }) => ({ code: String(code).replace("workspace_app.accounts_", ""), ...params }),
  );
const row = (who: string, password = `pass of ${who}`) => `${who}-key,${who},${password}`;
const HEAD = "key,User,Password";
const keysOf = async () => ((await h.call("list")) as { key: string }[]).map(({ key }) => key);

describe("a file", () => {
  beforeEach(() => opens(), 60_000);

  test("connects each good row, says why each other one failed, and leaves a key the collection has", async () => {
    await connectAppAccount(h.deps, h.asking, "portal", {
      key: "ada-key",
      over: null,
      fields: { user: { value: "ada" }, password: { value: "pass of ada" } },
    });
    const { revision } = (await h.account("ada-key", "portal")) as { revision: string };
    const lines = await add(
      csvOf(
        HEAD,
        row("ada", "another"),
        row("bob"),
        "",
        row("cleo", "wrong one"),
        "dan-key,dan,",
        ",dan,x",
        row("dan"),
      ),
    );
    expect(lines).toMatchObject([
      { kind: "read", total: 6, unnamed: 0 },
      { kind: "had", row: 2, key: "ada-key" },
      { kind: "connected", row: 3, key: "bob-key", unchecked: false },
      { kind: "failed", row: 5, key: "cleo-key", check: { why: "failed", said: "Wrong password ••• for •••" } },
      { kind: "failed", row: 6, key: "dan-key", refusal: { code: "workspace_app.accounts_row_twice" } },
      { kind: "failed", row: 7, key: "", refusal: { code: "workspace_app.account_key_invalid" } },
      { kind: "failed", row: 8, key: "dan-key", refusal: { params: { rows: "6, 8" } } },
      { kind: "over", stopped: null },
    ]);
    expect(await keysOf()).toEqual(["ada-key", "bob-key"]);
    expect((await h.account("ada-key", "portal"))?.revision).toBe(revision);
    expect(await h.call("visit", { key: "bob-key" })).toEqual({ status: 200, text: "Client of bob" });
    await h.settle();
    expect((await h.call("heard")).sort()).toEqual(["ada-key connected", "bob-key connected"]);
  });

  test("says no short value of a row either, and names only some of the rows that share a key", async () => {
    portal.answers((user, password) => new Response(`No ${user} with ${password}, 12345 left`, { status: 401 }));
    expect((await add(csvOf(HEAD, "k1,zoe,1234")))[1]).toMatchObject({
      check: { said: "No ••• with •••, 12345 left" },
    });
    const [, first] = await add(csvOf(HEAD, ...Array.from({ length: 30 }, () => row("ada"))));
    expect(first).toMatchObject({ refusal: { params: { rows: "2, 3, 4, 5, 6, 7, 8, 9, 10, 11…" } } });
    const [, long] = await add(csvOf(HEAD, `${"k".repeat(5000)},ada,x`));
    expect(long).toMatchObject({ kind: "failed", key: "k".repeat(200) });
  });

  test("leaves no value of its in the audit log, a job, an error or what it says of a row", async () => {
    portal.answers((user, password) => new Response(`${user} and ${password} are no pair`, { status: 401 }));
    const secrets = ["someone-in-the-file", "a very secret word"];
    const lines = await add(csvOf(HEAD, `k1,${secrets.join(",")}`, "k2,,a very secret word"));
    expect(lines).toMatchObject([{}, { check: { said: "••• and ••• are no pair" } }, { refusal: {} }, {}]);
    portal.answers(() => new Response("fine"));
    await add(csvOf(HEAD, `k1,${secrets.join(",")}`));
    const audit = await listAudit(h.f.db, h.f.owner.id, h.f.org.id);
    const entries = audit.rows.filter(({ action }) => action === "workspace_app.account_connected");
    expect(entries).toMatchObject([{ details: { account: "portal", key: "k1", fields: 2 } }]);
    const { rows: tables } = (await h.f.db.execute(
      sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
    )) as unknown as { rows: { name: string }[] };
    for (const { name } of tables) {
      const { rows } = (await h.f.db.execute(
        sql`select count(*)::int as n from ${sql.identifier(name)} t where t::text like ${`%${secrets[1]}%`} or t::text like ${`%${secrets[0]}%`}`,
      )) as unknown as { rows: { n: number }[] };
      expect({ name, n: rows[0]?.n }).toEqual({ name, n: 0 });
    }
    expect(JSON.stringify([lines, audit])).not.toContain(secrets[1]);
  });

  test("is read with commas, semicolons or tabs, quotes, any order of its columns, and what a spreadsheet writes", async () => {
    portal.doors.set("ada", 'a;b,"c"');
    const cell = '"a;b,""c"""';
    const utf16 = (text: string) => new Uint8Array(Buffer.from(`\ufeff${text}`, "utf16le"));
    for (const [i, file] of [
      csvOf(`\ufeffKEY;password;user`, `K;${cell};ada`),
      csvOf("sep=;", "key;User;Password", `K;ada;${cell}`),
      csvOf("key,User,Password,,", `K,ada,${cell},,`),
      utf16(`key\tUser\tPassword\r\nK\tada\t${cell}\r\n`),
      new TextEncoder().encode(`key,User,Password\nK,ada,${cell}`),
      new TextEncoder().encode(`key,User,Password\rK,ada,${cell}\r`),
    ].entries()) {
      const text =
        file[0] === 0xff ? utf16(Buffer.from(file).toString("utf16le").slice(1).replace("\nK\t", `\nK${i}\t`)) : null;
      const its =
        text ??
        new TextEncoder().encode(
          new TextDecoder("utf-8", { ignoreBOM: true }).decode(file).replace(/([\r\n])K/, `$1K${i}`),
        );
      expect(await add(its)).toMatchObject([{}, { kind: "connected", row: 2, key: `K${i}` }, { stopped: null }]);
    }
  });

  test("that can't be told what it says is refused whole, and nobody is connected", async () => {
    const cases: [string, Uint8Array, object][] = [
      ["no key column", csvOf("User,Password", "ada,x"), { code: "file_no_key" }],
      ["the first line left out", csvOf("k,ada,pass of ada"), { code: "file_no_key" }],
      [
        "a column nobody knows",
        csvOf("key,User,Password,Note", "k,ada,x,y"),
        { code: "file_unknown_column", column: "D" },
      ],
      ["one twice", csvOf("key,User,Password,user", "k,ada,x,ada"), { code: "file_same_column", column: "D" }],
      ["one missing", csvOf("key,User", "k,ada"), { code: "file_missing_column", column: "Password" }],
      ["a quote left open", csvOf(HEAD, row("bob"), 'k,ada,"x', row("cleo")), { code: "file_quote", row: 3 }],
      ["a quote that ends early", csvOf(HEAD, 'k,ada,"x', 'l,bob,"y"'), { code: "file_quote", row: 2 }],
      ["no rows", csvOf(HEAD, "", ",,"), { code: "file_empty" }],
      ["nothing", new Uint8Array(), { code: "file_empty" }],
      ["a spreadsheet's own file", new Uint8Array([80, 75, 3, 4, 0, 0]), { code: "file_encoding" }],
      ["other letters", new Uint8Array([...csvOf(HEAD), 10, 107, 44, 97, 44, 0xe9, 0xe1]), { code: "file_encoding" }],
      ["a million rows", csvOf(HEAD, "k,a,b\n".repeat(1_000_000)), { code: "file_rows", max: APP_ACCOUNTS_IN_ONE }],
    ];
    const said = [];
    for (const [what, file] of cases) said.push([what, await refusedFor(file)]);
    expect(said as unknown).toMatchObject(cases.map(([what, , why]) => [what, why]));
    expect(await keysOf()).toEqual([]);
    expect(portal.seen).toEqual([]);
  });

  test("counts its rows as a spreadsheet does, where a cell takes several lines", async () => {
    expect(await add(csvOf(HEAD, 'k,ada,"one\n\ntwo"', "", row("bob")))).toMatchObject([
      {},
      { kind: "failed", row: 2 },
      { kind: "connected", row: 4 },
      {},
    ]);
  });

  test("with a cell too many doesn't have that row guessed at", async () => {
    expect(await add(csvOf(HEAD, "k,ada,pass, of ada", row("bob")))).toMatchObject([
      {},
      { kind: "failed", row: 2, refusal: { code: "workspace_app.accounts_row_wide" } },
      { kind: "connected", row: 3 },
      {},
    ]);
  });

  test("keeps a cell that looks like a formula as the text it is", async () => {
    portal.doors.set("ada", "=1+1");
    expect(await add(csvOf(HEAD, "=cmd|x!A1,ada,=1+1"))).toMatchObject([
      {},
      { kind: "connected", key: "=cmd|x!A1" },
      {},
    ]);
  });

  test("is only for who looks after the app, and one of a workspace at a time", async () => {
    const member = await addMember(h.f.db, h.f.org.id, "member");
    await expect(add(csvOf(HEAD, row("ada")), { userId: member.id })).rejects.toMatchObject({
      code: expect.any(String),
    });
    const adding = await beginSeveral(h.deps, h.asking, "portal");
    await expect(add(csvOf(HEAD, row("ada")))).rejects.toMatchObject({ code: "workspace_app.accounts_adding" });
    adding.end();
    expect(await add(csvOf(HEAD, row("ada")))).toMatchObject([{}, { kind: "connected" }, {}]);
  });

  test("that its person stops leaves the first rows connected, and nothing after them", async () => {
    const leaves = new AbortController();
    let answered = 0;
    portal.waits(async () => {
      if (++answered > 2) await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const lines: SeveralLine[] = [];
    const csv = csvOf(HEAD, ...["ada", "bob", "cleo", "dan"].map((who) => row(who)));
    for await (const line of goes({ csv, certificates: [] }, { signal: leaves.signal })) {
      lines.push(line);
      if (line.kind === "connected") leaves.abort();
    }
    expect(lines).toHaveLength(2);
    expect(await keysOf()).toEqual(["ada-key"]);
    // The same file again goes on from there.
    expect((await add(csv)).map(({ kind }) => kind)).toEqual([
      "read",
      "had",
      "connected",
      "connected",
      "connected",
      "over",
    ]);
  });

  test("stops where the app may not connect any more, and says why", async () => {
    portal.waits(async (user) => {
      if (user === "bob") await changeAppState({ ...h.deps, pubsub: h.f.pubsub } as never, h.asking, "archive");
    });
    const lines = await add(csvOf(HEAD, row("ada"), row("bob"), row("cleo")));
    expect(lines.at(-1)).toMatchObject({ kind: "over", stopped: { code: expect.stringContaining("workspace_app.") } });
    expect(lines.filter(({ kind }) => kind === "connected").length).toBeLessThan(3);
  });
});

describe("a file whose checks get no answer", () => {
  beforeEach(() => opens(), 60_000);
  /** Goes through it with an App sandbox that answers as `call` says. */
  const through = async (csv: Uint8Array, call: (real: () => unknown) => unknown) => {
    const { appSandbox: real } = h.deps;
    const asked = (...args: Parameters<typeof real.call>) => call(() => real.call(...args));
    const lines: SeveralLine[] = [];
    const deps = { ...h.deps, appSandbox: { ...real, call: asked } } as never;
    for await (const line of goes({ csv, certificates: [] }, {}, h.asking, deps)) lines.push(line);
    return lines;
  };
  const many = csvOf(HEAD, ...Array.from({ length: 40 }, (_, i) => `k${i},u,p`));
  const stopped: SeveralLine = { kind: "over", stopped: { code: "workspace_app.accounts_no_answer" } };

  test("isn't tried to its end", async () => {
    const error = { code: "timed_out", retryable: true };
    const lines = await through(many, async () => ({ ok: false, error, logs: [] }));
    expect(lines).toHaveLength(APP_ACCOUNTS_SILENT + 2);
    expect(lines.at(-1)).toEqual(stopped);
  });

  test("nor where the service takes no connection, once each was tried again", async () => {
    portal.stop();
    const lines = await add(many);
    expect(lines).toHaveLength(APP_ACCOUNTS_SILENT + 2);
    expect(lines[1]).toMatchObject({ kind: "failed", check: { why: "failed", said: "fetch failed" } });
    expect(lines.at(-1)).toEqual(stopped);
  });

  test("goes on in the next minute where the app may make no more calls in this one", async () => {
    let left = 12;
    const error = { code: "rate_limited", retryable: true, seconds: 1 };
    const lines = await through(csvOf(HEAD, row("ada"), row("bob")), async (real) =>
      left-- > 0 ? { ok: false, error, logs: [] } : real(),
    );
    expect(lines.map(({ kind }) => kind)).toEqual(["read", "connected", "connected", "over"]);
  });
});

describe.skipIf(!hasOpenssl)("a file whose rows name certificates", () => {
  beforeEach(() => opens(portalApp({ certificate: true })), 60_000);

  test("gives each account its own, and says of a row whose isn't there or doesn't open", async () => {
    const made = await Promise.all(["Acme", "Bolt"].map((name) => makeCertificate({ name: `/CN=${name}` })));
    const [acme, bolt] = await Promise.all(made.map((one) => packCertificate(one, { password: "open sesame" })));
    const certificates = [
      { name: "Acme.pfx", content: acme as Uint8Array },
      { name: "bólt.pfx".normalize("NFD"), content: bolt as Uint8Array },
      { name: "spare.pfx", content: acme as Uint8Array },
    ];
    const lines = await add(
      csvOf(
        "key,User,Password,Certificate,Certificate password",
        "a,ada,pass of ada,acme.PFX,open sesame",
        "b,bob,pass of bob,bólt.pfx,open sesame",
        "c,cleo,pass of cleo,my secret by mistake,open sesame",
        "d,dan,pass of dan,Acme.pfx,wrong",
      ),
      { certificates },
    );
    expect(lines).toMatchObject([
      { kind: "read", total: 4, unnamed: 1 },
      { kind: "connected", key: "a" },
      { kind: "connected", key: "b" },
      {
        kind: "failed",
        key: "c",
        refusal: { code: "workspace_app.accounts_file_not_chosen", params: { field: "company" } },
      },
      {
        kind: "failed",
        key: "d",
        refusal: { code: "workspace_app.certificate_password", params: { field: "company" } },
      },
      { kind: "over", stopped: null },
    ]);
    expect(JSON.stringify(lines)).not.toContain("my secret by mistake");
    const kept = await h.f.db
      .select({ certificate: schema.workspaceAppAccountFields.certificate, key: schema.workspaceAppAccounts.key })
      .from(schema.workspaceAppAccountFields)
      .innerJoin(
        schema.workspaceAppAccounts,
        eq(schema.workspaceAppAccounts.id, schema.workspaceAppAccountFields.accountId),
      )
      .where(eq(schema.workspaceAppAccountFields.field, "company"))
      .orderBy(schema.workspaceAppAccounts.key);
    expect(kept.map(({ certificate }) => certificate?.subject)).toEqual([
      expect.stringContaining("Acme"),
      expect.stringContaining("Bolt"),
    ]);
    // Sent again with the one file that was amiss: the others are there already, and need theirs no more.
    const again = csvOf(
      "key,User,Password,Certificate,Certificate password",
      "a,ada,pass of ada,acme.PFX,open sesame",
      "b,bob,pass of bob,bólt.pfx,open sesame",
      "d,dan,pass of dan,spare.pfx,open sesame",
    );
    expect((await add(again, { certificates: certificates.slice(2) })).map(({ kind }) => kind)).toEqual([
      "read",
      "had",
      "had",
      "connected",
      "over",
    ]);
  });

  test("is refused where two of them have one name", async () => {
    const content = new Uint8Array([1]);
    const files = ["a.pfx", "A.pfx"].map((name) => ({ name, content }));
    expect(await refusedFor(csvOf("key,User,Password,Certificate", "a,b,c,a.pfx"), files)).toEqual({
      code: "file_twice",
      file: "A.pfx",
    });
  });
});

test("the file to fill in has a column a field, under a name no spreadsheet runs and no other column has", async () => {
  await opens(
    portalApp({
      certificate: true,
      extra: 'key: plain({ label: "Key" }), sum: secret({ label: "=SUM(A1)" }), again: secret({ label: "user" }),',
    }),
  );
  const [its] = await listAppAccounts(h.f.db, h.asking);
  expect(its?.many?.columns).toEqual([
    "key",
    "User",
    "Password",
    "Certificate",
    "Certificate password",
    "key (5)",
    "sum",
    "again",
  ]);
});
