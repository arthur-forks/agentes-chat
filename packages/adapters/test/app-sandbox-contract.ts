/**
 * What the server may count on from an `AppSandbox`, whoever runs the code. The fake runs it in the ordinary suite
 * (`app-sandbox-fake.test.ts`) and the real service in CI's `app-sandbox` job (`apps/server/test/app-sandbox`).
 */
import { describe, expect, test } from "bun:test";
import { APP_STEP_STOP_MS } from "../src/app-guards";
import {
  type AppCall,
  AppRefusal,
  type AppSandbox,
  AppUnanswered,
  appProgram,
  type UsedBatch,
  type UsedKept,
} from "../src/app-sandbox";

/** A small app: a tool per thing the tests ask. */
export const SMALL_APP = `
import https from "node:https";
let served = 0;
const tools = {
  add: ({ a, b }) => a + b,
  count: () => ++served,
  who: (_, caller) => caller,
  nothing: () => {},
  throws: () => { throw new Error("the drawer is stuck"); },
  noJson: () => 10n,
  says: ({ lines }) => { for (const line of lines) console.log(line, { n: 1 }); console.warn("careful"); },
  large: ({ size }) => "x".repeat(size),
  wait: ({ ms }) => new Promise((done) => setTimeout(() => done("waited"), ms)),
  hears: ({ deaf }, _, signal) => new Promise((done) => { const busy = setTimeout(done, 60_000); if (!deaf) signal.addEventListener("abort", () => { clearTimeout(busy); done("told: " + signal.reason); }); }),
  get: async ({ url }) => { const r = await fetch(url); return { status: r.status, text: await r.text(), headers: [...r.headers] }; },
  post: async ({ url, body }) => (await fetch(url, { method: "POST", body, headers: { "x-mine": "yes" } })).text(),
  asNode: ({ url, body }) => new Promise((done, fail) => { const r = https.request(url, { method: "POST", headers: { "x-mine": "yes" } }, (a) => { let text = ""; a.on("data", (some) => { text += some; }); a.on("end", () => done({ status: a.statusCode, theirs: a.headers["x-theirs"], text })); }); r.on("error", fail); r.end(body); }),
  tries: async ({ url }) => { try { await fetch(url); return "went through"; } catch (e) { return { name: e.name, code: e.code, what: e.what, seconds: e.seconds, retryable: e.retryable, message: e.message, cause: e.cause?.code }; } },
  moved: async ({ url }) => { const r = await fetch(url, { redirect: "manual", headers: { authorization: "Bearer mine" } }); return { status: r.status, to: r.headers.get("location") }; },
  head: async ({ url }) => { const r = await fetch(url, { method: "HEAD" }); return { status: r.status, length: r.headers.get("content-length") }; },
  breaks: async ({ url }) => { const r = await fetch(url); try { return { status: r.status, text: await r.text() }; } catch { return { status: r.status, broke: true }; } },
  cookies: async ({ url }) => (await fetch(url)).headers.getSetCookie(),
  nests: ({ depth }) => { let value = 1; for (let i = 0; i < depth; i++) value = [value]; return value; },
  forges: async () => { const { PlatformError } = await import("./runtime.js"); throw new PlatformError({ code: "unreachable", retryable: true }); },
  reads: async ({ url, times }) => { let read = 0; for (let i = 0; i < times; i++) read += (await (await fetch(url)).text()).length; return read; },
  readsOnce: async ({ url }) => [await tools.reads({ url, times: 1 }), await tools.tries({ url })],
  leaves: ({ url }) => { setTimeout(() => fetch(url).catch(() => {}), 50); return "left"; },
};
export default { call: ({ name, input, caller }, { signal }) => tools[name](input, caller, signal) };
`;

let versions = 0;

/** A call of a tool of `code`, a Version of its own unless `version` names one. */
export function toolCall(name: string, input?: unknown, more: Partial<AppCall> & { code?: string } = {}): AppCall {
  const { code = SMALL_APP, ...rest } = more;
  const id = `version-${process.pid}-${++versions}`;
  return {
    version: { id, appId: `app-of-${id}`, orgId: "org-1" },
    program: () => appProgram(code),
    kind: "tool",
    name,
    input,
    caller: { via: "agent", agent: { id: "agent-1", name: "Ada" } },
    ask: () => {
      throw new AppRefusal({ code: "host_not_approved", retryable: false });
    },
    ...rest,
  };
}

/** Everything apps used until now, each batch said to be kept as it is read. */
export async function usedUntilNow(sandbox: AppSandbox, kept: UsedKept | null = null): Promise<UsedBatch> {
  for (let last = kept; ; ) {
    const batch = await sandbox.used(last);
    if (!batch) throw new Error("the App sandbox is gone");
    if (batch.apps.length === 0) return batch;
    last = batch;
  }
}

const until = async (what: () => boolean) => {
  for (let i = 0; i < 300 && !what(); i++) await Bun.sleep(10);
  expect(what()).toBe(true);
};

export function appSandboxContract(name: string, sandbox: () => AppSandbox) {
  const call = (...args: Parameters<typeof toolCall>) => sandbox().call(toolCall(...args));

  describe(name, () => {
    test("a small app answers a call", async () => {
      expect(await call("add", { a: 2, b: 40 })).toEqual({ ok: true, value: 42, logs: [] });
      expect(await call("nothing")).toMatchObject({ ok: true, value: null });
    });

    test("the code reads who is behind the call", async () => {
      const caller = { via: "page", person: { id: "u1", name: "Ana", level: "edit" } } as const;
      expect(await call("who", {}, { caller })).toMatchObject({ value: caller });
    });

    test("a Version's program is read once, and one process answers all its calls", async () => {
      let read = 0;
      const first = toolCall("count");
      const counted = {
        ...first,
        program: () => {
          read++;
          return first.program();
        },
      };
      await sandbox().call(counted);
      const rest = await Promise.all([1, 2, 3].map(() => sandbox().call(counted)));
      expect(rest.map((r) => r.ok && r.value).sort()).toEqual([2, 3, 4]);
      expect(read).toBe(1);
    });

    test("once another Version is live, an old one's calls finish and its next has a new process", async () => {
      const old = toolCall("count").version;
      const live = { ...old, id: `${old.id}-next` };
      for (const version of [old, live]) await call("count", {}, { version });
      const slow = call("wait", { ms: 700 }, { version: old });
      await Bun.sleep(200);
      await sandbox().retire(old.appId, [live.id]);
      expect(await call("count", {}, { version: old })).toMatchObject({ value: 1 });
      expect(await call("count", {}, { version: live })).toMatchObject({ value: 2 });
      expect(await slow).toMatchObject({ ok: true, value: "waited" });
    });

    test("a suspended workspace's processes end at once with their calls, and nobody else's do", async () => {
      const theirs = { orgId: `org-${crypto.randomUUID()}` };
      const [busy, idle] = [toolCall("count").version, toolCall("count").version].map((one) => ({ ...one, ...theirs }));
      const other = toolCall("count").version;
      for (const version of [busy, idle, other]) await call("count", {}, { version });
      const before = await sandbox().status();
      const cut = call("wait", { ms: 20_000 }, { version: busy });
      await Bun.sleep(100);
      const from = performance.now();
      expect(await sandbox().suspend([theirs.orgId])).toBe(true);
      expect(await cut).toEqual({
        ok: false,
        error: { code: "stopping", reason: "suspended", retryable: true },
        logs: [],
      });
      expect(performance.now() - from).toBeLessThan(2000);
      // Nothing of what they held is there any more, and the app was at no fault.
      for (const version of [busy, idle]) expect(await call("count", {}, { version })).toMatchObject({ value: 1 });
      expect(await call("count", {}, { version: other })).toMatchObject({ value: 2 });
      const after = await sandbox().status();
      if (before.state !== "on" || after.state !== "on") throw new Error("it runs no apps");
      expect({ vanished: after.vanished, killed: after.killed }).toEqual({
        vanished: before.vanished,
        killed: before.killed,
      });
    });

    test("the processes of an app that is stopped end at once with their calls, whatever their Version, and no other app's do", async () => {
      const busy = toolCall("count").version;
      const [idle, other] = [
        { ...busy, id: `${busy.id}-next` },
        { ...toolCall("count").version, orgId: busy.orgId },
      ];
      for (const version of [busy, idle, other]) await call("count", {}, { version });
      const cut = call("wait", { ms: 20_000 }, { version: busy });
      await Bun.sleep(100);
      const from = performance.now();
      expect(await sandbox().endApp(busy.appId)).toBe(true);
      expect(await cut).toMatchObject({ ok: false, error: { code: "stopping", reason: "suspended" } });
      expect(performance.now() - from).toBeLessThan(2000);
      for (const version of [busy, idle]) expect(await call("count", {}, { version })).toMatchObject({ value: 1 });
      expect(await call("count", {}, { version: other })).toMatchObject({ value: 2 });
    });

    test("what apps used comes in batches, each the same until it is kept, and nothing of it comes twice", async () => {
      const [one, other] = [toolCall("count").version, toolCall("count").version];
      const kept = await usedUntilNow(sandbox());
      await call("count", {}, { version: one });
      const first = await sandbox().used(kept);
      expect(first).toMatchObject({ boot: kept.boot, batch: kept.batch + 1 });
      expect(first?.apps.find(({ appId }) => appId === one.appId)).toMatchObject({
        orgId: "org-1",
        starts: 1,
        kills: {},
      });
      await call("count", {}, { version: other });
      // Whoever asks and hasn't kept it gets the same, whatever came since.
      for (const said of [null, kept, { boot: "another start of it", batch: 1000 }])
        expect(await sandbox().used(said)).toEqual(first);
      const second = await sandbox().used(first);
      expect(second?.batch).toBe(kept.batch + 2);
      expect(second?.apps.find(({ appId }) => appId === other.appId)).toMatchObject({ starts: 1 });
      expect(second?.apps.find(({ appId }) => appId === one.appId)?.starts ?? 0).toBe(0);
      // A server that is late says again what another said already.
      expect(await sandbox().used(first)).toEqual(second);
    });

    test("a suspension ends a process that is only starting too", async () => {
      const started = toolCall("count");
      const version = { ...started.version, orgId: `org-${crypto.randomUUID()}` };
      const reads = Promise.withResolvers<void>();
      const goesOn = Promise.withResolvers<void>();
      const program = async () => {
        reads.resolve();
        await goesOn.promise;
        return started.program();
      };
      const starting = call("count", {}, { version, program });
      await reads.promise;
      await sandbox().suspend([version.orgId]);
      goesOn.resolve();
      expect(await starting).toMatchObject({ ok: false, error: { code: "stopping", reason: "suspended" } });
      expect(await call("count", {}, { version })).toMatchObject({ value: 1 });
    });

    test("two Versions share nothing they keep in memory", async () => {
      expect(await call("count")).toMatchObject({ value: 1 });
      expect(await call("count")).toMatchObject({ value: 1 });
    });

    test("what the code throws is the app's own failure, told only in its log", async () => {
      const answer = await call("throws");
      expect(answer).toMatchObject({ ok: false, error: { code: "failed", retryable: false } });
      expect(JSON.stringify(answer.ok || answer.error)).not.toContain("drawer");
      expect(answer.logs.map((l) => l.text).join()).toContain("the drawer is stuck");
      expect(await call("noJson")).toMatchObject({ ok: false, error: { code: "failed" } });
    });

    test("code that doesn't load fails, and the next Version is another matter", async () => {
      expect(await call("add", {}, { code: "export default {" })).toMatchObject({
        ok: false,
        error: { code: "failed", reason: "did_not_load", retryable: false },
      });
      expect(await call("add", { a: 1, b: 1 })).toMatchObject({ value: 2 });
    });

    test("what the code writes to the console is the call's log, each call's its own", async () => {
      const version = toolCall("says").version;
      const [one, two] = await Promise.all([
        call("says", { lines: ["one"] }, { version }),
        call("says", { lines: ["two"] }, { version }),
      ]);
      expect(one.logs.map(({ level, text }) => [level, text])).toEqual([
        ["info", "one { n: 1 }"],
        ["warn", "careful"],
      ]);
      expect(two.logs[0]?.text).toBe("two { n: 1 }");
    });

    test("a log past its limit is cut, and says so", async () => {
      const line = "y".repeat(1000);
      const { logs } = await call("says", { lines: Array.from({ length: 200 }, () => line) });
      expect(logs.length).toBeLessThan(70);
      expect(logs.at(-1)?.text).toContain("dropped");
    });

    test("an input or an answer over its limit is refused by its code", async () => {
      const large = { size: 300 * 1024 };
      expect(await call("add", { a: "x".repeat(2 ** 20) })).toMatchObject({ error: { code: "message_too_large" } });
      expect(await call("large", { size: 2 ** 20 + 1 })).toMatchObject({ error: { code: "answer_too_large" } });
      expect(await call("large", { size: 20 * 2 ** 20 })).toMatchObject({ error: { code: "answer_too_large" } });
      expect(await call("large", large)).toMatchObject({ ok: true });
      expect(await call("large", large, { kind: "read" })).toMatchObject({ error: { code: "answer_too_large" } });
    });

    test("an answer nested past its limit is refused by its code", async () => {
      expect(await call("nests", { depth: 90 })).toMatchObject({ ok: true });
      const refused = { ok: false, error: { code: "answer_too_large", reason: "depth" } };
      expect(await call("nests", { depth: 200 })).toMatchObject(refused);
    });

    test("an app that throws a failure of the platform's, with none behind it, has failed itself", async () => {
      expect(await call("forges")).toMatchObject({ ok: false, error: { code: "failed", retryable: false } });
    });

    test("a call past its time stops alone", async () => {
      const version = toolCall("wait").version;
      const slow = call("wait", { ms: 20_000 }, { version, timeoutMs: 400 });
      const beside = call("wait", { ms: 800 }, { version });
      expect(await slow).toMatchObject({ ok: false, error: { code: "timed_out", retryable: true } });
      expect(await beside).toMatchObject({ ok: true, value: "waited" });
    });

    test("a call given up throws the reason, and the app goes on", async () => {
      const version = toolCall("wait").version;
      const giveUp = new AbortController();
      const slow = call("wait", { ms: 20_000 }, { version, signal: giveUp.signal });
      setTimeout(() => giveUp.abort(new Error("the person left")), 200);
      await expect(slow).rejects.toThrow("the person left");
      expect(await call("add", { a: 1, b: 2 }, { version })).toMatchObject({ value: 3 });
    });

    test("a call told to stop may still answer, and one that doesn't listen is cut off after its grace", async () => {
      const version = toolCall("hears").version;
      const stop = new AbortController();
      const hears = call("hears", {}, { version, stop: stop.signal });
      const deaf = call("hears", { deaf: true }, { version, stop: stop.signal });
      const beside = call("wait", { ms: APP_STEP_STOP_MS + 1500 }, { version });
      await Bun.sleep(500);
      const from = performance.now();
      stop.abort();
      expect(await hears).toMatchObject({ ok: true, value: "told: cancelled" });
      expect(performance.now() - from).toBeLessThan(APP_STEP_STOP_MS / 2);
      expect(await deaf).toMatchObject({
        ok: false,
        error: { code: "stopping", reason: "cancelled", retryable: true },
      });
      const took = performance.now() - from;
      expect(took).toBeGreaterThan(APP_STEP_STOP_MS - 100);
      expect(took).toBeLessThan(APP_STEP_STOP_MS + 1500);
      expect(await beside).toMatchObject({ value: "waited" });
    }, 30_000);

    test("a call given up while its app starts leaves the start to those who wait for it too", async () => {
      const { version, program } = toolCall("add");
      const giveUp = new AbortController();
      const slowly = () => Bun.sleep(300).then(program);
      const first = call("add", { a: 1, b: 1 }, { version, program: slowly, signal: giveUp.signal });
      await Bun.sleep(50);
      const second = call("add", { a: 1, b: 2 }, { version, program: slowly });
      setTimeout(() => giveUp.abort(new Error("the person left")), 100);
      await expect(first).rejects.toThrow("the person left");
      expect(await second).toMatchObject({ value: 3 });
    });

    test("a fetch reaches the server whole, and its answer reaches the code", async () => {
      const seen: unknown[] = [];
      const ask = async (r: Request) => {
        const internal = [...r.headers.keys()].filter((h) => h.startsWith("x-agentes"));
        seen.push([r.method, r.url, r.headers.get("x-mine"), await r.text(), internal]);
        return new Response("kept", { status: 201, headers: { "x-theirs": "1", "x-agentes-refused": '{"code":"x"}' } });
      };
      const url = "https://api.example.com/v1/orders?page=2";
      expect(await call("post", { url, body: "héllo" }, { ask })).toMatchObject({ value: "kept" });
      expect(await call("get", { url }, { ask })).toMatchObject({ value: { status: 201, text: "kept" } });
      const asNode = await call("asNode", { url, body: "héllo" }, { ask });
      expect(asNode).toMatchObject({ value: { status: 201, theirs: "1", text: "kept" } });
      expect(seen).toEqual([
        ["POST", url, "yes", "héllo", []],
        ["GET", url, null, "", []],
        ["POST", url, "yes", "héllo", []],
      ]);
    });

    test("a refused fetch throws the platform's error in the code", async () => {
      // What was refused may be in any language.
      const refusal = { code: "rate_limited", what: "ação — 例え", seconds: 7, retryable: false };
      const ask = () => {
        throw new AppRefusal(refusal);
      };
      const url = "https://example.com/";
      expect(await call("tries", { url }, { ask })).toMatchObject({ value: { name: "PlatformError", ...refusal } });
      // Let go by the code, it is the call's own answer under the same code.
      expect(await call("get", { url }, { ask })).toMatchObject({ ok: false, error: refusal });
    });

    test("a redirect is the code's to follow, and each hop is asked for by itself", async () => {
      const seen: unknown[] = [];
      const ask = (r: Request) => {
        seen.push([r.url, r.headers.get("authorization")]);
        if (r.url.includes("other.example.com")) throw new AppRefusal({ code: "host_not_approved", retryable: false });
        const to = r.url.endsWith("/a") ? "/b" : r.url.endsWith("/b") ? "https://other.example.com/c" : null;
        return to ? new Response(null, { status: 302, headers: { location: to } }) : new Response("there");
      };
      const url = "https://example.com/a";
      expect(await call("tries", { url }, { ask })).toMatchObject({ value: { code: "host_not_approved" } });
      expect(seen).toEqual([
        [url, null],
        ["https://example.com/b", null],
        ["https://other.example.com/c", null],
      ]);
      expect(await call("moved", { url }, { ask })).toMatchObject({ value: { status: 302, to: "/b" } });
      expect(seen.at(-1)).toEqual([url, "Bearer mine"]);
      expect(seen).toHaveLength(4);
    });

    test("a service that gives no answer fails the fetch as in Node, and one that breaks off fails as it is read", async () => {
      const url = "https://example.com/";
      const ask = () => {
        throw new AppUnanswered("ECONNREFUSED");
      };
      expect(await call("tries", { url }, { ask })).toMatchObject({
        value: { name: "TypeError", message: "fetch failed", cause: "ECONNREFUSED" },
      });
      // Let go by the code, it is the code's own failure.
      expect(await call("get", { url }, { ask })).toMatchObject({ ok: false, error: { code: "failed" } });
      // No service says it in our name.
      const theirs = () => new Response("fine", { headers: { "x-agentes-unanswered": "ECONNREFUSED" } });
      expect(await call("get", { url }, { ask: theirs })).toMatchObject({ value: { text: "fine" } });

      const breaks = () => {
        let sent = false;
        const pull = async (stream: ReadableStreamDefaultController) => {
          if (sent) return stream.error(new Error("the service is gone"));
          sent = true;
          stream.enqueue(new Uint8Array(1000));
          await Bun.sleep(50);
        };
        return new Response(new ReadableStream({ pull }));
      };
      expect(await call("breaks", { url }, { ask: breaks })).toMatchObject({ value: { status: 200, broke: true } });
    });

    test("an answer comes as the service sent it: packed, with its cookies, or as its head alone", async () => {
      const url = "https://example.com/";
      const packed = () => new Response(Bun.gzipSync("plenty"), { headers: { "content-encoding": "gzip" } });
      expect(await call("get", { url }, { ask: packed })).toMatchObject({ value: { text: "plenty" } });
      const cookies = new Headers([
        ["set-cookie", "a=1; Path=/"],
        ["set-cookie", "b=2"],
      ]);
      const ask = () => new Response("ok", { headers: cookies });
      expect(await call("cookies", { url }, { ask })).toMatchObject({ value: ["a=1; Path=/", "b=2"] });
      const head = () => new Response(null, { headers: { "content-length": "12345" } });
      expect(await call("head", { url }, { ask: head })).toMatchObject({ value: { status: 200, length: "12345" } });
    });

    test("requests of calls side by side reach each call's own server side", async () => {
      const version = toolCall("get").version;
      const url = "https://example.com/";
      const answers = await Promise.all(
        ["a", "b", "c"].map((who) => call("get", { url }, { version, ask: () => new Response(who) })),
      );
      expect(answers.map((a) => a.ok && (a.value as { text: string }).text)).toEqual(["a", "b", "c"]);
    });

    test("what a call still has open is cut when the call is over", async () => {
      let cut = false;
      const ask = (r: Request) => {
        r.signal.addEventListener("abort", () => (cut = true));
        return new Promise<Response>(() => {});
      };
      await call("get", { url: "https://example.com/" }, { ask, timeoutMs: 400 });
      await until(() => cut);
    });

    const URL_ASKED = "https://example.com/";
    /**
     * Calls of one Version that have each asked `asks` times and wait there, until `answer` gives them what they wait for.
     */
    const waiting = async (
      count: number,
      more: Partial<Pick<AppCall, "version" | "kind">> & {
        tool?: string;
        input?: object;
        asks?: number;
        answerWith?: AppCall["ask"];
      } = {},
    ) => {
      const { tool = "get", input = {}, asks = 1, answerWith = () => new Response("ok") } = more;
      const { version = toolCall(tool).version, kind = "tool" } = more;
      const given = Promise.withResolvers<void>();
      let waits = 0;
      const calls = Array.from({ length: count }, () => {
        let asked = 0;
        const ask: AppCall["ask"] = async (request, whole) => {
          if (++asked === asks) {
            waits++;
            await given.promise;
          }
          return answerWith(request, whole);
        };
        return call(tool, { url: URL_ASKED, ...input }, { kind, version, ask });
      });
      await until(() => waits === count);
      return { version, calls, answer: () => given.resolve() };
    };
    const small = (more: Partial<AppCall>) => call("add", { a: 1, b: 1 }, more);
    const limitReached = (what: string) => ({
      ok: false,
      error: { code: "limit_reached", what, retryable: true },
    });

    test("past 100 calls in flight the app's next one is refused at once, and a Listener's counts for none", async () => {
      const listener = await waiting(1, { kind: "listener" });
      const { version } = listener;
      const { calls, answer } = await waiting(100, { version });
      expect(await small({ version })).toMatchObject(limitReached("calls_in_flight"));
      expect(await small({ version, kind: "listener" })).toMatchObject({ value: 2 });
      // Another Version of the same app has no hundred of its own, and another app does.
      const next = { ...version, id: `${version.id}-next` };
      expect(await small({ version: next })).toMatchObject(limitReached("calls_in_flight"));
      expect(await small({})).toMatchObject({ value: 2 });
      answer();
      listener.answer();
      expect((await Promise.all([...calls, ...listener.calls])).filter(({ ok }) => !ok)).toEqual([]);
      expect(await small({ version })).toMatchObject({ value: 2 });
    });

    test("past 25 MiB of inputs in flight the app's next call is refused, however small", async () => {
      const { version, calls, answer } = await waiting(26, { input: { more: "x".repeat(2 ** 20 - 1000) } });
      expect(await small({ version })).toMatchObject(limitReached("bytes_in_flight"));
      answer();
      await Promise.all(calls);
      expect(await small({ version })).toMatchObject({ value: 2 });
    });

    test("an answer handed whole counts while its call runs, and past 25 MiB the next is refused in the code", async () => {
      const text = "x".repeat(6 * 2 ** 20);
      const answerWith: AppCall["ask"] = (_, whole) => whole(async () => text);
      // Each of the five has read one and asks for its second.
      const { version, calls, answer } = await waiting(5, { tool: "readsOnce", asks: 2, answerWith });
      expect(await small({ version })).toMatchObject(limitReached("bytes_in_flight"));
      const input = { url: URL_ASKED, times: 1 };
      const listener = call("reads", input, { version, kind: "listener", ask: answerWith });
      expect(await listener).toMatchObject({ value: text.length });
      answer();
      const refusal = { name: "PlatformError", ...limitReached("bytes_in_flight").error };
      expect((await Promise.all(calls))[0]).toMatchObject({ value: [text.length, refusal] });
      expect(await small({ version })).toMatchObject({ value: 2 });
    });

    test("one call counts for its largest answer, not for all it reads, and a stream for nothing", async () => {
      const text = "x".repeat(6 * 2 ** 20);
      const ask: AppCall["ask"] = (_, whole) => whole(async () => text);
      const input = { url: URL_ASKED, times: 10 };
      expect(await call("reads", input, { ask })).toMatchObject({ value: 10 * text.length });

      const answerWith = () => new Response(text);
      const { version, calls, answer } = await waiting(5, { tool: "readsOnce", asks: 2, answerWith });
      expect(await small({ version })).toMatchObject({ value: 2 });
      answer();
      await Promise.all(calls);
    });

    test("work left after its call asks for nothing", async () => {
      let asked = 0;
      const ask = () => new Response(String(++asked));
      expect(await call("leaves", { url: "https://example.com/" }, { ask })).toMatchObject({ value: "left" });
      await Bun.sleep(300);
      expect(asked).toBe(0);
    });
  });
}
