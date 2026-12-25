/**
 * What an app's code hears of its accounts (ADR 0408 §7), whatever their kind, and a sign-in of a person's own that the app
 * holds itself (ADR 0408 §8, ADR 0409 §8): lent, used, and taken back.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import {
  changeAppAccess,
  changeAppState,
  connectAppAccount,
  decideReachRequest,
  disconnectAppAccount,
  lendOwnAccount,
  listAppAccounts,
  openAppPage,
  removeMember,
  takeBackOwnAccount,
} from "../src/index";
import { callAppTool } from "../src/workspace-apps/call";
import { versionOf } from "../src/workspace-apps/versions";
import { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { type HeldApp, heldApp, type PhoneService, phoneService } from "./held-app";

const INDEX = `import { account, defineApp, held, mutation, query, secret, secrets, z } from "@agenteschat/app";
type Any = any;
const hears = (name: string) => async (ctx: Any, { key, state }: Any) => {
  await ctx.sql.exec("insert into heard (what) values ($1)", [name, key, state].join(" "));
};
export default defineApp({ name: "Hears", description: "Hears of its accounts", language: "en",
  accounts: {
    mail: account({ scope: "app", hosts: ["mail.example.com"], auth: secrets({ key: secret({ label: "Key" }) }), onChange: hears("mail") }),
    mine: account({ scope: "person", hosts: ["phones.example.com"], auth: held(), reconnectAt: "/me", onChange: hears("mine") }),
  },
  tools: {
    heard: query({ description: "What it heard", input: z.object({}) }, async (ctx: Any) =>
      (await ctx.sql.exec("select what from heard order by id")).rows.map(({ what }: Any) => what)),
    dead: mutation({ description: "Calls one dead", input: z.object({ which: z.string() }) }, (ctx: Any, { which }) => ctx.accounts[which].needsReconnect("It is over")),
    signIn: mutation({ description: "Signs in as whoever asks", input: z.object({ as: z.string(), person: z.string().optional() }) },
      (ctx: Any, { as, person }) => ctx.accounts.mine.connected({ as }, person && { person })),
    reads: query({ description: "Signs in as it reads", input: z.object({}) }, (ctx: Any) => ctx.accounts.mine.connected({ as: "Nobody" })),
    uses: query({ description: "Uses it", input: z.object({ person: z.string().optional() }) }, async (ctx: Any, { person }) => {
      await ctx.accounts.mine.get(person && { person });
      return true;
    }),
    claims: mutation({ description: "Says it holds one it doesn't", input: z.object({}) }, (ctx: Any) => ctx.accounts.mail.connected({ as: "Me" })),
  },
});
`;
const TABLE = {
  "migrations/0001_heard.sql":
    "create table heard (id bigint generated always as identity primary key, what text not null);",
};

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let service: PhoneService;
let h: HeldApp;
let bia = "";
beforeEach(async () => {
  service = phoneService();
  h = await heldApp(sandbox, { index: INDEX, ...TABLE }, service);
  bia = (await addMember(h.f.db, h.f.org.id, "member", "Bia")).id;
  await openTo(bia, "use");
});
afterEach(async () => {
  await h.close();
  service.stop();
});

async function openTo(id: string, level: "use" | null) {
  const { request } = await changeAppAccess(h.deps, h.asking, { changes: [{ who: { type: "person", id }, level }] });
  if (request) {
    const pieces = request.pieces.map(({ id }) => ({ id }));
    await decideReachRequest(h.deps, { ...h.asking, request: request.id }, pieces);
  }
}
/** What the app heard, once it was told of all there is. */
async function heard(): Promise<string[]> {
  await h.settle();
  return h.call("heard");
}
const code = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (error) => error.failure?.appCode ?? error.failure?.code ?? error.code,
  );

describe("an account that people fill in", () => {
  const connect = async (value: string) => {
    const over = (await h.view(h.f.owner.id, "mail")).form?.over ?? null;
    const failed = await connectAppAccount(h.deps, h.asking, "mail", { over, fields: { key: { value } } });
    expect(failed).toBeNull();
  };
  test("is heard of as it is connected, replaced, called dead and disconnected, once each and in order", async () => {
    await connect("the-first-key-of-all");
    await connect("the-second-key-of-all");
    await h.call("dead", { which: "mail" });
    await h.call("dead", { which: "mail" });
    await connect("the-third-key-of-all");
    await disconnectAppAccount(h.deps, h.asking, "mail");
    expect(await heard()).toEqual([
      "mail  connected",
      "mail  replaced",
      "mail  needs_reconnect",
      "mail  replaced",
      "mail  disconnected",
    ]);
  });

  test("is heard of once the app acts again, where it was paused as that changed", async () => {
    await changeAppState(h.deps, h.asking, "pause");
    await connect("the-first-key-of-all");
    await h.settle();
    expect(await h.changesLeft()).toHaveLength(1);
    await changeAppState(h.deps, h.asking, "resume");
    expect(await heard()).toEqual(["mail  connected"]);
  });

  test("isn't the app's to call connected", async () => {
    expect(await code(h.call("claims"))).toBe("failed");
    expect(await h.view(h.f.owner.id, "mail")).toMatchObject({ state: "not_connected" });
  });
});

describe("a person's own sign-in that the app holds", () => {
  const hosts = ["phones.example.com"];
  const lend = (away = false) => {
    const lends = { away, hosts };
    return connectAppAccount(h.deps, { ...h.asking, userId: bia }, "mine", { over: null, lends });
  };
  const asks = async () => (await openAppPage(h.deps, { ...h.asking, userId: bia })).lending;

  test("is asked for before the app may hold it, and then made on the app's page", async () => {
    // Without her word its code can't say that it holds one of hers.
    expect(await code(h.call("signIn", { as: "Bia" }, bia))).toBe("not_lent");
    expect(await asks()).toMatchObject({ shows: "card", account: "mine" });

    await lend();
    expect(await h.view(bia, "mine")).toMatchObject({ why: "unpaired", held: { at: "/me" }, mayConnect: true });
    // The page itself asks for the sign-in now, and so nothing else does.
    expect(await asks()).toBeNull();
    expect(await code(h.call("uses", {}, bia))).toBe("needs_reconnect");
    expect(await heard()).toEqual([]);

    await h.call("signIn", { as: "  Bia's\nphone " }, bia);
    expect(await h.view(bia, "mine")).toMatchObject({ state: "connected", connectedAs: "Bia's phone" });
    expect(await h.call("uses", {}, bia)).toBe(true);
    // Said again it is no news.
    await h.call("signIn", { as: "Bia's phone" }, bia);
    expect(await heard()).toEqual([`mine ${bia} connected`]);
  });

  test("is never used for another, nor while she is away unless she lends it so", async () => {
    await lend();
    await h.call("signIn", { as: "Bia" }, bia);
    expect(await code(h.call("uses", { person: bia }))).toBe("not_lent");
    expect(await code(h.call("signIn", { as: "Not Bia", person: bia }))).toBe("not_lent");
    const unattended = async () => {
      const [live] = await h.f.db.select().from(schema.workspaceAppVersions);
      const version = versionOf(live as NonNullable<typeof live>);
      const tool = version.declaration.tools.find(({ path }) => path[0] === "uses");
      if (!tool) throw new Error("no such tool");
      const call = { kind: "read" as const, input: { person: bia }, caller: { via: "schedule" as const } };
      const answer = await callAppTool(h.deps, version, tool, { state: "live" }, call);
      return answer.ok ? null : answer.error.code;
    };
    expect(await unattended()).toBe("not_lent");
    const over = (await h.view(bia, "mine")).form?.over ?? "";
    await lendOwnAccount(h.deps, { ...h.asking, userId: bia }, "mine", { over, away: true, hosts });
    expect(await unattended()).toBeNull();
  });

  test("taken back is logged out of, and so is that of one who leaves", async () => {
    await lend();
    await h.call("signIn", { as: "Bia" }, bia);
    await heard();
    await takeBackOwnAccount(h.deps, { ...h.asking, userId: bia }, "mine");
    expect(await heard()).toEqual([`mine ${bia} connected`, `mine ${bia} disconnected`]);
    await lend();
    await h.call("signIn", { as: "Bia" }, bia);
    await removeMember(h.f.db, bia, h.f.org.id, bia);
    expect((await heard()).slice(2)).toEqual([`mine ${bia} connected`, `mine ${bia} removed`]);
  });

  test("can't be said to be connected by a call that only reads", async () => {
    await lend();
    expect(await code(h.call("reads", {}, bia))).toBe("read_only");
    expect((await listAppAccounts(h.f.db, { ...h.asking, userId: bia })).find((one) => one.own)).toMatchObject({
      why: "unpaired",
    });
  });
});
