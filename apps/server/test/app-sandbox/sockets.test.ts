/**
 * An app's sockets the whole way (ADR 0408 §9, §10, §12): its code in the App sandbox's real service, the server's own
 * relay, and a service that is dialled over TLS. Every closing read from both ends, a client that dials as a chat's does,
 * and a workspace whose apps and service are both hostile beside one that must not notice.
 *
 * Only `scripts/app-sandbox-test.sh sockets 2g` runs it: it needs the service, on Linux.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import {
  APP_COMPUTING_MS,
  APP_SOCKET_MESSAGE_BYTES,
  APP_SOCKETS_HELD_PER_ORG,
  APP_SOCKETS_OPEN,
} from "@agenteschat/adapters/app-guards";
import { type AppCall, type AppSandbox, createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import { eq, schema } from "@agenteschat/db";
import { type AppOutbound, accountsAsked, createAppOutbound, createOrganization } from "@agenteschat/engine";
import { toolCall } from "../../../../packages/adapters/test/app-sandbox-contract";
import { type Fixture, setup } from "../../../../packages/engine/test/fixtures";
import {
  frameHead,
  type Served,
  type SocketService,
  socketService,
} from "../../../../packages/engine/test/socket-service";
import { LIMITS_URL } from "./limits-apps";

const MiB = 2 ** 20;
const [HOST, OTHER] = ["chat.example.com", "chat-2.example.com"];
const at = (path: string, host = HOST) => `wss://${host}${path}`;

const APP = `
const nap = (ms) => new Promise((done) => setTimeout(done, ms));
/** Every message as text, or how long it is, and the close as the last. */
const heard = (ws, said = []) => new Promise((done) => {
  ws.addEventListener("message", ({ data }) => said.push(typeof data === "string" ? data : data.byteLength));
  ws.addEventListener("close", ({ code, reason }) => { said.push([code, reason]); done(said); });
});
const compute = (turns) => { let x = 1; for (let i = 0; i < turns; i++) x = (x * 48271) % 2147483647; return x; };
const tools = {
  async listens({ url, turns = 0, sends = [] }, { openSocket }) {
    const ws = await openSocket(url);
    const all = heard(ws);
    for (const one of sends) ws.send(typeof one === "number" ? new Uint8Array(one) : one);
    compute(turns);
    return all;
  },
  async says({ url, messages, code, reason }, { openSocket }) {
    const ws = await openSocket(url);
    const all = heard(ws);
    for (const one of messages) ws.send(one);
    ws.close(code, reason);
    return all;
  },
  leaves: async ({ url }, { openSocket }) => { globalThis.kept = await openSocket(url); kept.send("the last"); await nap(100); },
  async loops({ url }, { openSocket }) { globalThis.kept = await openSocket(url); for (;;); },
  /** A Listener's: says goodbye over it once it is told to stop, and stays if it is deaf. */
  async stays({ url, deaf }, { openSocket, signal }) {
    const ws = await openSocket(url);
    const over = heard(ws);
    if (!deaf) signal.addEventListener("abort", async () => { ws.send("goodbye"); await nap(300); ws.close(1000); });
    return over;
  },
  /** As the clients of some chats do: two at once with headers of their own, and the first that opens stays. */
  async dials({ urls }) {
    const headers = { "User-Agent": "Chat/3.0", Origin: "https://web.chat.example.com" };
    const all = urls.map((url) => new WebSocket(url, { headers }));
    const lost = [];
    const first = await Promise.any(all.map((ws, i) => new Promise((done, fail) => {
      ws.binaryType = "arraybuffer";
      ws.onopen = () => done(ws);
      ws.onerror = (e) => fail(e);
      ws.onclose = ({ code }) => lost.push([i, code]);
    })));
    for (const ws of all) if (ws !== first) ws.close();
    const answer = new Promise((done) => { first.onmessage = ({ data }) => done([...new Uint8Array(data)]); });
    first.send(new Uint8Array([87, 65, 6, 3]));
    const said = await answer;
    await nap(300);
    return { kept: all.indexOf(first), said, lost, state: all.map((ws) => ws.readyState) };
  },
  /** Opens all it may, sends without end and reads nothing it is sent. */
  async hogs({ url, count, ms }, { openSocket }) {
    const all = await Promise.all(Array.from({ length: count }, () => openSocket(url)));
    const refused = await openSocket(url).then(() => "opened", (e) => e.code);
    const more = new Uint8Array(256 * 1024);
    for (const until = Date.now() + ms; Date.now() < until; await nap(5)) {
      for (const ws of all) if (ws.readyState === 1 && ws.bufferedAmount < more.byteLength) ws.send(more);
      compute(2e6);
    }
    return { refused, open: all.filter((ws) => ws.readyState === 1).length };
  },
  /** How long each of so many round trips took. */
  async asks({ url, count }, { openSocket }) {
    const ws = await openSocket(url);
    const took = [];
    for (let i = 0; i < count; i++) {
      const from = Date.now();
      const answer = new Promise((done, fail) => {
        ws.addEventListener("message", ({ data }) => done(data), { once: true });
        ws.addEventListener("close", ({ code, reason }) => fail(new Error(code + " " + reason)), { once: true });
      });
      ws.send("ask " + i);
      if ((await answer) !== "ask " + i) throw new Error("another's answer");
      took.push(Date.now() - from);
      await nap(20);
    }
    return took;
  },
};
export default { call: ({ name, input }, given) => tools[name](input, given) };
`;

let made: AppSandbox | undefined;
const sandbox = () => (made ??= createAppSandbox({ url: LIMITS_URL as string }));
afterAll(() => made?.close());

let f: Fixture;
let service: SocketService;
let outbound: AppOutbound;
let upgraded: (one: Served) => void;
let mine: { id: string; orgId: string };
type Limits = NonNullable<Parameters<typeof createAppOutbound>[0]["limits"]>;
const make = (limits: Limits = {}) =>
  createAppOutbound({
    ...{ db: f.db, rateLimiter: createMemoryRateLimiter(), limits },
    ...{ reach: service.reach, ca: service.cert, resolve: async () => [{ address: "93.184.216.34", family: 4 }] },
  });
async function madeApp(orgId: string, handle: string) {
  const row = { orgId, handle, name: handle, ownerUserId: f.owner.id };
  const [app] = await f.db.insert(schema.workspaceApps).values(row).returning();
  const id = app?.id as string;
  await f.db
    .insert(schema.workspaceAppHosts)
    .values([HOST, OTHER].map((host) => ({ orgId, appId: id, host, postReads: false })));
  return { id, orgId };
}
beforeEach(async () => {
  if (!LIMITS_URL) return;
  f = await setup();
  upgraded = () => {};
  service = await socketService([HOST, OTHER], (one) => upgraded(one));
  outbound = make();
  mine = await madeApp(f.org.id, "chat");
});
afterEach(async () => {
  if (!LIMITS_URL) return;
  await outbound.sockets.stop();
  await outbound.settled();
  service.stop();
  await f.close();
});

/** One call of an app's, whose requests go where a server sends them. */
function call(
  name: string,
  input: object,
  { app = mine, through = outbound, ...more }: Partial<AppCall> & { app?: typeof mine; through?: AppOutbound } = {},
) {
  const kind = more.kind ?? "tool";
  const asking = {
    hosts: [HOST, OTHER].map((host) => ({ host, postReads: false })),
    ...accountsAsked({ accounts: {} }, { via: "agent" }),
    ...{ readOnly: false, called: { kind, name } },
  };
  const its = toolCall(name, input, { code: APP, ask: (request) => through.answer(app, asking, request), ...more });
  return sandbox().call({
    ...its,
    version: { ...its.version, id: `version-of-${app.id}`, appId: app.id, orgId: app.orgId },
  });
}
/** What a call read of its socket, the close at the end of it. */
async function read(answer: ReturnType<typeof call>): Promise<unknown[]> {
  const its = await answer;
  if (!its.ok) throw new Error(JSON.stringify(its.error));
  return its.value as unknown[];
}
async function until(what: () => boolean, ms = 10_000) {
  for (const from = performance.now(); performance.now() - from < ms && !what(); ) await Bun.sleep(5);
  expect(what()).toBe(true);
}
const opened = async (nth = 0): Promise<Served> => {
  await until(() => service.served.length > nth);
  return service.served[nth] as Served;
};
const closings = async (through = outbound) => {
  await through.settled();
  const rows = await f.db.select().from(schema.workspaceAppSockets);
  return rows.map(({ closedBy, code, reason }) => [closedBy, code, reason]);
};
/** What the service reads of any closing of the server's: that it goes away, and never why. */
const AWAY = { code: 1001, reason: "" };

describe.skipIf(!LIMITS_URL)("a closing, read from both ends", () => {
  /** Has the app busy while so many messages come for it: they wait for it on the way. */
  const waiting = async (path: string, through?: AppOutbound) => {
    const all = read(call("listens", { url: at(path), turns: 1.5e8 }, { through }));
    const served = await opened();
    const messages = Array.from({ length: 20 }, (_, i) => `${i}`);
    for (const one of messages) served.send(one);
    await served.heard();
    return { all, served, messages };
  };

  test("the service's: its code and its reason, behind all that it said", async () => {
    const { all, served, messages } = await waiting("/");
    served.close(4321, "see you");
    expect(await all).toEqual([...messages, [4321, "see you"]]);
    await until(() => served.isGone);
    expect(await closings()).toEqual([["service", 4321, null]]);
  });

  test("the app's: its code and its reason, behind all that it sent", async () => {
    const messages = Array.from({ length: 20 }, (_, i) => `${i}`);
    expect(await read(call("says", { url: at("/"), messages, code: 4002, reason: "done" }))).toEqual([[4002, "done"]]);
    const served = await opened();
    await until(() => served.closed !== null);
    expect([served.messages, served.closed]).toEqual([messages, { code: 4002, reason: "done" }]);
    expect(await closings()).toEqual([["app", 4002, null]]);
  });

  test("a host that a person took back: 4403, behind what waited", async () => {
    const { all, served, messages } = await waiting("/");
    await f.db.delete(schema.workspaceAppHosts).where(eq(schema.workspaceAppHosts.host, HOST));
    expect(await all).toEqual([...messages, [4403, "host_removed"]]);
    await until(() => served.isGone);
    expect(served.closed).toEqual(AWAY);
    expect(await closings()).toEqual([["server", 4403, "host_removed"]]);
  });

  test("a message over the limit: 1009, behind the ones before it", async () => {
    const { all, served, messages } = await waiting("/");
    served.send(new Uint8Array(APP_SOCKET_MESSAGE_BYTES + 1));
    expect(await all).toEqual([...messages, [1009, "message_too_big"]]);
    await until(() => served.isGone);
    expect(await closings()).toEqual([["server", 1009, "message_too_big"]]);
  });

  test("a service that reads nothing: 1013, and it reads a cut", async () => {
    const quick = make({ slowMs: 1000 });
    upgraded = (one) => void one.socket.pause();
    const sends = Array.from({ length: 50 }, () => MiB);
    expect(await read(call("listens", { url: at("/"), sends }, { through: quick }))).toEqual([[1013, "too_slow"]]);
    const served = await opened();
    served.socket.resume();
    await until(() => served.isGone);
    expect(served.closed).toBeNull();
    expect(await closings(quick)).toEqual([["server", 1013, "too_slow"]]);
  });

  test("the server's end: 1012 behind what waited, within its time, and none is opened after it", async () => {
    const { all, served, messages } = await waiting("/");
    const from = performance.now();
    await outbound.sockets.stop();
    expect(performance.now() - from).toBeLessThan(11_500);
    expect(await all).toEqual([...messages, [1012, "restarting"]]);
    expect(served.closed).toEqual(AWAY);
    expect(await closings()).toEqual([["server", 1012, "restarting"]]);
    expect(await call("listens", { url: at("/") })).toMatchObject({ ok: false, error: { code: "stopping" } });
  });

  test("the end of the call that opened it: the service reads it within a second", async () => {
    expect(await call("leaves", { url: at("/") })).toMatchObject({ ok: true });
    const served = await opened();
    await until(() => served.isGone, 1500);
    expect([served.messages, served.closed]).toEqual([["the last"], AWAY]);
    expect(await closings()).toEqual([["server", 1001, "call_ended"]]);
  });

  test("a Listener's lives on as it is told to stop, and not once its copy is given up", async () => {
    const copy = { kind: "listener" as const, timeoutMs: undefined };
    const stop = new AbortController();
    const told = call("stays", { url: at("/") }, { ...copy, stop: stop.signal });
    const first = await opened();
    stop.abort("person");
    await told;
    await until(() => first.closed !== null);
    expect([first.messages, first.closed]).toEqual([["goodbye"], { code: 1000, reason: "" }]);
    const given = new AbortController();
    const cut = call("stays", { url: at("/"), deaf: true }, { ...copy, signal: given.signal }).catch(() => "given up");
    const second = await opened(1);
    given.abort();
    await cut;
    await until(() => second.isGone, 1500);
    expect(second.closed).toEqual(AWAY);
    expect(await closings()).toEqual([
      ["app", 1000, null],
      ["server", 1001, "generation_retired"],
    ]);
  });

  test(
    "the end of the app's process, killed in a loop: nothing is left open",
    async () => {
      const answer = call("loops", { url: at("/") });
      const served = await opened();
      expect(await answer).toMatchObject({ ok: false, error: { code: "unreachable" } });
      await until(() => served.isGone, 1500);
      expect(await closings()).toEqual([["server", null, "app_ended"]]);
    },
    30_000 + APP_COMPUTING_MS,
  );

  test("a service that breaks the rules: the app reads a cut", async () => {
    const { all, served, messages } = await waiting("/");
    served.socket.write(Buffer.from([0x83, 0x01, 0x41]));
    expect(await all).toEqual([...messages, [1006, ""]]);
    expect(await closings()).toEqual([["server", null, "broken"]]);
  });
});

test.skipIf(!LIMITS_URL)("a client that dials two hosts at once, with headers, keeps the first", async () => {
  upgraded = (one) => {
    one.socket.on("data", () => {
      if (one.messages.length === 1) one.send(new Uint8Array([1, 2, 3]));
    });
  };
  const answer = await call("dials", { urls: [at("/ws"), at("/ws", OTHER)] });
  if (!answer.ok) throw new Error(JSON.stringify(answer.error));
  const { kept, said, state } = answer.value as { kept: number; said: number[]; state: number[] };
  expect(said).toEqual([1, 2, 3]);
  expect(state[kept]).toBe(1);
  expect(state[1 - kept]).toBe(3);
  expect(service.served.length).toBeGreaterThan(0);
  for (const { headers } of service.served) {
    expect(headers.get("user-agent")).toBe("Chat/3.0");
    expect(headers.get("origin")).toBe("https://web.chat.example.com");
  }
  const spoke = service.served.filter(({ messages }) => messages.length > 0);
  expect(spoke.map(({ messages }) => [...(messages[0] as Buffer)])).toEqual([[87, 65, 6, 3]]);
  await until(() => service.served.every(({ isGone }) => isGone));
});

test.skipIf(!LIMITS_URL)(
  "hostile apps and a hostile service take nothing from another workspace",
  async () => {
    const { organization } = await createOrganization(f.db, f.owner.id, { name: "Theirs" });
    const calm = await madeApp(organization.id, "calm");
    const chunk = new Uint8Array(64 * 1024);
    const complete = Buffer.concat([frameHead(2, MiB), new Uint8Array(MiB)]);
    let nth = 0;
    upgraded = (one) => {
      if (one.path === "/echo") {
        let answered = 0;
        one.socket.on("data", () => {
          while (answered < one.messages.length) one.send(one.messages[answered++] as string);
        });
        return;
      }
      // Half of them never finish a message, the others send without a pause; none of them reads a byte.
      one.socket.pause();
      const flood = nth++ % 2 === 0;
      let left = APP_SOCKET_MESSAGE_BYTES - 1;
      if (!flood) one.socket.write(frameHead(2, APP_SOCKET_MESSAGE_BYTES));
      const more = () => {
        while (!one.isGone && (flood || left > 0)) {
          const part = flood ? complete : chunk.subarray(0, left);
          left -= part.length;
          if (!one.socket.write(part)) return;
        }
      };
      one.socket.on("drain", more);
      more();
    };
    const asks = async () => {
      const took = (await read(call("asks", { url: at("/echo"), count: 100 }, { app: calm }))) as number[];
      took.sort((a, b) => a - b);
      return { middle: took[50] as number, most: took[99] as number };
    };
    const alone = await asks();
    const hostile = [mine, await madeApp(f.org.id, "worse")];
    const over = hostile.map((app) =>
      call("hogs", { url: at("/hostile"), count: APP_SOCKETS_OPEN, ms: 15_000 }, { app, kind: "step" }),
    );
    let most = 0;
    const watch = setInterval(() => (most = Math.max(most, outbound.sockets.numbers(f.org.id).held)), 20);
    await until(() => most > APP_SOCKETS_HELD_PER_ORG);
    const beside = await asks();
    const still = outbound.sockets.numbers(f.org.id);
    const answers = await Promise.all(over);
    clearInterval(watch);
    console.log(JSON.stringify({ alone, beside, most: Math.round(most / MiB), still, answers }));
    // The hostile ones were at it all the while.
    expect(still.open).toBeGreaterThan(APP_SOCKETS_OPEN);
    for (const answer of answers) expect(answer).toMatchObject({ ok: true, value: { refused: "too_many_sockets" } });
    // What came between two looks, and the rest of one message: without the limit these sockets could hold 1 GB.
    expect(most).toBeLessThan(APP_SOCKETS_HELD_PER_ORG + 48 * MiB);
    expect(beside.middle).toBeLessThan(100);
    expect(beside.most).toBeLessThan(1000);
    await until(() => {
      const { open, ending, held } = outbound.sockets.numbers();
      return open + ending + held === 0;
    });
  },
  60_000,
);
