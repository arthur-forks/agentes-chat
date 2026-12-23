/**
 * What the server may count on from an `AppSandbox`, whoever runs the code. The fake runs it in the ordinary suite
 * (`app-sandbox-fake.test.ts`) and the real service in CI's `app-sandbox` job (`apps/server/test/app-sandbox`).
 */
import { describe, expect, test } from "bun:test";
import { type AppCall, AppRefusal, type AppSandbox, appProgram } from "../src/app-sandbox";

/** A small app: a tool per thing the tests ask. */
export const SMALL_APP = `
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
  get: async ({ url }) => { const r = await fetch(url); return { status: r.status, text: await r.text(), headers: [...r.headers] }; },
  post: async ({ url, body }) => (await fetch(url, { method: "POST", body, headers: { "x-mine": "yes" } })).text(),
  tries: async ({ url }) => { try { await fetch(url); return "went through"; } catch (e) { return { name: e.name, code: e.code, what: e.what, retryable: e.retryable }; } },
  nests: ({ depth }) => { let value = 1; for (let i = 0; i < depth; i++) value = [value]; return value; },
  forges: async () => { const { PlatformError } = await import("./runtime.js"); throw new PlatformError({ code: "unreachable", retryable: true }); },
  leaves: ({ url }) => { setTimeout(() => fetch(url).catch(() => {}), 50); return "left"; },
};
export default { call: ({ name, input, caller }) => tools[name](input, caller) };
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
      expect(seen).toEqual([
        ["POST", url, "yes", "héllo", []],
        ["GET", url, null, "", []],
      ]);
    });

    test("a refused fetch throws the platform's error in the code", async () => {
      const refusal = { code: "host_not_approved", what: "example.com", retryable: false };
      const ask = () => {
        throw new AppRefusal(refusal);
      };
      const url = "https://example.com/";
      expect(await call("tries", { url }, { ask })).toMatchObject({ value: { name: "PlatformError", ...refusal } });
      // Let go by the code, it is the call's own answer under the same code.
      expect(await call("get", { url }, { ask })).toMatchObject({ ok: false, error: refusal });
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

    test("work left after its call asks for nothing", async () => {
      let asked = 0;
      const ask = () => new Response(String(++asked));
      expect(await call("leaves", { url: "https://example.com/" }, { ask })).toMatchObject({ value: "left" });
      await Bun.sleep(300);
      expect(asked).toBe(0);
    });
  });
}
