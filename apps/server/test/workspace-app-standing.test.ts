/**
 * What of Workspace apps stays open while their workspace is on hold, suspended or being deleted (ADR 0414 §2 to §4), or
 * while the operator holds the app (§10), at every route there is of them. A new route fails here until it is on the table
 * with what a hold lets it do.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { singleStoreResolver, VISITS_PROTOCOL } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { eq, schema } from "@agenteschat/db";
import { type AppDatabases, setAppHold, setOrgStanding, submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { packed } from "../../../packages/engine/test/app-package";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

const SKILL = "---\nname: how-to\ndescription: When an order is asked about\n---\nLook at the orders first.\n";
const appOf = (more = "") => `
import { account, defineApp, durable, generated, held, hmac, listener, mutation, need, oauth2, query, schedule, secret, secrets, webhook, z } from "@agenteschat/app";
const none = z.object({});
export default defineApp({
  name: "Shop", description: "Keeps the orders", language: "en", ${more}
  accounts: {
    till: account({ scope: "app", hosts: ["api.example.com"], auth: secrets({ key: secret({ label: "Key" }) }) }),
    phones: account({ scope: "app", many: true, hosts: ["api.example.com"], auth: held(), reconnectAt: "/phones", onChange: async () => {} }),
    doors: account({ scope: "app", many: true, hosts: ["api.example.com"], auth: secrets({ key: secret({ label: "Key" }) }) }),
    mine: account({ scope: "person", hosts: ["api.example.com"], auth: secrets({ key: secret({ label: "Key" }) }) }),
    drive: account({ scope: "app", hosts: ["files.example.com"], auth: oauth2({
      authorizationUrl: "https://login.example.com/authorize", tokenUrl: "https://login.example.com/token", scopes: ["read"] }) }),
    box: account({ scope: "app", hosts: ["files.example.com"], auth: oauth2({
      authorizationUrl: "https://login.example.com/authorize", tokenUrl: "https://login.example.com/token", scopes: ["read"] }) }),
  },
  lentView: { label: "What waits on you" }, needs: { papers: need.folder({ label: "The papers" }), reader: need.agent({ label: "Reads them" }), bank: need.browser({ label: "Reads the bank", sites: ["bank.example.com"] }), helper: need.person({ label: "Helps" }) },
  tools: {
    list: query({ description: "Lists the orders", input: none }, async () => []),
    add: mutation({ description: "Adds an order", input: none }, async () => null),
    pack: mutation({ description: "Packs one", input: none }, (ctx) => ctx.durable.pack.start({})),
    keep: mutation({ description: "Keeps a file", input: none }, (ctx) => ctx.files.write("in/a.txt", "a")),
    lose: mutation({ description: "Deletes files", input: none }, async (ctx) => {
      for (const name of ["1", "2"]) await ctx.files.write("lost/" + name, "a");
      await ctx.files.deletePrefix("lost/");
    }),
    show: query({ description: "Shows a file", input: none }, (ctx) => ctx.files.show("in/a.txt")),
    to: query({ description: "Where to", input: none }, (ctx) => ctx.files.folder("in/")),
  },
  durable: { pack: durable({ input: none }, async (step) => { await step.waitFor("packed", { timeout: "3 days" }); }) },
  listeners: { line: listener({}, async () => {}) },
  schedules: { closing: schedule({ cron: "0 18 * * *", timezone: "UTC" }, async () => {}) },
  webhooks: { orders: webhook({ methods: ["POST"], signature: hmac({ header: "x-signature", secret: generated() }), handle: async () => {} }) },
});
`;

/** What a body is sent as, and to whose path, where not the ones of `at`. */
interface Try {
  json?: object;
  at?: Record<string, string>;
  /** Sent as a form, with an App package as its file. */
  packaged?: true;
}
interface Row {
  /** What goes on under a hold. */
  opens?: Try[];
  /** What waits until it lifts: it would add to what an app is, has or may do. */
  waits?: Try[];
  /** Also taken while the workspace is being deleted, where every other change is refused. */
  deleting?: true;
  /** While the operator holds the app. `shut`: this read shows something of it. `not_its`: what waits isn't the app's. */
  held?: "shut" | "not_its";
}
const READ: Row = { opens: [{}] };

/** Ids that only the seeded workspace knows. */
const at: Record<string, string> = {};
const uploaded = new Uint8Array([97]);
const ORG = "/organizations/{orgId}";
const APP = `${ORG}/workspace-apps/{app}`;

const TABLE: Record<string, Row> = {
  // What people read, and what is their own.
  [`GET ${ORG}/workspace-apps`]: READ,
  [`GET ${ORG}/workspace-app-offers`]: READ,
  [`GET ${ORG}/workspace-app-connectors`]: READ,
  [`GET ${ORG}/workspace-app-computers`]: READ,
  [`GET ${ORG}/machines/{machineId}/workspace-apps`]: READ,
  [`GET ${ORG}/machines/{machineId}/workspace-app-profiles`]: READ,
  // A page that waits for a person, and one they have control of.
  [`GET ${ORG}/workspace-app-hand-offs/{handOff}`]: READ,
  [`POST ${ORG}/workspace-app-hand-offs/{handOff}/take`]: { waits: [{}] },
  [`GET ${ORG}/workspace-app-hand-offs/{handOff}/look`]: { waits: [{ at: { handOff: "leaves" } }] },
  [`POST ${ORG}/workspace-app-hand-offs/{handOff}/use`]: {
    waits: [{ json: { events: [] }, at: { handOff: "leaves" } }],
  },
  [`POST ${ORG}/workspace-app-hand-offs/{handOff}/leave`]: { opens: [{ at: { handOff: "leaves" } }] },
  [`POST ${ORG}/workspace-app-hand-offs/{handOff}/end`]: {
    opens: [{ json: { how: "done" }, at: { handOff: "ends" } }],
  },
  [`GET ${APP}/visits/{visit}/look`]: { waits: [{}] },
  [`GET ${ORG}/workspace-app-data`]: READ,
  [`GET ${ORG}/workspace-app-usage`]: READ,
  [`GET ${ORG}/workspace-app-executions`]: READ,
  [`GET ${ORG}/workspace-app-account-items`]: READ,
  [`GET ${ORG}/workspace-app-sign-in-clients`]: READ,
  [`GET ${ORG}/workspace-app-sign-ins/{id}`]: { opens: [{ at: { id: "signIn" } }] },
  [`GET ${ORG}/managed-workspace-apps`]: READ,
  [`GET ${ORG}/building-guide`]: READ,
  [`GET ${ORG}/channels/{channelId}/workspace-apps`]: READ,
  [`GET ${ORG}/artifacts/{artifactId}/workspace-apps`]: READ,
  [`GET ${ORG}/me/workspace-apps`]: READ,
  [`GET ${APP}/page`]: READ,
  [`GET ${APP}/page/now`]: READ,
  [`GET ${APP}/page/files/{ref}`]: { ...READ, held: "shut" },
  [`GET ${APP}/page/files/{ref}/about`]: { ...READ, held: "shut" },
  [`GET ${APP}/page/files/{ref}/picture`]: { ...READ, held: "shut" },
  [`GET ${APP}/page/files/{ref}/length`]: { ...READ, held: "shut" },
  [`GET ${APP}/page/people`]: { ...READ, held: "shut" },
  [`GET ${APP}/accounts`]: READ,
  [`GET ${APP}/accounts/{account}/keys`]: { opens: [{ at: { account: "phones" } }] },
  [`GET ${APP}/accounts/{account}/key`]: { opens: [{ at: { account: "doors" } }] },
  [`GET ${ORG}/agents/{agentId}/workspace-apps`]: READ,
  [`PUT ${ORG}/agents/{agentId}/workspace-apps/{appId}`]: {
    waits: [{ json: { share: 100 } }, { json: { isOn: true } }],
    opens: [{ json: { share: 5, isOn: false } }],
  },
  [`GET ${APP}/view`]: READ,
  [`GET ${APP}/view/reads`]: READ,
  [`GET ${APP}/access`]: READ,
  [`GET ${APP}/conversation`]: { ...READ, held: "shut" },
  // What is said there is a message as any other: it adds nothing to the app, and agents answer once a hold lifts.
  [`POST ${APP}/conversation`]: { opens: [{}], held: "shut" },
  [`POST ${APP}/conversation/fix`]: { opens: [{ json: { page: { version: 1 } } }], held: "shut" },
  [`GET ${APP}/activity`]: READ,
  [`GET ${APP}/audit`]: READ,
  [`GET ${APP}/executions/{execution}`]: READ,
  [`GET ${APP}/executions/{execution}/steps`]: READ,
  [`GET ${APP}/executions/{execution}/steps/{step}`]: READ,
  [`GET ${APP}/schedules/{schedule}`]: READ,
  [`GET ${APP}/schedules/{schedule}/firings`]: READ,
  [`GET ${APP}/listeners/{listener}`]: READ,
  [`GET ${APP}/listeners/{listener}/endings`]: READ,
  [`GET ${APP}/listeners/{listener}/log`]: READ,
  [`GET ${APP}/sockets`]: READ,
  [`GET ${APP}/tables`]: READ,
  [`GET ${APP}/test-runs`]: READ,
  [`GET ${APP}/test-runs/{run}`]: { opens: [{ at: { run: "run" } }] },
  [`GET ${APP}/tools`]: READ,
  [`GET ${APP}/usage`]: READ,
  [`GET ${APP}/versions`]: READ,
  [`GET ${APP}/versions/{version}`]: READ,
  [`GET ${APP}/versions/{version}/file`]: READ,
  [`GET ${APP}/versions/{version}/package`]: READ,
  [`GET ${APP}/webhooks/{webhook}`]: READ,
  [`GET ${APP}/webhooks/{webhook}/calls`]: READ,
  [`GET ${APP}/webhooks/{webhook}/address`]: READ,
  [`GET ${ORG}/workspace-app-requests/{request}`]: READ,
  [`GET ${ORG}/workspace-app-requests/{request}/skills/{name}`]: READ,
  [`PUT ${ORG}/me/sidebar/workspace-apps`]: { opens: [{ json: { apps: [] } }], deleting: true },
  [`PUT ${APP}/mute`]: { opens: [{ json: { muted: true } }] },
  [`POST ${APP}/page/opened`]: { opens: [{ json: { route: "/" } }], deleting: true },
  [`POST ${APP}/page/errors`]: {
    opens: [{ json: { version: 1, kind: "draw", message: "No", route: "/" } }],
  },
  [`POST ${APP}/page/lookup`]: {
    ...{ opens: [{ json: { things: [{ kind: "person", id: "someone" }] } }], deleting: true, held: "shut" },
  },
  // A page's call answers what it is refused, which `packages/engine/test/workspace-app-standing.test.ts` holds.
  [`POST ${APP}/page/call`]: { opens: [{ json: { tool: "list", input: {}, watch: false } }], deleting: true },
  // Taken out.
  [`POST ${ORG}/workspace-apps/{appId}/download`]: { opens: [{}], deleting: true },
  [`GET ${ORG}/workspace-apps/{appId}/download`]: READ,
  [`POST ${ORG}/workspace-apps/{appId}/files/download`]: { opens: [{}, { json: { folder: "in/" } }], deleting: true },
  [`GET ${ORG}/workspace-apps/{appId}/files/download`]: READ,
  [`GET ${APP}/folders`]: READ,
  // What was deleted: its days go on under a hold, and nothing of the app is there to restore it to once the workspace goes.
  [`GET ${APP}/deleted-files`]: READ,
  [`POST ${APP}/deleted-files/restore`]: {
    opens: [{ json: { id: "$deletedFile" } }, { json: { find: "", before: "$asOf" } }],
  },
  // A file a person adds.
  [`POST ${APP}/page/uploads`]: { waits: [{ json: { to: "$folder", name: "a.txt", size: 1 } }] },
  [`GET ${APP}/page/uploads/{uploadId}`]: { waits: [{}] },
  [`POST ${APP}/page/uploads/{uploadId}/links`]: { waits: [{ json: { parts: [1] } }] },
  [`PUT ${APP}/page/uploads/{uploadId}/parts/{number}`]: { waits: [{}] },
  [`POST ${APP}/page/uploads/{uploadId}/finish`]: { waits: [{ json: {} }] },
  [`DELETE ${APP}/page/uploads/{uploadId}`]: { opens: [{}] },
  // Its accounts.
  [`PUT ${APP}/accounts/{account}`]: {
    waits: [
      { json: { over: "$over", fields: { key: { value: "another" } }, unchecked: true } },
      {
        json: { key: "back", over: null, fields: { key: { value: "a key" } }, unchecked: true },
        at: { account: "doors" },
      },
    ],
  },
  [`POST ${APP}/accounts/{account}/several`]: { waits: [{ at: { account: "doors" } }] },
  [`POST ${APP}/accounts/{account}/sign-in`]: { waits: [{ json: { over: null }, at: { account: "drive" } }] },
  [`POST ${ORG}/workspace-app-sign-ins/complete`]: { waits: [{ json: { state: "$state", code: "code" } }] },
  [`PUT ${ORG}/workspace-app-sign-in-clients/{id}`]: {
    held: "not_its",
    waits: [
      { json: { clientId: "another", secret: "s", of: { app: "shop", account: "drive" } }, at: { id: "client" } },
    ],
  },
  [`PUT ${APP}/accounts/{account}/own`]: {
    waits: [{ json: { over: "$own", away: true, hosts: ["api.example.com"] }, at: { account: "mine" } }],
  },
  [`PUT ${APP}/view`]: {
    waits: [{ json: { away: true, history: true } }],
    opens: [{ json: { away: false, history: false } }],
  },
  [`DELETE ${APP}/view`]: { opens: [{}] },
  [`POST ${APP}/lending/answered`]: { opens: [{ json: { accounts: ["mine"], view: true } }] },
  [`DELETE ${APP}/accounts/{account}/own`]: { opens: [{ at: { account: "mine" } }] },
  [`DELETE ${APP}/accounts/{account}`]: { opens: [{}] },
  [`POST ${APP}/accounts/{account}/changes`]: {
    waits: [{ json: { act: "retry" }, at: { account: "phones" } }],
    opens: [{ json: { act: "discard" }, at: { account: "phones" } }],
  },
  [`DELETE ${ORG}/workspace-app-sign-in-clients/{id}`]: { opens: [{ at: { id: "client" } }] },
  // The browser profiles it keeps on a computer.
  [`DELETE ${ORG}/machines/{machineId}/workspace-app-profiles/{appId}`]: { opens: [{}] },
  // What it may reach, and who may use it.
  [`PUT ${ORG}/artifacts/{artifactId}/workspace-apps`]: {
    waits: [{ json: { apps: ["$appId"] }, at: { artifactId: "other" } }],
    opens: [{ json: { apps: [] } }],
  },
  [`POST ${ORG}/workspace-app-requests/{request}/decide`]: {
    waits: [{ json: { approve: [{ id: "$piece" }] } }],
    opens: [{ json: { approve: [] }, at: { request: "declined" } }],
  },
  [`POST ${ORG}/workspace-app-requests/{request}/send`]: { opens: [{}] },
  [`POST ${ORG}/workspace-app-requests/{request}/withdraw`]: { opens: [{}] },
  [`POST ${APP}/access`]: {
    opens: [
      // Asked, and not theirs until somebody approves it.
      { json: { changes: [{ who: { type: "everyone" }, level: "edit" }], tools: true } },
      { json: { webhooksOut: ["orders"] } },
      { json: { hostsOut: ["elsewhere.example.com"] } },
      { json: { placesOut: ["papers"] } },
      { json: { browsersOut: ["bank"] } },
      { json: { peopleOut: ["helper"] } },
      { json: { accountsOut: ["drive"] } },
      { json: { changes: [{ who: { type: "everyone" }, level: null }] } },
    ],
  },
  [`POST ${APP}/audience/me`]: { waits: [{}] },
  [`PUT ${APP}/tools/{tool}`]: {
    waits: [
      { json: { kind: "internal", offered: true }, at: { tool: "adds" } },
      { json: { kind: "read", offered: true, approval: "never" } },
    ],
    opens: [{ json: { kind: "read", offered: true, approval: "ask" } }, { json: { kind: "read", offered: false } }],
  },
  // One brought in from a file.
  [`POST ${ORG}/workspace-app-packages/look`]: { waits: [{ packaged: true }], held: "not_its" },
  [`POST ${ORG}/workspace-app-packages`]: { waits: [{ packaged: true }], held: "not_its" },
  // Its Versions, and what it does by itself.
  [`POST ${APP}/versions/{version}/live`]: { waits: [{ json: { live: 1 }, at: { version: "two" } }] },
  [`POST ${APP}/versions/{version}/test`]: { waits: [{ json: {}, at: { version: "two" } }] },
  // Of a test, by its own id.
  [`POST ${APP}/page/pairing`]: { opens: [{ json: { act: "stop" }, at: { app: "test" } }] },
  [`PUT ${APP}/versions/alone`]: { waits: [{ json: { alone: true } }], opens: [{ json: { alone: false } }] },
  [`POST ${APP}/executions/decide`]: {
    waits: [{ json: { act: "retry", which: { id: "$execution" } } }],
    opens: [{ json: { act: "cancel", which: { id: "$execution" } } }],
  },
  [`POST ${APP}/schedules/{schedule}/change`]: {
    waits: [{ json: { act: "switch_on" } }, { json: { act: "resume" } }],
    opens: [{ json: { act: "switch_off" } }],
  },
  [`POST ${APP}/messages/resume`]: { waits: [{}] },
  [`POST ${APP}/listeners/{listener}/change`]: {
    waits: [{ json: { act: "restart" } }, { json: { act: "start" } }],
    opens: [{ json: { act: "stop" } }],
  },
  [`POST ${APP}/webhooks/{webhook}/address`]: { waits: [{}] },
  [`POST ${APP}/webhooks/{webhook}/secret`]: { waits: [{}] },
  [`POST ${APP}/webhooks/{webhook}/resume`]: { waits: [{}] },
  [`POST ${APP}/webhooks/{webhook}/decide`]: {
    waits: [{ json: { act: "retry" } }],
    opens: [{ json: { act: "discard" } }],
  },
  [`DELETE ${APP}`]: { opens: [{ at: { app: "goes" } }] },
  // The last: an Archived app takes nothing more.
  [`POST ${APP}/state`]: {
    waits: [{ json: { act: "resume" } }, { json: { act: "restore" } }],
    opens: [{ json: { act: "pause" } }, { json: { act: "archive" } }],
  },
};

let t: TestServer;
let owner: Browser;
let orgId: string;
const sandbox = createFakeAppSandbox();
beforeAll(async () => {
  const { appDatabases, start } = fakeAppDatabases();
  t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  const databases = await start(t);
  owner = browser(t);
  await signUp(owner, "owner@example.com");
  const seeded = await seedOrg(owner);
  ({ orgId } = seeded);
  at.agentId = seeded.agentId;
  await seed(databases);
}, 60_000);
afterAll(async () => {
  await t.close();
  await sandbox.close();
});
beforeEach(() => stand("active"));

async function seed(databases: AppDatabases) {
  const { db } = t;
  const [user] = await db.select().from(schema.users);
  const ownerUserId = user?.id as string;
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "shop", name: "Shop", ownerUserId, builderAgentId: at.agentId })
    .returning();
  const appId = app?.id as string;
  await db.insert(schema.agentScopes).values({ orgId, agentId: at.agentId as string, scope: "apps:build" });
  Object.assign(at, { orgId, app: "shop", appId, account: "till", webhook: "orders", schedule: "closing" });
  Object.assign(at, {
    version: "1",
    number: "1",
    tool: "list",
    name: "how-to",
    two: "2",
    doors: "doors",
    drive: "drive",
    mine: "mine",
    phones: "phones",
    adds: "add",
  });
  const deps = {
    ...{ db, blobs: singleStoreResolver(t.adapters.platformBlobs), appSandbox: sandbox },
    rateLimiter: t.adapters.rateLimiter,
  };
  const submit = async (index: string, base: number | null, appId = at.appId as string) => {
    const page = "export default function Page() { return <p>Shop</p>; }";
    const files = source({ "index.ts": index, "page.tsx": page, "skills/how-to/SKILL.md": SKILL });
    const kept = await submitAppVersion(deps, {
      ...{ orgId, appId, base, files, message: "A change", by: { userId: ownerUserId } },
    });
    if (!kept.ok) throw new Error(JSON.stringify(kept));
  };
  await databases.changeTables({ id: appId, orgId }, ["create table orders (id int)"]);
  await submit(appOf(), null);
  const [machine] = await db
    .insert(schema.machines)
    .values({
      ...{ orgId, name: "Studio", pairedByUserId: ownerUserId, protocol: VISITS_PROTOCOL, online: true },
      access: { folders: [], tools: { claude: false, codex: false, commands: false, apps: true } },
    })
    .returning();
  at.machineId = machine?.id as string;
  // What it asks is approved, and its first Version goes live with it.
  const first = await ask<{ request: { id: string; pieces: { id: string; kind: string }[] } }>("/access");
  await did(`/workspace-app-requests/${first.request.id}/decide`, {
    approve: first.request.pieces.map(({ id, kind }) =>
      kind === "place"
        ? { id, place: { folder: "everyone" } }
        : kind === "agent"
          ? { id, agent: { id: at.agentId } }
          : kind === "browser"
            ? { id, computer: at.machineId }
            : kind === "person"
              ? { id, person: ownerUserId }
              : { id },
    ),
  });
  await db.insert(schema.workspaceAppAudience).values({ orgId, appId, level: "use" }).onConflictDoNothing();
  // Its accounts, a person's own among them, a Sign-in client and somebody on their way back from the service.
  const accounts = async () =>
    Object.fromEntries((await ask<{ accounts: Account[] }>("/accounts")).accounts.map((one) => [one.account, one]));
  const fields = { key: { value: "a key" } };
  const lends = { away: false, hosts: ["api.example.com"] };
  await did("/workspace-apps/shop/accounts/till", { over: null, fields, unchecked: true }, "PUT");
  await did("/workspace-apps/shop/accounts/doors", { key: "front", over: null, fields, unchecked: true }, "PUT");
  await did("/workspace-apps/shop/accounts/mine", { over: null, fields, unchecked: true, lends }, "PUT");
  await did("/workspace-apps/shop/view", { away: false, history: true }, "PUT");
  at.client = (await accounts()).drive?.signIn?.paste?.workspace.id as string;
  const of = { app: "shop", account: "drive" };
  await did(`/workspace-app-sign-in-clients/${at.client}`, { clientId: "client", secret: "a secret", of }, "PUT");
  await goSignIn();
  const connected = await accounts();
  Object.assign(at, { over: connected.till?.form?.over, own: connected.mine?.form?.over });
  // What its page shows and takes, and one it works on.
  const call = async <T>(tool: string) =>
    (await did<{ value: T }>("/workspace-apps/shop/page/call", { tool, input: {}, watch: false })).value;
  await call("keep");
  at.ref = (await call<{ ref: string }>("show")).ref;
  at.folder = await call<string>("to");
  const file = { to: at.folder, name: "a.txt", size: 1 };
  at.uploadId = (await did<{ id: string }>("/workspace-apps/shop/page/uploads", file)).id;
  await call("pack");
  await did(`/workspace-apps/${appId}/download`, {});
  await did(`/workspace-apps/${appId}/files/download`, {});
  await call("lose");
  const lost = await ask<{ asOf: string; files: { id: string }[] }>("/deleted-files");
  Object.assign(at, { deletedFile: lost.files[0]?.id, asOf: lost.asOf });
  await t.drain();
  // A file it reads and one it doesn't, and another app whose request nobody has decided.
  const by = { createdByType: "person", createdById: ownerUserId, updatedByType: "person", updatedById: ownerUserId };
  const [shared, other] = await db
    .insert(schema.artifacts)
    .values(
      ["shared.txt", "other.txt"].map((title) => ({ orgId, kind: "file", title, share: "everyone", ...by }) as never),
    )
    .returning();
  Object.assign(at, { artifactId: shared?.id, other: other?.id });
  await did(`/artifacts/${shared?.id}/workspace-apps`, { apps: [appId] }, "PUT");
  await did("/workspace-apps/shop/tools/list", { kind: "read", offered: true }, "PUT");
  const [another] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "desk", name: "Desk", ownerUserId })
    .returning();
  await submit(appOf(), null, another?.id);
  const [undecided] = await db
    .select()
    .from(schema.workspaceAppRequests)
    .where(eq(schema.workspaceAppRequests.appId, another?.id as string));
  at.declined = undecided?.id as string;
  await db.insert(schema.workspaceApps).values({ orgId, handle: "goes", name: "Goes", ownerUserId });
  at.goes = "goes";
  const asksMore = appOf('hosts: ["later.example.com"],');
  await submit(asksMore, 1);
  const next = await ask<{ request: { id: string; pieces: { id: string }[] } }>("/access");
  Object.assign(at, { request: next.request.id, piece: next.request.pieces[0]?.id });
  const tried = await did<{ app: { id: string }; test: { run: string } }>("/workspace-apps/shop/versions/2/test", {});
  Object.assign(at, { test: tried.app.id, run: tried.test.run });
  const [channel] = await db.select().from(schema.channels).where(eq(schema.channels.orgId, orgId));
  const [execution] = await db.select().from(schema.workspaceAppExecutions);
  const [step] = await db.select().from(schema.workspaceAppExecutionSteps);
  const [listener] = await db.select().from(schema.workspaceAppListeners);
  Object.assign(at, {
    listener: listener?.id,
    channelId: channel?.id,
    execution: execution?.id,
    step: step?.id,
  });
  await handOver(ownerUserId);
}

/** Pages of its browser that wait for the owner: one nobody has yet, and two they have. */
async function handOver(ownerUserId: string) {
  const { db } = t;
  const [appId, executionId] = [at.appId as string, at.execution as string];
  for (const [name, state] of [
    ["handOff", "waiting"],
    ["leaves", "held"],
    ["ends", "held"],
  ] as const) {
    const [now, held] = [new Date(), state === "held"];
    const [visit] = await db
      .insert(schema.workspaceAppVisits)
      .values({
        ...{
          orgId,
          appId,
          executionId,
          stepId: at.step as string,
          claim: crypto.randomUUID(),
          need: "bank",
          machineId: at.machineId as string,
          sites: ["bank.example.com"],
        },
        ...{ openedAt: now, usedAt: now, held: held ? "person" : "waiting", heldAt: now, isThere: true },
      })
      .returning();
    const [row] = await db
      .insert(schema.workspaceAppHandOffs)
      .values({
        ...{
          orgId,
          appId,
          executionId,
          visitId: visit?.id as string,
          need: "helper",
          personUserId: ownerUserId,
          state,
        },
        ...{ doing: "Solve it", dueAt: new Date(now.getTime() + 86_400_000) },
        ...(held ? { controllerUserId: ownerUserId, takenAt: now, seenAt: now } : {}),
      })
      .returning();
    Object.assign(at, { visit: visit?.id, [name]: row?.id });
  }
}

/** Two go and sign in at a service: one comes back with a no, and one waits for the app it was started in. */
async function goSignIn() {
  for (const [account, brings] of [
    ["box", "error=access_denied"],
    ["drive", "code=code"],
  ]) {
    const start = { over: null, returnTo: "app:connectors" };
    const { url } = await did<{ url: string }>(`/workspace-apps/shop/accounts/${account}/sign-in`, start);
    at.state = new URL(url).searchParams.get("state") as string;
    await owner(`${base}/workspace-app-sign-in/${at.client}?state=${at.state}&${brings}`);
  }
  const { workspaceAppSignInStates: states } = schema;
  const [signIn] = await t.db.select().from(states).where(eq(states.ended, "denied"));
  at.signIn = signIn?.id as string;
}

interface Account {
  account: string;
  form: { over: string | null } | null;
  signIn: { paste: { workspace: { id: string } } | null } | null;
}
const answered = async <T>(answer: Response) => {
  if (!answer.ok) throw new Error(`${answer.url} ${answer.status} ${await answer.text()}`);
  return (await answer.json()) as T;
};
const ask = async <T>(path: string) =>
  answered<T>(await owner(`${base}/organizations/${orgId}/workspace-apps/shop${path}`));
const did = async <T>(path: string, json: object, method = "POST") =>
  answered<T>(await owner(`${base}/organizations/${orgId}${path}`, { method, json }));

const base = "/api/app";
const fill = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_, one) => (typeof one === "string" && one[0] === "$" ? at[one.slice(1)] : one));
/** Tries one: its status and what it was refused with. */
async function attempt(route: string, { json, at: own = {}, packaged }: Try) {
  const [method, path] = route.split(" ") as [string, string];
  const url = path.replace(/\{(\w+)\}/g, (_, name) => at[own[name] ?? name] ?? `no-${name}`);
  const query = path.endsWith("/file")
    ? "?path=index.ts"
    : path.endsWith("/key")
      ? "?key=front"
      : path.endsWith("/picture")
        ? "?width=960"
        : "";
  const sent = new FormData();
  if (packaged) sent.set("file", new File([packed()], "shop.zip"));
  if (path.endsWith("/several")) sent.set("csv", new File(["key,Key\nback,a key"], "doors.csv"));
  const answer =
    [...sent.keys()].length > 0
      ? await owner(`${base}${url}`, { method, body: sent })
      : path.includes("/parts/")
        ? await owner(`${base}${url}`, {
            method,
            body: uploaded,
            headers: { "content-type": "application/octet-stream" },
          })
        : await owner(`${base}${url}${query}`, {
            method,
            ...(method === "GET" || method === "DELETE" ? {} : { json: fill(json ?? {}) as object }),
          });
  const text = await answer.text();
  // The zip is put together after it: also in a workspace that is held or goes.
  if (method === "POST" && path.endsWith("/download")) await t.drain();
  if (answer.status >= 400) return ((JSON.parse(text) as { error: { code?: string } }).error.code ?? text) as string;
  // A sign-in that comes back is answered how it ended, and is no error.
  return route.endsWith("/complete") ? (JSON.parse(text) as { ended: string }).ended : null;
}

async function stand(state: "active" | "hold" | "suspended") {
  await setOrgStanding({ db: t.db, pubsub: t.adapters.pubsub }, orgId, { state, reason: null, notice: "silent" });
}
/** As a server that hears of it does, with nothing remembered of before. */
async function deleting(deletionDueAt: Date | null) {
  await t.db.update(schema.organizations).set({ deletionDueAt }).where(eq(schema.organizations.id, orgId));
  await stand("active");
}
/** What a page is told of a Paused app. */
const PAUSED = "workspace_app.paused";
const tries = (which: "opens" | "waits") =>
  Object.entries(TABLE).flatMap(([route, row]) => (row[which] ?? []).map((one) => [route, one] as const));

test("every route of Workspace apps in a workspace is on the table", async () => {
  const { paths } = (await (await t.app.request("/api/openapi.json")).json()) as { paths: Record<string, object> };
  const routes = Object.entries(paths).flatMap(([path, methods]) =>
    /workspace-app|building-guide/.test(path) && path.includes("{orgId}")
      ? Object.keys(methods).map((method) => `${method.toUpperCase()} ${path.replace("/app/", "/")}`)
      : [],
  );
  expect(routes.sort()).toEqual(Object.keys(TABLE).sort());
});

/** What the ones that `are` not as they should be were answered. */
async function unlike(asked: (readonly [string, Try])[], should: (route: string, code: string | null) => boolean) {
  const bad: string[] = [];
  for (const [route, one] of asked) {
    const code = await attempt(route, one);
    if (!should(route, code)) bad.push(`${route} ${JSON.stringify(one.json ?? {})}: ${code}`);
  }
  return bad;
}
const isRead = (route: string) => route.startsWith("GET ");

test("suspended, nothing of an app is read or managed", async () => {
  await stand("suspended");
  expect(await unlike([...tries("opens"), ...tries("waits")], (_, code) => code === "org.suspended")).toEqual([]);
}, 60_000);

test("while it is being deleted people read on and take an app's data out, and change nothing", async () => {
  await deleting(new Date(Date.now() + 86_400_000));
  const opens = await unlike(
    tries("opens"),
    (route, code) => code === (isRead(route) || TABLE[route]?.deleting ? null : "org.deleting"),
  );
  const waits = await unlike(tries("waits"), (route, code) => code === (isRead(route) ? PAUSED : "org.deleting"));
  await deleting(null);
  expect([...opens, ...waits]).toEqual([]);
}, 60_000);

test("held by the operator, nothing adds to an app or shows it, and whoever looks after it reads on and takes its data out", async () => {
  const hold = (held: boolean) => {
    const deps = { db: t.db, pubsub: t.adapters.pubsub };
    return setAppHold(deps, orgId, at.appId as string, { held, reason: "a report", notice: "silent" });
  };
  await hold(true);
  const HELD = "workspace_app.held";
  const opens = await unlike(
    tries("opens").filter(([route]) => isRead(route) || route.endsWith("/download")),
    (route, code) => code === (TABLE[route]?.held ? HELD : null),
  );
  // After the reads: another client at a service ends the sign-ins under way there.
  const waits = await unlike(tries("waits"), (route, code) =>
    // A sign-in on its way back is taken once, and brings nothing.
    route.endsWith("/complete") ? code === "not_allowed" : code === (TABLE[route]?.held ? null : HELD),
  );
  const page = await ask("/page");
  await hold(false);
  await goSignIn();
  expect([...waits, ...opens]).toEqual([]);
  // Of its page, what its place in people's lists says of it and nothing that its people wrote or it runs on.
  expect(page).toMatchObject({
    ...{ without: "held", page: null, ready: null, lending: null },
    standing: { state: "paused", reason: "app_hold", ownerTold: false },
  });
  expect(JSON.stringify(page)).not.toMatch(/Keeps the orders|sha256|script/);
  expect(await ask("/page")).not.toMatchObject({ without: "held" });
}, 60_000);

test("on hold, whatever adds to an app waits, and people read on, take away and take its data out", async () => {
  // A browser closes with whatever stops its app.
  await handOver((await t.db.select().from(schema.users))[0]?.id as string);
  await stand("hold");
  const refused = new Set(["org.paused", PAUSED, "not_allowed"]);
  expect(await unlike(tries("waits"), (_, code) => refused.has(code ?? ""))).toEqual([]);
  expect(await unlike(tries("opens"), (_, code) => code === null)).toEqual([]);
}, 60_000);
