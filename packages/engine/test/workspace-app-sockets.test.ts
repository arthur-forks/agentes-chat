/**
 * An app's sockets to outside services (ADR 0408 §9, §10, §12), from the opening its code asks for to a service that is
 * dialled with a real client over TLS. The app's own end is played here, so that it may be as slow as it likes; the whole
 * way through the App sandbox is `apps/server/test/app-sandbox/sockets.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  APP_SOCKET_MESSAGE_BYTES,
  APP_SOCKET_WAITING_BYTES,
  type AppFailure,
  AppSocketAnswer,
  type AppSocketHeard,
  createMemoryRateLimiter,
  type SocketEnd,
} from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  type AppOutbound,
  accountsAsked,
  appSockets,
  createAppOutbound,
  createOrganization,
  setAppsOn,
} from "../src/index";
import type { AppRef } from "../src/workspace-apps/database";
import type { AppOutboundDeps, OutsideAsking } from "../src/workspace-apps/outbound";
import { type Fixture, setup } from "./fixtures";
import { frameHead, type Served, type SocketService, socketService } from "./socket-service";

const HOST = "chat.example.com";
const URL_OF = (path = "/") => `https://${HOST}${path}`;
const MiB = 2 ** 20;

let f: Fixture;
let app: AppRef;
let service: SocketService;
let outbound: AppOutbound;
let upgraded: (one: Served) => void;
const make = (more: Partial<AppOutboundDeps> = {}) =>
  createAppOutbound({
    db: f.db,
    rateLimiter: createMemoryRateLimiter(),
    ...{ reach: service.reach, ca: service.cert },
    resolve: async (host) => [{ address: host === "inside.example.com" ? "10.0.0.5" : "93.184.216.34", family: 4 }],
    ...more,
  });
async function madeApp(orgId = f.org.id, ownerUserId = f.owner.id, handle = "chat"): Promise<AppRef> {
  const [made] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId, handle, name: handle, ownerUserId })
    .returning();
  const id = made?.id as string;
  const hosts = [HOST, "inside.example.com", "other.example.com"];
  await f.db
    .insert(schema.workspaceAppHosts)
    .values(hosts.map((host) => ({ orgId, appId: id, host, postReads: false })));
  return { id, orgId };
}
beforeEach(async () => {
  f = await setup();
  upgraded = () => {};
  service = await socketService([HOST], (one) => upgraded(one));
  app = await madeApp();
  outbound = make();
});
afterEach(async () => {
  setAppsOn(() => false);
  service.stop();
  await outbound.settled();
  await f.close();
});

const asking = (more: Partial<OutsideAsking> = {}): OutsideAsking => ({
  hosts: [HOST, "inside.example.com", "other.example.com"].map((host) => ({ host, postReads: false })),
  ...accountsAsked({ accounts: {} }, { via: "agent" }),
  readOnly: false,
  called: { kind: "tool", name: "talk" },
  ...more,
});
const opening = (path: string, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  new Request(path.startsWith("https:") ? path : URL_OF(path), {
    headers: { upgrade: "websocket", ...headers },
    signal,
  });

/** The app's end, which takes what it is sent only as it `takes`. */
class AppEnd implements SocketEnd {
  got: (string | Uint8Array)[] = [];
  bytes = 0;
  waiting = 0;
  unfinished = 0;
  takes = true;
  isPaused = false;
  end: { code?: number; reason?: string } | "cut" | null = null;
  heard!: AppSocketHeard;
  /** It answers a close at once. */
  answers = true;
  send(message: string | Uint8Array) {
    this.got.push(message);
    this.bytes += Buffer.byteLength(message);
    if (!this.takes) this.waiting += Buffer.byteLength(message);
  }
  take(bytes = Number.POSITIVE_INFINITY) {
    this.waiting = Math.max(this.waiting - bytes, 0);
  }
  pause() {
    this.isPaused = true;
  }
  resume() {
    this.isPaused = false;
  }
  close(code?: number, reason?: string) {
    if (this.waiting > 0) throw new Error("what waits would be lost");
    this.end = { code, reason };
    if (this.answers) this.heard.closed(code ?? 1005, reason ?? "");
  }
  cut() {
    this.end = "cut";
    this.heard.closed(1006, "");
  }
}
async function open(path = "/", { as = asking(), of = app, through = outbound, headers = {} } = {}) {
  const answer = await through.answer(of, as, opening(path, headers));
  if (!(answer instanceof AppSocketAnswer)) throw new Error("it isn't a socket");
  const end = new AppEnd();
  end.heard = answer.join(end);
  return { end, answer, served: service.served.at(-1) as Served };
}
const refusedWith = (answer: Promise<unknown>): Promise<AppFailure> =>
  answer.then(
    () => ({ code: "opened", retryable: false }),
    (error) => error.failure ?? { code: `${error}` },
  );
async function until(what: () => boolean, ms = 4000) {
  for (const from = performance.now(); performance.now() - from < ms && !what(); ) await Bun.sleep(5);
  expect(what()).toBe(true);
}
const rows = async () => {
  await outbound.settled();
  return f.db.select().from(schema.workspaceAppSockets).orderBy(schema.workspaceAppSockets.id);
};
const closings = async () => (await rows()).map(({ code, reason, closedBy }) => [closedBy, code, reason]);

describe("an opening", () => {
  test("goes to the host with the app's headers and sub-protocols, and none of the platform's", async () => {
    const headers = {
      authorization: "Bearer mine",
      cookie: "a=1",
      "sec-websocket-protocol": "one, two",
      "accept-encoding": "br",
    };
    const { answer, served } = await open("/chat?room=1", { headers });
    expect(answer.protocol).toBe("two");
    expect(served.path).toBe("/chat?room=1");
    expect([...served.headers].map(([name, value]) => (/key/.test(name) ? name : `${name}: ${value}`)).sort()).toEqual([
      "authorization: Bearer mine",
      "connection: Upgrade",
      "cookie: a=1",
      `host: ${HOST}`,
      "sec-websocket-key",
      "sec-websocket-protocol: one,two",
      "sec-websocket-version: 13",
      "upgrade: websocket",
      "user-agent: agentes.chat",
    ]);
  });

  test("that is refused says why, in a word, and never what the service said", async () => {
    const failed = (reason: string, retryable: boolean) => ({
      code: "handshake_failed",
      what: HOST,
      reason,
      retryable,
    });
    const tries: [string, AppFailure, Partial<AppOutboundDeps>?][] = [
      ["/status/503", failed("status 503", true)],
      ["/status/401", failed("status 401", false)],
      ["/status/302", { code: "redirected", what: HOST, reason: "status 302", retryable: false }],
      ["/", failed("tls", false), { ca: undefined }],
      ["https://other.example.com/", { ...failed("tls", false), what: "other.example.com" }],
      [
        "https://inside.example.com/",
        { code: "host_not_approved", what: "inside.example.com", reason: "private", retryable: false },
      ],
      [
        "https://unknown.example.com/",
        { code: "host_not_approved", what: "unknown.example.com", reason: undefined, retryable: false },
      ],
      ["http://chat.example.com/", { code: "host_not_approved", what: HOST, reason: "not_https", retryable: false }],
      ["/", failed("no_answer", true), { resolve: () => Promise.reject(new Error("no such name")) }],
      ["/", failed("no_answer", true), { reach: () => ({ host: "127.0.0.1", port: 1 }) }],
    ];
    for (const [path, failure, more] of tries) {
      const through = more ? make(more) : outbound;
      const url = path.startsWith("http") ? path : URL_OF(path);
      const request = new Request(url, { headers: { upgrade: "websocket" } });
      expect(await refusedWith(through.answer(app, asking(), request))).toEqual(failure);
      await through.settled();
    }
    const offered = opening("/no-protocol", { "sec-websocket-protocol": "xmpp" });
    expect(await refusedWith(outbound.answer(app, asking(), offered))).toEqual(failed("protocol", false));
    await outbound.settled();
    const written = await f.db.select().from(schema.workspaceAppOutsideCalls);
    expect(new Set(written.map(({ method }) => method))).toEqual(new Set(["WebSocket"]));
    expect(written.map(({ error }) => error).sort()).toEqual([
      ...Array(7).fill("handshake_failed"),
      ...Array(3).fill("host_not_approved"),
      "redirected",
    ]);
    expect(await rows()).toEqual([]);
    expect(outbound.sockets.numbers().open).toBe(0);
  });

  test("ends with whoever asked for it", async () => {
    const over = new AbortController();
    const answer = refusedWith(outbound.answer(app, asking(), opening("/silent", {}, over.signal)));
    await Bun.sleep(50);
    expect(outbound.sockets.numbers().open).toBe(1);
    over.abort();
    expect(await answer).toEqual({ code: "stopping", retryable: false });
    expect(outbound.sockets.numbers().open).toBe(0);
  });

  test("from a read is refused, as anything that may change something is", async () => {
    const answer = outbound.answer(app, asking({ readOnly: true }), opening("/"));
    expect(await refusedWith(answer)).toEqual({ code: "read_only", what: HOST, retryable: false });
    const both = [{ host: HOST, postReads: true }];
    await f.db.update(schema.workspaceAppHosts).set({ postReads: true });
    expect((await open("/", { as: asking({ readOnly: true, hosts: both }) })).answer.protocol).toBeNull();
  });

  test("past the ones that an app, a Listener's copy and a workspace may have is refused, and one closed makes room", async () => {
    const few = make({ limits: { open: 3, openPerCopy: 1, openPerOrg: 4 } });
    const over = async (of = app) => refusedWith(few.answer(of, asking(), opening("/")));
    const many = (what: string) => ({ code: "too_many_sockets", what, retryable: true });
    const copy = { ...app, copy: { id: crypto.randomUUID(), generation: 1 } };
    const { end } = await open("/", { through: few, of: copy });
    expect(await over(copy)).toEqual(many("listener_key"));
    // Its next copy is another.
    await open("/", { through: few, of: { ...copy, copy: { ...copy.copy, generation: 2 } } });
    await open("/", { through: few });
    expect(await over()).toEqual(many("app"));
    // A test of it has no room of its own.
    const test = { of: app.id, declaration: {} as never };
    expect(await over({ ...app, id: crypto.randomUUID(), test })).toEqual(many("app"));
    const second = await madeApp(f.org.id, f.owner.id, "second");
    await open("/", { through: few, of: second });
    expect(await over(second)).toEqual(many("workspace"));
    end.heard.closed(1000, "");
    // Its app has room at once, and the workspace as the service has let go of it too.
    expect(few.sockets.numbers(f.org.id).open).toBe(3);
    await until(() => few.sockets.numbers(f.org.id).ending === 0);
    await open("/", { through: few, of: second });
    expect(few.sockets.numbers(f.org.id).open).toBe(4);
    await few.settled();
  });

  test("and closing again and again a socket that its service won't let go of holds no more than that", async () => {
    const few = make({ limits: { openPerOrg: 3, goodbyeMs: 300, deliverMs: 600 } });
    const unfinished = Buffer.concat([frameHead(2, 4 * MiB), new Uint8Array(3 * MiB)]);
    const deaf = async () => {
      const { end, served } = await open("/", { through: few });
      served.socket.pause();
      served.socket.write(unfinished);
      const held = few.sockets.numbers().held;
      await until(() => few.sockets.numbers().held > held + 2.9 * MiB);
      end.heard.closed(1000, "");
    };
    for (let i = 0; i < 3; i++) await deaf();
    expect(few.sockets.numbers()).toMatchObject({ open: 0, ending: 3 });
    expect(few.sockets.numbers().held).toBeGreaterThan(8.9 * MiB);
    const answer = refusedWith(few.answer(app, asking(), opening("/")));
    expect(await answer).toMatchObject({ code: "too_many_sockets", what: "workspace" });
    await until(() => few.sockets.numbers().ending === 0);
    expect(few.sockets.numbers().held).toBe(0);
    await deaf();
    await few.settled();
  });
});

describe("messages", () => {
  test("pass whole and in order, text as text and bytes as bytes, also what comes with the handshake", async () => {
    const { end, served } = await open("/hello");
    end.heard.message("first");
    end.heard.message(new Uint8Array([1, 2, 3]));
    end.heard.message("é 🙂");
    served.socket.write(Buffer.concat([frameHead(1, 3, false), Buffer.from("in "), frameHead(9, 0)]));
    await Bun.sleep(20);
    served.socket.write(Buffer.concat([frameHead(0, 6), Buffer.from("pieces")]));
    served.send(new Uint8Array([9, 8]));
    served.send("");
    await until(() => end.got.length === 4 && served.messages.length === 3);
    expect(end.got).toEqual(["hello", "in pieces", Buffer.from([9, 8]), ""]);
    expect(served.messages).toEqual(["first", Buffer.from([1, 2, 3]), "é 🙂"]);
  });

  test("of the largest size pass both ways, and are counted", async () => {
    const { end, served } = await open();
    const large = new Uint8Array(APP_SOCKET_MESSAGE_BYTES).fill(7);
    served.send(large);
    end.heard.message(large);
    await until(() => end.bytes === large.length && served.bytes === large.length);
    end.heard.closed(1000, "done");
    await until(() => served.closed !== null);
    expect(served.closed).toEqual({ code: 1000, reason: "done" });
    const [row] = await rows();
    expect(row).toMatchObject({
      ...{ host: HOST, openedIn: "tool", openedBy: "talk", closedBy: "app", code: 1000, reason: null },
      ...{ receivedMessages: 1, receivedBytes: large.length, sentMessages: 1, sentBytes: large.length },
    });
  });

  test("a service is read no further while the app has too much waiting, and nothing is lost", async () => {
    const { end, served } = await open();
    end.takes = false;
    const piece = 256 * 1024;
    const all = 400;
    for (let i = 0; i < all; i++) served.send(new Uint8Array(piece).fill(i));
    await until(() => end.waiting > APP_SOCKET_WAITING_BYTES);
    await Bun.sleep(300);
    // What was on its way as it was held, and no more.
    const held = end.waiting;
    expect(held).toBeLessThan(APP_SOCKET_WAITING_BYTES + 6 * MiB);
    expect(served.socket.writableLength).toBeGreaterThan(20 * MiB);
    end.take(held - 600 * 1024);
    await Bun.sleep(150);
    expect(end.waiting).toBe(600 * 1024);
    end.takes = true;
    end.take();
    await until(() => end.got.length === all);
    expect(end.got.every((one, i) => (one as Uint8Array)[0] === (i & 255) && one.length === piece)).toBe(true);
  });

  test("an app is read no further while the service has too much waiting", async () => {
    const { end, served } = await open();
    served.socket.pause();
    const piece = new Uint8Array(MiB);
    let sent = 0;
    while (!end.isPaused && sent < 100) {
      end.heard.message(piece);
      sent += 1;
      await Bun.sleep(2);
    }
    expect(end.isPaused).toBe(true);
    served.socket.resume();
    await until(() => !end.isPaused && served.bytes === sent * MiB);
  });
});

describe("a closing", () => {
  test("of the service's reaches the app as it was said, behind its last messages", async () => {
    const { end, served } = await open();
    end.takes = false;
    served.send("last words");
    served.close(4321, "see you");
    await until(() => end.got.length === 1);
    await Bun.sleep(60);
    expect(end.end).toBeNull();
    end.take();
    await until(() => end.end !== null);
    expect(end.end).toEqual({ code: 4321, reason: "see you" });
    const quiet = await open();
    quiet.served.close();
    await until(() => quiet.end.end !== null);
    expect(quiet.end.end).toEqual({ code: undefined, reason: undefined });
    const cut = await open();
    cut.served.socket.destroy();
    await until(() => cut.end.end !== null);
    expect(cut.end.end).toBe("cut");
    // Neither its words nor what they were stay here.
    expect(await closings()).toEqual([
      ["service", 4321, null],
      ["service", null, null],
      ["service", null, null],
    ]);
    expect(outbound.sockets.numbers(f.org.id)).toEqual({
      ...{ open: 0, ending: 0, held: 0 },
      closed: { by_service: 3 },
    });
  });

  test("of the app's reaches the service behind all that it sent, however slowly that is taken", async () => {
    const { end, served } = await open();
    served.socket.pause();
    for (let i = 0; i < 30; i++) end.heard.message(new Uint8Array(MiB));
    end.heard.closed(3001, "bye");
    await Bun.sleep(1300);
    served.socket.resume();
    await until(() => served.closed !== null);
    expect([served.bytes, served.closed]).toEqual([30 * MiB, { code: 3001, reason: "bye" }]);
    expect(await closings()).toEqual([["app", 3001, null]]);
  });

  test("for a host that a person took back: 4403, once the app has what waits for it", async () => {
    const { end, served } = await open();
    end.takes = false;
    served.send("before");
    await until(() => end.got.length === 1);
    await f.db.delete(schema.workspaceAppHosts).where(eq(schema.workspaceAppHosts.host, HOST));
    await until(() => served.closed !== null);
    expect(served.closed).toEqual({ code: 1001, reason: "" });
    expect(end.end).toBeNull();
    end.take();
    await until(() => end.end !== null);
    expect(end.end).toEqual({ code: 4403, reason: "host_removed" });
    expect(await closings()).toEqual([["server", 4403, "host_removed"]]);
  });

  test("for a service's message over the limit: 1009, and little more of it is taken", async () => {
    const { end, served } = await open();
    served.send("fine");
    let taken = 0;
    served.socket.write(frameHead(2, 200 * MiB));
    const more = () => {
      if (served.isGone || taken === 200) return;
      served.socket.write(new Uint8Array(MiB), () => {
        taken += 1;
        more();
      });
    };
    more();
    await until(() => end.end !== null);
    expect(end.got).toEqual(["fine"]);
    expect(end.end).toEqual({ code: 1009, reason: "message_too_big" });
    await until(() => served.isGone);
    // Most of it by the system, on its way here.
    expect(taken).toBeLessThan(60);
  });

  test("for a service that is no WebSocket's: the app reads a cut, and Activity says why", async () => {
    const { end, served } = await open();
    served.socket.write(Buffer.from([0x83, 0x01, 0x41]));
    await until(() => end.end !== null);
    expect(end.end).toBe("cut");
    expect(await closings()).toEqual([["server", null, "broken"]]);
  });

  test("for a service that takes too little for too long: 1013", async () => {
    const quick = make({ limits: { slowMs: 400 } });
    const { end, served } = await open("/", { through: quick });
    served.send("one more");
    served.socket.pause();
    for (let i = 0; i < 60; i++) end.heard.message(new Uint8Array(MiB));
    await until(() => end.end !== null);
    expect(end.end).toEqual({ code: 1013, reason: "too_slow" });
    await quick.settled();
    expect(await closings()).toEqual([["server", 1013, "too_slow"]]);
  });

  test("as the call that opened it ends, or a Listener's copy is given up: 1001 at once", async () => {
    const [one, two, three] = [await open(), await open(), await open()];
    one.end.heard.message("the last");
    one.end.heard.over("call_ended");
    two.end.heard.over("generation_retired");
    // The process went, and its connection with it.
    three.end.heard.over("app_ended");
    expect([one.end.end, two.end.end, three.end.end]).toEqual([
      { code: 1001, reason: "call_ended" },
      { code: 1001, reason: "generation_retired" },
      "cut",
    ]);
    await until(() => [one, two, three].every(({ served }) => served.isGone));
    expect(one.served.messages).toEqual(["the last"]);
    expect([one, two, three].map(({ served }) => served.closed)).toEqual(Array(3).fill({ code: 1001, reason: "" }));
    // Its connection may be cut before anybody says why.
    const cut = await open();
    cut.end.heard.closed(1006, "");
    cut.end.heard.over("call_ended");
    const unsaid = await open();
    unsaid.end.heard.closed(1006, "");
    await until(() => outbound.sockets.numbers().open === 0);
    expect(await closings()).toEqual([
      ["server", 1001, "call_ended"],
      ["server", 1001, "generation_retired"],
      ["server", null, "app_ended"],
      ["server", 1001, "call_ended"],
      ["server", null, "app_ended"],
    ]);
  });

  test("as the server ends: 1012 to all of them within its time, and no more are opened", async () => {
    const quick = make({ limits: { deliverMs: 500, goodbyeMs: 100 } });
    const [ready, slow, never] = [
      await open("/", { through: quick }),
      await open("/", { through: quick }),
      await open("/", { through: quick }),
    ];
    for (const { end } of [slow, never]) end.takes = false;
    for (const { served } of [slow, never]) served.send("waits");
    await until(() => slow.end.waiting > 0 && never.end.waiting > 0);
    const dialling = refusedWith(quick.answer(app, asking(), opening("/silent")));
    await Bun.sleep(50);
    const from = performance.now();
    const stopped = quick.sockets.stop();
    setTimeout(() => slow.end.take(), 200);
    expect(await dialling).toEqual({ code: "stopping", retryable: true });
    expect(await refusedWith(quick.answer(app, asking(), opening("/")))).toEqual({ code: "stopping", retryable: true });
    expect(ready.end.end).toEqual({ code: 1012, reason: "restarting" });
    await stopped;
    expect(performance.now() - from).toBeLessThan(900);
    expect(slow.end.end).toEqual({ code: 1012, reason: "restarting" });
    expect(never.end.end).toBe("cut");
    expect(await closings()).toEqual(Array(3).fill(["server", 1012, "restarting"]));
  });
});

describe("the room", () => {
  /** A message that never all comes. */
  const unfinished = (served: Served, bytes = 4 * MiB) => {
    served.socket.write(frameHead(2, APP_SOCKET_MESSAGE_BYTES));
    served.socket.write(new Uint8Array(bytes));
  };

  test("of a workspace that is used up stops its sockets, and no other workspace's", async () => {
    const small = make({ limits: { heldPerOrg: 16 * MiB, held: 512 * MiB } });
    const { organization } = await createOrganization(f.db, f.owner.id, { name: "Theirs" });
    const calm = await open("/", { through: small, of: await madeApp(organization.id, f.owner.id, "theirs") });
    const hostile: Awaited<ReturnType<typeof open>>[] = [];
    for (let i = 0; i < 6; i++) hostile.push(await open("/", { through: small }));
    for (const { served } of hostile) unfinished(served);
    await until(() => small.sockets.numbers(f.org.id).held > 16 * MiB);
    await Bun.sleep(100);
    expect(small.sockets.numbers(f.org.id).held).toBeLessThan(25 * MiB);
    expect(hostile.filter(({ end }) => end.isPaused).length).toBeGreaterThanOrEqual(5);
    // Another workspace's goes on, both ways, as if nothing was.
    for (let i = 0; i < 20; i++) {
      const from = performance.now();
      calm.served.send(`to ${i}`);
      calm.end.heard.message(`from ${i}`);
      await until(() => calm.end.got.length === i + 1 && calm.served.messages.length === i + 1);
      expect(performance.now() - from).toBeLessThan(200);
    }
    expect(calm.end.isPaused).toBe(false);
    expect(small.sockets.orgs().sort()).toEqual([f.org.id, organization.id].sort());
    for (const { end } of hostile) end.heard.over("call_ended");
    await until(() => small.sockets.numbers(f.org.id).held === 0);
    await small.settled();
  });

  test("that is used up isn't read on as its sockets end, whatever their service still sends", async () => {
    const small = make({ limits: { heldPerOrg: 16 * MiB, deliverMs: 700 } });
    const ends: Awaited<ReturnType<typeof open>>[] = [];
    for (let i = 0; i < 6; i++) {
      const one = await open("/", { through: small });
      one.served.socket.pause();
      one.served.socket.write(Buffer.concat([frameHead(2, APP_SOCKET_MESSAGE_BYTES), new Uint8Array(3 * MiB)]));
      ends.push(one);
    }
    await until(() => small.sockets.numbers().held > 16 * MiB);
    await Bun.sleep(60);
    for (const { end, served } of ends) {
      served.socket.write(new Uint8Array(4.9 * MiB));
      end.heard.closed(4002, "done");
    }
    let most = 0;
    await until(() => {
      const { ending, held } = small.sockets.numbers();
      most = Math.max(most, held);
      return ending === 0;
    });
    // What was held as it stopped, and the rest of the one message that may still come whole.
    expect(most).toBeLessThan(24 * MiB);
    // It was told all the same.
    for (const { served } of ends) served.socket.resume();
    await until(() => ends.every(({ served }) => served.isGone));
    expect(small.sockets.numbers().held).toBe(0);
    await small.settled();
  });

  test("used up by messages that all come in the end lets each of them through", async () => {
    const small = make({ limits: { heldPerOrg: 16 * MiB } });
    const many: Awaited<ReturnType<typeof open>>[] = [];
    for (let i = 0; i < 8; i++) many.push(await open("/", { through: small }));
    for (const { served } of many) served.send(new Uint8Array(APP_SOCKET_MESSAGE_BYTES));
    await until(() => many.every(({ end }) => end.bytes === APP_SOCKET_MESSAGE_BYTES), 10_000);
    await small.settled();
  });
});

test("what a person reads: the open ones with what passed, and the closed ones a page at a time", async () => {
  const listener = crypto.randomUUID();
  const kept = await open("/", {
    of: { ...app, copy: { id: listener, generation: 1 } },
    as: asking({ called: { kind: "listener", name: "inbox" } }),
  });
  kept.end.heard.message("hello");
  for (let i = 0; i < 22; i++) (await open()).end.heard.closed(1000, "a secret of the app's");
  await outbound.settled();
  setAppsOn(() => true);
  const who = { orgId: f.org.id, userId: f.owner.id, app: app.id };
  const first = await appSockets(f.db, who);
  expect(first.open).toMatchObject([{ host: HOST, openedIn: "listener", openedBy: "inbox", closed: null }]);
  expect(first.closed).toHaveLength(20);
  expect(first.closed[0]).toMatchObject({ openedBy: "talk", closed: { by: "app", code: 1000, reason: null } });
  const second = await appSockets(f.db, who, { before: first.next as string });
  expect([second.open.length, second.closed.length, second.next]).toEqual([0, 2, null]);
  expect(JSON.stringify([first, second])).not.toContain("secret");
  const ofKey = await appSockets(f.db, who, { listener });
  expect([ofKey.open.length, ofKey.closed.length]).toEqual([1, 0]);

  // A server that is gone says no more of the ones it had: another closes them.
  await f.db.update(schema.workspaceAppSockets).set({ seenAt: new Date(Date.now() - 120_000) });
  await outbound.sockets.sweep();
  const after = await appSockets(f.db, who, { listener });
  expect(after.open).toEqual([]);
  expect(after.closed[0]?.closed).toMatchObject({ by: "server", reason: "server_ended", code: null });
  await f.db.update(schema.workspaceAppSockets).set({ closedAt: new Date(Date.now() - 31 * 86_400_000) });
  await outbound.sweep();
  expect(await rows()).toEqual([]);
});
