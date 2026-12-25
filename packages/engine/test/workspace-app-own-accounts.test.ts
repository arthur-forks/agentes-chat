/**
 * A person's own App account (ADR 0408 §7, ADR 0409 §8): whose a call uses, for how long it is lent, and all that takes it
 * back. Its service is one server on this computer that answers with the key it was sent.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { request as httpRequest } from "node:http";
import { APP_ACCOUNTS_KEPT, type AppCaller } from "@agenteschat/adapters";
import { and, eq, isNull, schema, sql } from "@agenteschat/db";
import {
  answerLending,
  appAccess,
  appChanged,
  appVersionPage,
  callFromPage,
  changeAppAccess,
  changeAppState,
  connectAppAccount,
  decideReachRequest,
  deleteAccount,
  deleteWorkspaceApp,
  drainOutbox,
  lendOwnAccount,
  listAppAccounts,
  listAppAudit,
  listLentApps,
  makeVersionLive,
  openAppPage,
  removeMember,
  takeBackOwnAccount,
} from "../src/index";
import { callAppTool } from "../src/workspace-apps/call";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { versionOf } from "../src/workspace-apps/versions";
import { type ExecutionsApp, executionsApp, executionsSandbox, type Outside } from "./executions-app";
import { addMember } from "./fixtures";

/** What the service got, by its key, and how it answers. */
let seen: string[] = [];
let answer: (key: string) => Response | Promise<Response>;
let service: Bun.Server<undefined>;
beforeAll(() => {
  service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const key = req.headers.get("x-key") ?? "";
      seen.push(key);
      return answer(key);
    },
  });
});
// biome-ignore lint/suspicious/noExplicitAny: what an app answers.
type Any = any;
const outside: Outside = {
  request: ((options: Record<string, unknown>, onAnswer: (res: unknown) => void) => {
    const { method, path, headers, hostname } = options;
    const to = { hostname: "127.0.0.1", port: service.port, method, path, agent: false };
    return httpRequest({ ...to, headers: { host: hostname, ...(headers as object) } } as never, onAnswer);
  }) as unknown as Outside["request"],
  resolve: async () => [{ address: "93.184.216.34", family: 4 }],
};

const DRIVE = `drive: account({ scope: "person", hosts: HOSTS,
  auth: secrets({ key: secret({ label: "Key" }), name: secret({ label: "Name", readable: true }) }) })`;
const indexOf = (
  hosts: string[],
  accounts = DRIVE,
) => `import { AppError, account, defineApp, durable, mutation, query, secret, secrets, z } from "@agenteschat/app";
type Any = any;
const whose = z.object({ person: z.string().optional() });
const sends = async (ctx: Any, person?: string, host = "drive.example.com") => {
  const { key } = await ctx.accounts.drive.get(person === undefined ? undefined : { person });
  return (await fetch("https://" + host + "/", { headers: { "x-key": key } })).text();
};
export default defineApp({ name: "Files", description: "Files of each person", language: "en",
  accounts: { ${accounts.replace("HOSTS", JSON.stringify(hosts))} },
  tools: {
    names: query({ description: "Who it is", input: whose }, async (ctx: Any, { person }) => (await ctx.accounts.drive.get(person && { person })).name),
    sends: mutation({ description: "Calls the service", input: whose.extend({ host: z.string().optional() }) }, (ctx, { person, host }) => sends(ctx, person, host)),
    later: mutation({ description: "Holds it, and calls the service twice", input: whose }, async (ctx: Any, { person }) => {
      const { key } = await ctx.accounts.drive.get(person && { person });
      await fetch("https://drive.example.com/");
      return (await fetch("https://drive.example.com/", { headers: { "x-key": key } })).text();
    }),
    dead: mutation({ description: "Calls it dead", input: whose }, (ctx: Any, { person }) => ctx.accounts.drive.needsReconnect("It is over", person && { person })),
    says: mutation({ description: "Says a word", input: z.object({ word: z.string() }) }, (_ctx, { word }) => { throw new AppError("odd", "It is " + word); }),
    start: mutation({ description: "Starts one", input: z.object({ name: z.string(), input: z.any(), options: z.any().optional() }) },
      (ctx: Any, { name, input }) => ctx.durable[name].start(input)),
    notes: query({ description: "Nothing", input: z.object({}) }, () => []),
  },
  durable: {
    files: durable({ input: whose }, (step, { person }) => step.do("asks", { retries: { limit: 0 } }, (ctx) => sends(ctx, person))),
    both: durable({ input: z.object({ people: z.array(z.string()) }) }, (step, { people }) =>
      step.do("asks", { retries: { limit: 0 } }, (ctx) => Promise.all(people.map((person) => sends(ctx, person))))),
  },
});
`;

const sandbox = executionsSandbox();
afterAll(() => {
  service.stop(true);
  return sandbox.close();
});
let a: ExecutionsApp;
let [ana, bia, caio] = ["", "", ""];
beforeEach(async () => {
  [seen, answer] = [[], (key) => new Response(`it is ${key}`)];
  a = await executionsApp(sandbox, { "index.ts": indexOf(["drive.example.com"]) }, outside);
  ana = a.f.owner.id;
  [bia, caio] = [
    (await addMember(a.f.db, a.f.org.id, "member", "Bia")).id,
    (await addMember(a.f.db, a.f.org.id, "member", "Caio")).id,
  ];
  await openTo([bia, caio]);
});
afterEach(() => a.close());

const as = (userId: string) => ({ ...a.asking, userId });
async function openTo(people: string[], level: "use" | null = "use") {
  const changes = people.map((id) => ({ who: { type: "person" as const, id }, level }));
  const { request } = await changeAppAccess(a.deps, a.asking, { changes });
  if (level && request) await approve(request);
  await settle();
}
const approve = ({ id, pieces }: { id: string; pieces: { id: string }[] }) =>
  decideReachRequest(
    a.deps,
    { ...a.asking, request: id },
    pieces.map(({ id }) => ({ id })),
  );
/** What the workers do of what changed about the app. */
const settle = () =>
  drainOutbox(a.f.db, {
    [APP_CHANGED_JOB]: ({ payload, orgId }) =>
      appChanged(
        { ...a.deps, pubsub: a.f.pubsub },
        { id: String(payload.appId), orgId: String(orgId) },
        { state: payload.state === true },
      ),
  });
const theirs = async (userId: string) => {
  const [one] = await listAppAccounts(a.f.db, as(userId));
  if (!one) throw new Error("the app has no account");
  return one;
};
/** Each one's key is their own, so that the service says whose it got. */
const keyOf = (userId: string) => `key-of-${userId}-long-enough`;
async function lend(userId: string, away = false, hosts = ["drive.example.com"]) {
  const over = (await theirs(userId)).form?.over ?? null;
  const fields = { key: { value: keyOf(userId) }, name: { value: `name-of-${userId}` } };
  expect(await connectAppAccount(a.deps, as(userId), "drive", { over, lends: { away, hosts }, fields })).toBeNull();
}
const code = (call: Promise<unknown>): Promise<unknown> =>
  call.then(
    (value) => ({ value }),
    ({ failure }) => failure,
  );
const NOT_LENT = { code: "not_lent", what: "drive", reason: "account", retryable: false };
/** A call as something other than a page makes it. */
async function callAs(caller: AppCaller, tool: string, input: unknown = {}) {
  const [row] = await a.f.db.select().from(schema.workspaceAppVersions);
  const version = versionOf(row as NonNullable<typeof row>);
  const found = version.declaration.tools.find(({ path }) => path.join(".") === tool);
  if (!found) throw new Error("no such tool");
  const answered = await callAppTool(
    a.deps,
    version,
    found,
    { state: "live" },
    { kind: found.kind === "read" ? "read" : "action", input, caller },
  );
  return answered.ok ? answered.value : answered.error;
}
const agentFor = (person?: string): AppCaller => ({
  via: "agent",
  agent: { id: a.f.agent.id, name: "Ivo" },
  ...(person ? { person: { id: person, name: "Somebody" } } : {}),
});
const haltOf = async (id: string) => (await a.row(id)).halt;

describe("while I use it", () => {
  beforeEach(async () => {
    await lend(ana);
    await lend(bia);
  });

  test("a call a person is behind uses theirs and nobody else's, also with two at once", async () => {
    const held = Promise.withResolvers<void>();
    answer = async (key) => {
      if (seen.length === 2) held.resolve();
      await held.promise;
      return new Response(`it is ${key}`);
    };
    // Neither is answered before both are out.
    const both = await Promise.all([a.call("sends", {}, ana), a.call("sends", {}, bia)]);
    expect([...seen].sort()).toEqual([keyOf(ana), keyOf(bia)].sort());
    // Each reads its own Stand-in, where the service said the key.
    expect(new Set(both).size).toBe(2);
    expect(both.join()).not.toContain("key-of-");
    expect(await Promise.all([a.call("names", {}, ana), a.call("names", {}, bia)])).toEqual([
      `name-of-${ana}`,
      `name-of-${bia}`,
    ]);
    expect(await callAs(agentFor(bia), "names")).toBe(`name-of-${bia}`);
  });

  test("naming somebody else, or nobody there: refused, whoever asks", async () => {
    expect(await code(a.call("names", { person: ana }, ana))).toEqual({ value: `name-of-${ana}` });
    expect(await code(a.call("names", { person: ana }, bia))).toEqual(NOT_LENT);
    expect(await code(a.call("sends", {}, caio))).toEqual(NOT_LENT);
    expect(await callAs(agentFor(caio), "names", { person: ana })).toEqual(NOT_LENT);
    expect(await callAs(agentFor(), "names", { person: ana })).toEqual(NOT_LENT);
    expect(await callAs(agentFor(), "names")).toEqual(NOT_LENT);
    expect(seen).toEqual([]);
  });

  test("an execution doesn't use it, though they started it and look at the page", async () => {
    const ids = [await a.start("files"), await a.start("files", { person: ana })];
    await a.settle();
    for (const id of ids)
      expect(await haltOf(id)).toMatchObject({ why: "step_failed", error: { code: "not_lent", what: "drive" } });
    expect(seen).toEqual([]);
  });

  test("a Watch several people hold answers each with their own", async () => {
    const run = (userId: string) =>
      callFromPage(a.deps, as(userId), { tool: "names", input: {}, watch: true }).then(({ ok, ...rest }: Any) => ({
        ok,
        ...rest,
      }));
    const [mine, hers, his] = await Promise.all([run(ana), run(bia), run(caio)]);
    expect([mine, hers, his]).toMatchObject([
      { ok: true, value: `name-of-${ana}` },
      { ok: true, value: `name-of-${bia}` },
      { ok: false, error: NOT_LENT },
    ]);
  });

  test("what the app's code kept of one person's is masked where it says it in another's call", async () => {
    // A process of an app lasts, and its code may hold what it read: `says` is given it here.
    const answered = await callFromPage(a.deps, as(caio), {
      tool: "says",
      input: { word: `name-of-${bia}` },
      watch: false,
    });
    expect(answered).toMatchObject({ ok: false, error: { appCode: "odd", message: "It is •••" } });
  });
});

describe("also when I'm away", () => {
  beforeEach(async () => {
    await lend(ana, true);
    await lend(bia);
  });

  test("an execution uses it, by default of whoever started it, and nobody's who didn't lend it so", async () => {
    const [mine, named, hers] = [
      await a.start("files"),
      await a.start("files", { person: ana }),
      await a.start("files", { person: bia }),
    ];
    await a.settle();
    expect(await a.states([mine, named, hers])).toEqual(["done", "done", "halted"]);
    expect(await haltOf(hers)).toMatchObject({ error: { code: "not_lent", what: "drive" } });
    expect(seen).toEqual([keyOf(ana), keyOf(ana)]);
  });

  test("one Step for two people sends each one's to the service, and none in the other's place", async () => {
    await lend(caio, true);
    const id = await a.start("both", { people: [ana, caio] });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "done" });
    expect([...seen].sort()).toEqual([keyOf(ana), keyOf(caio)].sort());
  });

  test("a person at the page is still answered with nobody's but theirs", async () => {
    expect(await code(a.call("names", { person: ana }, bia))).toEqual(NOT_LENT);
  });

  test("a level lowered between two tries: the next one is refused", async () => {
    const { form } = await theirs(ana);
    const id = await a.start("files");
    await lendOwnAccount(a.deps, as(ana), "drive", {
      over: form?.over as string,
      away: false,
      hosts: ["drive.example.com"],
    });
    await a.settle();
    expect(await haltOf(id)).toMatchObject({ error: { code: "not_lent", what: "drive" } });
    expect(await a.call("names")).toBe(`name-of-${ana}`);
    expect((await theirs(ana)).own).toMatchObject({ away: false });
    expect(await audited("level_changed")).toMatchObject([{ level: "in_use", from: "away" }]);
    // Not even its owner reads of it among the app's own entries.
    const { rows } = await listAppAudit(a.f.db, a.asking);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter(({ action }) => action.includes("own_account"))).toEqual([]);
  });

  test("the app calls it dead: its person is told, whoever owns the app is not, and nobody else's is", async () => {
    await lend(bia, true);
    expect(await callAs({ via: "execution" }, "dead", { person: bia })).toBeNull();
    await settle();
    const told = await notices();
    expect(told).toMatchObject([{ userId: bia, source: { own: true }, latest: { title: "drive", reason: "app" } }]);
    expect(await code(a.call("names", {}, bia))).toMatchObject({ code: "needs_reconnect", what: "drive" });
    expect(await a.call("names")).toBe(`name-of-${ana}`);
    await lend(bia, true);
    await settle();
    expect(await notices()).toEqual([]);
  });
});

/** Who changed it and what of it, as the audit log keeps it. */
const audited = async (what: string) =>
  (await a.f.db.select().from(schema.auditLog))
    .filter(({ action }) => action === `workspace_app.own_account_${what}`)
    .map(({ details }) => details);
const notices = () =>
  a.f.db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.kind, "workspace_app_account"), isNull(schema.notifications.doneAt)));

describe("ends at once", () => {
  const rows = () => a.f.db.$count(schema.workspaceAppAccounts);
  const ends: [string, () => Promise<unknown>, string | null][] = [
    ["is taken back", () => takeBackOwnAccount(a.deps, as(bia), "drive"), null],
    ["goes as the app closes to them", () => openTo([bia], null), "closed"],
    ["goes as they leave", () => removeMember(a.f.db, bia, a.f.org.id, bia), "left"],
    ["goes as somebody removes them", () => removeMember(a.f.db, ana, a.f.org.id, bia), "left"],
    ["goes with their account", () => deleteAccount(a.f.db, bia), null],
    [
      "goes as nobody approves the app's use of it any more",
      () => changeAppAccess(a.deps, a.asking, { changes: [], accountsOut: ["drive"] }),
      "reach",
    ],
  ];
  for (const [what, end, why] of ends)
    test(`it ${what}, a call that is out with it too`, async () => {
      await lend(bia, true);
      await lend(caio);
      const held = Promise.withResolvers<Response>();
      answer = () => held.promise;
      // Their own call, and work that goes on for them.
      const waiting = callAs({ via: "execution" }, "sends", { person: bia });
      while (seen.length === 0) await Bun.sleep(5);
      await end();
      expect(await waiting).toMatchObject({ code: expect.stringMatching(/not_lent|host_not_approved/) });
      held.resolve(new Response("late"));
      expect(await callAs({ via: "execution" }, "sends", { person: bia })).toMatchObject({ code: "not_lent" });
      expect(seen).toHaveLength(1);
      await settle();
      expect(await rows()).toBe(why === "reach" ? 0 : 1);
      const taken = await audited("taken_back");
      if (what !== "goes with their account")
        expect(taken).toContainEqual(
          expect.objectContaining({ account: "drive", level: "away", ...(why ? { why } : {}) }),
        );
      expect(JSON.stringify(taken)).not.toContain("key-of-");
    });

  const lower = async () => {
    const over = (await theirs(bia)).form?.over as string;
    await lendOwnAccount(a.deps, as(bia), "drive", { over, away: false, hosts: ["drive.example.com"] });
  };
  for (const [what, end] of [
    ["taken back", () => takeBackOwnAccount(a.deps, as(bia), "drive")],
    ["lent for less", lower],
  ] as const)
    test(`${what} between two requests of one call: the second is refused, and nothing goes out for it`, async () => {
      await lend(bia, true);
      answer = async (key) => {
        if (key === "") await end();
        return new Response("ok");
      };
      expect(await callAs({ via: "execution" }, "later", { person: bia })).toEqual(NOT_LENT);
      expect(seen).toEqual([""]);
    });

  test("while their account is blocked it isn't lent, and is again after", async () => {
    await lend(bia, true);
    const block = (blockedAt: Date | null) =>
      a.f.db.update(schema.users).set({ blockedAt }).where(eq(schema.users.id, bia));
    await block(new Date());
    expect(await callAs({ via: "execution" }, "names", { person: bia })).toEqual(NOT_LENT);
    await block(null);
    expect(await callAs({ via: "execution" }, "names", { person: bia })).toBe(`name-of-${bia}`);
  });

  test("under a hold of the workspace it may be lent for less, and for no more", async () => {
    await lend(bia, true);
    const { form } = await theirs(bia);
    await a.f.db.update(schema.organizations).set({ standing: "hold" }).where(eq(schema.organizations.id, a.f.org.id));
    const lends = (away: boolean, hosts: string[]) =>
      lendOwnAccount(a.deps, as(bia), "drive", { over: form?.over as string, away, hosts });
    await lends(false, ["drive.example.com"]);
    expect((await theirs(bia)).own).toMatchObject({ away: false });
    await expect(lends(true, ["drive.example.com"])).rejects.toMatchObject({ code: "org.paused" });
    expect((await theirs(bia)).own).toMatchObject({ away: false });
  });

  test("an app that keeps as many accounts as it may takes no other one", async () => {
    const { orgId, id } = a.app;
    await a.f.db.execute(sql`insert into workspace_app_accounts (id, org_id, app_id, account, revision)
      select gen_random_uuid(), ${orgId}, ${id}, 'old-' || n, gen_random_uuid() from generate_series(1, ${APP_ACCOUNTS_KEPT}) n`);
    await expect(lend(bia)).rejects.toMatchObject({ code: "workspace_app.accounts_full" });
  });

  test("once the app is deleted nobody finds it among theirs, before anything of it was taken away", async () => {
    await lend(bia);
    await a.f.db.update(schema.workspaceApps).set({ archivedAt: new Date() });
    expect(await listLentApps(a.f.db, as(bia))).toHaveLength(1);
    await deleteWorkspaceApp(a.deps as never, a.asking);
    expect(await listLentApps(a.f.db, as(bia))).toEqual([]);
  });

  test("it is not somebody else's to take back, nor to see", async () => {
    await lend(bia);
    await expect(takeBackOwnAccount(a.deps, as(ana), "drive")).rejects.toMatchObject({
      code: "workspace_app.no_account",
    });
    expect(await theirs(ana)).toMatchObject({ state: "not_connected", connectedBy: null, ask: null, own: {} });
    expect(await listLentApps(a.f.db, as(ana))).toMatchObject([{ accounts: [] }]);
    expect(await rows()).toBe(1);
  });
});

describe("what a person is asked before the app's page", () => {
  const asked = async (userId = bia) => (await openAppPage(a.deps, as(userId))).lending;
  const STRIP = { shows: "strip", why: "not_lent", account: "drive" } as const;

  test("a card, once: after an answer a strip, and nothing while it is lent", async () => {
    expect(await asked()).toEqual({ ...STRIP, shows: "card" });
    await answerLending({ ...a.deps, pubsub: a.f.pubsub }, as(bia), {
      accounts: ["drive", "nothing-of-the-app"],
      view: true,
    });
    expect(await asked()).toEqual(STRIP);
    // Somebody else's answer is theirs alone.
    expect(await asked(caio)).toMatchObject({ shows: "card" });
    await lend(bia);
    expect(await asked()).toBeNull();
    await takeBackOwnAccount(a.deps, as(bia), "drive");
    expect(await asked()).toEqual(STRIP);
    expect((await theirs(bia)).own).toMatchObject({ takenBackAt: expect.any(Date) });
    await lend(bia);
    expect((await theirs(bia)).own).toMatchObject({ takenBackAt: null });
  });

  test("an Archived app asks nothing", async () => {
    await changeAppState({ ...a.deps, pubsub: a.f.pubsub }, a.asking, "archive");
    expect(await asked()).toBeNull();
  });

  test("the app closes to them and opens again: it asks anew", async () => {
    await lend(bia);
    await openTo([bia], null);
    await openTo([bia]);
    expect(await asked()).toMatchObject({ shows: "card" });
  });

  test("nothing of what they are asked, or answered, is the owner's to know", async () => {
    await answerLending({ ...a.deps, pubsub: a.f.pubsub }, as(bia), { accounts: ["drive"], view: false });
    expect(await asked(ana)).toMatchObject({ shows: "card" });
    expect(JSON.stringify(await listAppAccounts(a.f.db, a.asking))).not.toContain(bia);
  });

  test("a later Version asks for one more host: it goes there once they agree, and to the others meanwhile", async () => {
    await lend(ana, true);
    await lend(bia);
    const hosts = ["drive.example.com", "new.example.com"];
    expect(await a.submit({ "index.ts": indexOf(hosts) }, 1)).toMatchObject({ live: false });
    const { request } = await appAccess(a.f.db, a.asking);
    await approve(request as NonNullable<typeof request>);
    await settle();
    // Work that goes on without them is what stands still for it: it waits in the inbox of whoever lent it so.
    expect(await notices()).toMatchObject([{ userId: ana, latest: { reason: "new_host" } }]);
    expect(await asked(bia)).toEqual({ ...STRIP, why: "new_host" });
    expect((await theirs(bia)).own).toMatchObject({ newHosts: ["new.example.com"] });
    expect(await a.call("sends", {}, bia)).toBeString();
    expect(await code(a.call("sends", { host: "new.example.com" }, bia))).toEqual(NOT_LENT);
    expect(seen).toEqual([keyOf(bia)]);
    for (const [who, away] of [
      [bia, false],
      [ana, true],
    ] as const) {
      const { form } = await theirs(who);
      await lendOwnAccount(a.deps, as(who), "drive", { over: form?.over as string, away, hosts });
    }
    await settle();
    expect(await a.call("sends", { host: "new.example.com" }, bia)).toBeString();
    expect(await asked(bia)).toBeNull();
    expect(await notices()).toEqual([]);
  });

  test("a later Version asks for another account: whoever's work goes on without them is told, until they answer", async () => {
    await lend(ana, true);
    await lend(bia);
    await approveNext(`${DRIVE.replace("HOSTS", '["drive.example.com"]')}, ${DRIVE.replace("drive:", "mail:")}`);
    const told = await notices();
    expect(told).toMatchObject([{ userId: ana, waiting: true, latest: { title: "mail", reason: "new_account" } }]);
    // It opens the app, whose card asks for it: their settings hold nothing of it yet.
    expect(told[0]?.source).toMatchObject({ appHandle: "long-work" });
    expect(told[0]?.source.own).toBeUndefined();
    expect(await asked(ana)).toMatchObject({ shows: "card", account: "mail" });
    await answerLending({ ...a.deps, pubsub: a.f.pubsub }, as(ana), { accounts: ["mail"], view: false });
    expect(await notices()).toEqual([]);
    await settle();
    expect(await notices()).toEqual([]);
  });

  test("a later Version asks for their view of the workspace: the same, until they answer", async () => {
    await lend(ana, true);
    await lend(bia);
    await approveNext(DRIVE, ["drive.example.com"], 'lentView: { label: "What waits on you" },');
    expect(await notices()).toMatchObject([{ userId: ana, waiting: true, latest: { reason: "new_view" } }]);
    expect(await asked(ana)).toEqual({ shows: "card", why: "not_lent", account: null });
    await answerLending({ ...a.deps, pubsub: a.f.pubsub }, as(ana), { accounts: [], view: true });
    expect(await notices()).toEqual([]);
    await settle();
    expect(await notices()).toEqual([]);
  });
});

/** Another Version, with these accounts, and all it asks for approved. */
async function approveNext(accounts: string, hosts = ["drive.example.com"], more = "") {
  const [row] = await a.f.db.select({ last: sql<number>`max(number)::int` }).from(schema.workspaceAppVersions);
  const index = indexOf(hosts, accounts).replace("accounts: {", `${more} accounts: {`);
  const kept = await a.submit({ "index.ts": index }, row?.last as number);
  const { request } = await appAccess(a.f.db, a.asking);
  if (request) await approve(request);
  await settle();
  return { kept, request };
}
/** The one that is live gives way to another, as its owner clicks. Null: nothing was asked for it. */
async function goLive(version: number, live: number) {
  const asked = await makeVersionLive(a.deps, a.asking, { version, live });
  await settle();
  return asked;
}

describe("one the workspace shares that comes to be each person's own", () => {
  const SHARED = DRIVE.replace('"person"', '"app"');

  test("is another account: a person approves it, and may see so; going back asks for nothing", async () => {
    await lend(bia);
    const shared = await approveNext(SHARED);
    expect(shared.kept).toMatchObject({ ok: true, live: false });
    expect(shared.request?.pieces).toMatchObject([{ kind: "account", account: "drive", hosts: ["drive.example.com"] }]);
    expect(shared.request?.pieces[0]).not.toHaveProperty("own");
    // What of it was approved as each person's own is no part of what is new: all of it is.
    expect(shared.request?.pieces[0]).not.toHaveProperty("adds");
    const { changes } = await appVersionPage(a.deps, a.asking, 2, 1);
    expect(changes.filter(({ what }) => what === "account")).toEqual([
      { what: "account", change: "added", name: "drive", hosts: ["drive.example.com"] },
      { what: "account", change: "removed", name: "drive", hosts: ["drive.example.com"], own: true },
    ]);
    // Nobody's own is used in its place.
    expect(await code(a.call("names", {}, bia))).toMatchObject({ code: "not_bound", what: "drive" });
    expect(await goLive(1, 2)).toBeNull();
    expect(await a.call("names", {}, bia)).toBe(`name-of-${bia}`);
    expect((await appAccess(a.f.db, a.asking)).accounts).toMatchObject([{ account: "drive", used: true }]);
  });

  test("taken from the app, neither of the two is approved any more", async () => {
    await approveNext(SHARED);
    await changeAppAccess(a.deps, a.asking, { changes: [], accountsOut: ["drive"] });
    expect(await appAccess(a.f.db, a.asking)).toMatchObject({ accounts: [], accountsMissing: [{ account: "drive" }] });
    expect(await approveNext(DRIVE)).toMatchObject({ kept: { live: false }, request: { pieces: [{ own: true }] } });
  });
});
