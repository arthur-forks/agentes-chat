/**
 * A socket an app's code opens, up to whoever answers it (ADR 0408 §9): what the code reads of one, what it may send, and
 * what the answering side is told. The same tests hold the fake (`app-sandbox-fake.test.ts`) and the real service
 * (`apps/server/test/app-sandbox/sockets.test.ts`).
 */
import { describe, expect, test } from "bun:test";
import {
  APP_SOCKET_MESSAGE_BYTES,
  type AppCall,
  AppRefusal,
  type AppSandbox,
  AppSocketAnswer,
  type AppSocketOver,
  type SocketEnd,
} from "../src/app-sandbox";
import { toolCall } from "./app-sandbox-contract";

const APP = `
const nap = (ms) => new Promise((done) => setTimeout(done, ms));
const seen = (data) => typeof data === "string" ? data : data instanceof ArrayBuffer ? [...new Uint8Array(data).slice(0, 4), data.byteLength] : data.constructor.name;
/** Everything one socket tells, in order, until it closes. */
const heard = (ws, said = []) => new Promise((done) => {
  ws.addEventListener("message", ({ data }) => said.push(seen(data)));
  ws.addEventListener("error", (e) => said.push("error " + (e.error?.code ?? "")));
  ws.addEventListener("close", ({ code, reason }) => { said.push("close " + code + " " + reason); setTimeout(() => done(said), 100); });
});
const tried = (what) => { try { what(); return "fine"; } catch (e) { return e.name + " " + (e.code ?? ""); } };
const tools = {
  async talks({ url }, { openSocket }) {
    const ws = await openSocket(url, { headers: { authorization: "Bearer mine", cookie: "a=1" }, protocols: ["one", "two"] });
    const said = heard(ws);
    const is = [ws.protocol, ws.readyState, ws.url, ws instanceof WebSocket];
    ws.send("half \\ud83d");
    ws.send(new Uint8Array([1, 2, 3, 4, 5]).subarray(1));
    ws.send(new Uint8Array([9]).buffer);
    ws.send("bye");
    return { is, said: await said };
  },
  async closes({ url, code, reason }, { openSocket }) {
    const ws = await openSocket(url);
    const said = heard(ws);
    const wrong = [tried(() => ws.close(1001)), tried(() => ws.close(4000, "x".repeat(124)))];
    ws.close(code, reason);
    ws.close(4999);
    ws.send("too late");
    return { wrong, said: await said, state: ws.readyState };
  },
  async large({ url, bytes }, { openSocket }) {
    const ws = await openSocket(url);
    const said = heard(ws);
    const first = tried(() => ws.send(new Uint8Array(bytes + 1)));
    const text = tried(() => ws.send("é".repeat(bytes / 2) + "x"));
    ws.send(new Uint8Array(bytes));
    const buffered = ws.bufferedAmount;
    ws.send("still here");
    return { first, text, buffered, said: await said };
  },
  refused: async ({ url }, { openSocket }) => { try { await openSocket(url); } catch (e) { return [e.name, e.code, e.reason, e.what]; } },
  passes: ({ url }, { openSocket }) => openSocket(url),
  async packages({ url }) {
    const [forms, on] = [[], []];
    for (const args of [[{ headers: { "x-form": "node" }, protocols: "one" }], [["one"], { headers: { "x-form": "ws" } }], [["one"]], []]) {
      const ws = new WebSocket(url, ...args);
      const before = [ws.readyState, tried(() => ws.send("x"))];
      const said = heard(ws);
      await new Promise((open) => ws.addEventListener("open", open));
      ws.send("bye");
      forms.push([...before, ws.protocol, ...(await said)]);
    }
    const ws = new WebSocket(url);
    ws.onopen = () => on.push("not me");
    ws.onopen = function () { on.push(this === ws); ws.send("bye"); };
    ws.onmessage = ({ data }) => on.push(seen(data));
    await new Promise((done) => { ws.onclose = done; });
    return { forms, on };
  },
  async fails({ url }) {
    const ws = new WebSocket(url, { headers: { a: "b" } });
    const said = await heard(ws);
    return { said, state: ws.readyState, wrong: tried(() => new WebSocket("mailto:a@example.com")) };
  },
  async context({ url }, { openSocket }) {
    const ws = await openSocket(url);
    const got = await new Promise((done) => ws.addEventListener("message", async () => done(await (await fetch("https://example.com/")).text()), { once: true }));
    ws.addEventListener("message", () => { throw new Error("mine to read in the log"); });
    ws.send("again");
    await nap(100);
    ws.close();
    return got;
  },
  async holds({ url, ms }, { openSocket }) { globalThis.kept = await openSocket(url); kept.onclose = () => {}; await nap(ms); return "over"; },
  async busy({ url, ms }, { openSocket }) {
    const ws = await openSocket(url);
    const said = heard(ws);
    ws.send("fill");
    await nap(50);
    const until = Date.now() + ms;
    while (Date.now() < until);
    const all = await said;
    return { count: all.length, last: all.slice(-2) };
  },
};
export default { call: ({ name, input }, given) => tools[name](input, given) };
`;

/** The far side of one socket, as whoever answers holds it. */
interface Far {
  request: Request;
  end: SocketEnd;
  /** In the order they came. */
  heard: (string | number[])[];
  closed: Promise<[code: number, reason: string, broken?: string]>;
  over: Promise<AppSocketOver>;
}

/** Answers every opening: what `on` does with a message, `echo` but for a word it knows. */
function answering(
  { protocol = null, onOpen }: { protocol?: string | null; onOpen?: (end: SocketEnd) => void } = {},
  onMessage?: (message: string | Uint8Array, end: SocketEnd) => void,
) {
  const far: Far[] = [];
  const ask: AppCall["ask"] = (request) => {
    if (!request.headers.has("upgrade")) return new Response("asked");
    return new AppSocketAnswer(
      protocol,
      (end) => {
        const closed = Promise.withResolvers<[number, string, string?]>();
        const over = Promise.withResolvers<AppSocketOver>();
        const one: Far = { request, end, heard: [], closed: closed.promise, over: over.promise };
        far.push(one);
        onOpen?.(end);
        return {
          message(message) {
            one.heard.push(typeof message === "string" ? message : [...message.slice(0, 4), message.byteLength]);
            if (onMessage) return onMessage(message, end);
            if (message === "bye") return end.close(4321, "as you say");
            end.send(message);
          },
          closed: (...how) => closed.resolve(how),
          over: over.resolve,
        };
      },
      () => {},
    );
  };
  return { ask, far };
}
const drained = async (end: SocketEnd) => {
  while (end.waiting > 0) await Bun.sleep(5);
};

export function appSocketContract(name: string, sandbox: () => AppSandbox) {
  const run = async (tool: string, input: object, ask: AppCall["ask"], more: Partial<AppCall> = {}) => {
    const answer = await sandbox().call(toolCall(tool, input, { code: APP, ask, ...more }));
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    return answer.value as never;
  };
  const url = "wss://chat.example.com:5222/ws?v=1";

  describe(name, () => {
    test("a socket carries text and bytes whole and in order, its headers, and the sub-protocol chosen", async () => {
      const { ask, far } = answering({ protocol: "two" });
      expect(await run("talks", { url }, ask)).toEqual({
        is: ["two", 1, url, true],
        said: ["half �", [2, 3, 4, 5, 4], [9, 1], "close 4321 as you say"],
      } as never);
      const [{ request, heard, closed }] = far as [Far];
      expect(request.url).toBe("https://chat.example.com:5222/ws?v=1");
      expect(request.headers.get("authorization")).toBe("Bearer mine");
      expect(request.headers.get("cookie")).toBe("a=1");
      expect(request.headers.get("sec-websocket-protocol")).toBe("one, two");
      expect(request.headers.has("x-agentes-ticket")).toBe(false);
      expect(heard).toEqual(["half �", [2, 3, 4, 5, 4], [9, 1], "bye"]);
      expect((await closed).slice(0, 2)).toEqual([4321, "as you say"]);
    });

    test("the code's own close passes with its code and reason, once, and what no close takes is refused", async () => {
      const { ask, far } = answering();
      expect(await run("closes", { url, code: 4100, reason: "done here" }, ask)).toEqual({
        wrong: ["InvalidAccessError 15", "SyntaxError 12"],
        said: ["close 4100 done here"],
        state: 3,
      } as never);
      expect((await far[0]?.closed)?.slice(0, 2)).toEqual([4100, "done here"]);
      expect(far[0]?.heard).toEqual([]);
    });

    test("a message over the limit is refused as it is sent, and the socket stays open", async () => {
      const { ask, far } = answering({}, (message, end) => {
        if (message === "still here") end.close(1000);
      });
      const bytes = APP_SOCKET_MESSAGE_BYTES;
      const got = await run("large", { url, bytes }, ask);
      const refused = "PlatformError message_too_large";
      expect(got).toMatchObject({ first: refused, text: refused, said: ["close 1000 "] } as never);
      expect((got as { buffered: number }).buffered).toBeGreaterThan(0);
      expect(far[0]?.heard).toEqual([[0, 0, 0, 0, bytes], "still here"]);
    }, 30_000);

    test("a refused opening is thrown by the opener, and is an error and a close to a package", async () => {
      const ask = () => {
        throw new AppRefusal({ code: "handshake_failed", reason: "status 503", what: "chat", retryable: true });
      };
      const failure = ["PlatformError", "handshake_failed", "status 503", "chat"];
      expect(await run("refused", { url }, ask)).toEqual(failure as never);
      expect(await run("fails", { url }, ask)).toEqual({
        said: ["error handshake_failed", "close 1006 "],
        state: 3,
        wrong: "SyntaxError 12",
      } as never);
      // Thrown on, it is the platform's word and not the app's.
      const answer = await sandbox().call(toolCall("passes", { url }, { code: APP, ask }));
      expect(answer).toMatchObject({ ok: false, error: { code: "handshake_failed", reason: "status 503" } });
    });

    test("packages make their own, with headers as Node takes them and as `ws` does", async () => {
      const { ask, far } = answering({ protocol: "one" });
      const each = [0, "InvalidStateError 11", "one", "close 4321 as you say"];
      expect(await run("packages", { url }, ask)).toEqual({
        forms: [each, each, each, each],
        on: [true],
      } as never);
      expect(far.map(({ request }) => request.headers.get("x-form"))).toEqual(["node", "ws", null, null, null]);
    });

    test("what a listener asks for is asked in the socket's call, and what it throws ends nothing", async () => {
      const { ask } = answering({ onOpen: (end) => end.send("hello") });
      const answer = await sandbox().call(toolCall("context", { url }, { code: APP, ask }));
      expect(answer).toMatchObject({ ok: true, value: "asked" });
      expect(answer.logs.map(({ text }) => text).join()).toContain("mine to read in the log");
    });

    test("a socket is over with its call", async () => {
      const { ask, far } = answering();
      expect(await run("holds", { url, ms: 50 }, ask)).toBe("over" as never);
      expect(await far[0]?.over).toBe("call_ended");
      await far[0]?.closed;
    });

    test("whoever answers hears that a copy was told to stop, and that it was cut off", async () => {
      const { ask, far } = answering();
      const signal = AbortSignal.timeout(300);
      const cut = sandbox().call(toolCall("holds", { url, ms: 20_000 }, { code: APP, ask, kind: "listener", signal }));
      await expect(cut).rejects.toThrow();
      expect(await far[0]?.over).toBe("generation_retired");
      await far[0]?.closed;
    });

    test("what is sent to an app that takes nothing waits, is counted, and comes before the close", async () => {
      const { ask, far } = answering({}, (_message, end) => {
        // By then its code lets go of nothing.
        setTimeout(() => {
          for (let i = 0; i < 20; i++) end.send(new Uint8Array(1_000_000));
          void drained(end).then(() => end.close(1012, "restarting"));
        }, 150);
      });
      const got = run("busy", { url, ms: 1500 }, ask);
      while (!far[0]?.end.waiting) await Bun.sleep(5);
      expect(far[0].end.waiting).toBeGreaterThan(5_000_000);
      expect(await got).toEqual({ count: 21, last: [[0, 0, 0, 0, 1_000_000], "close 1012 restarting"] } as never);
    }, 20_000);
  });
}
