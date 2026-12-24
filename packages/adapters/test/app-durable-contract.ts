/**
 * What a Durable function's body and its Steps get of the runtime (ADR 0405 §1): the same tests hold the fake
 * (`app-build-fake.test.ts`) and the App sandbox's real service (`apps/server/test/app-sandbox/build.test.ts`).
 */
import { describe, expect, test } from "bun:test";
import type { AppAnswer, AppCall, AppProgram, AppSandbox } from "../src/app-sandbox";
import { built, source } from "./app-build-contract";

const APP = `import { defineApp, durable, z } from "@agenteschat/app";
const any = z.any();
const tried = async (calls: Record<string, () => unknown>) => {
  const said: Record<string, string> = {};
  for (const [name, call] of Object.entries(calls))
    said[name] = await Promise.resolve().then(call).then(() => "answered", (error) => error.reason ?? String(error));
  return said;
};
const NEW: Record<string, () => unknown> = {
  "Date.now": () => Date.now(),
  "new Date": () => new Date(),
  "Date": () => Date(),
  "performance.now": () => performance.now(),
  "Temporal.Now": () => (globalThis as any).Temporal.Now.instant(),
  "Math.random": () => Math.random(),
  "crypto.randomUUID": () => crypto.randomUUID(),
  "crypto.getRandomValues": () => crypto.getRandomValues(new Uint8Array(4)),
  setTimeout: () => new Promise<void>((done) => setTimeout(done, 1)),
  fetch: () => fetch("http://platform.invalid/sql", { method: "POST", body: "{}" }),
};
const SAME: Record<string, () => unknown> = {
  "a date of its own": () => new Date("2026-12-23").toISOString(),
  "a digest": () => crypto.subtle.digest("SHA-256", new Uint8Array(1000)),
  "one after another": () => Promise.resolve().then(() => null),
};
export default defineApp({
  name: "One", description: "Durable", language: "en",
  durable: {
    tidies: durable({
      input: any,
      // Its answer goes nowhere but to this test.
      cleanup: (ctx, input): any => tried(NEW).then((calls) => ({ key: ctx.step.key, input, calls })),
    }, async () => { throw new Error("no clean-up runs the body"); }),
    asks: durable({ input: any }, async (step) => {
      const outside = { ...(await tried(NEW)), ...(await tried(SAME)) };
      const inside = await step.do("inside", () => tried(NEW));
      return { outside, inside };
    }),
    says: durable({ input: any }, async (step) => {
      console.log("the body's");
      await step.do("says", () => console.log("the Step's"));
    }),
    many: durable({ input: any }, async (step, n) => {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += await step.do("one", () => 1);
      return sum;
    }),
  },
});
`;

export function durableContract(name: string, sandbox: () => AppSandbox) {
  describe(name, () => {
    let program: Promise<AppProgram> | undefined;
    /** One call, with `records` for its history. Whatever else it asks for is answered with an empty list. */
    const call = async (kind: "body" | "step", fn: string, told: object) => {
      program ??= sandbox()
        .build({ orgId: "org-1", appId: "app-1", files: source({ "index.ts": APP }) })
        .then((answer) => built(answer).program);
      const ready = await program;
      const asked: string[] = [];
      const ask: AppCall["ask"] = (request) => {
        const { pathname } = new URL(request.url);
        asked.push(pathname);
        return Response.json(pathname === "/durable/history" ? { after: null, open: [], execution: "e", ...told } : []);
      };
      const version = { id: "durable-1", appId: "durable-1", orgId: "org-1" };
      const answer: AppAnswer = await sandbox().call({
        version,
        program: () => ready,
        kind,
        name: fn,
        caller: { via: "execution" },
        ask,
      });
      if (!answer.ok) throw new Error(JSON.stringify(answer));
      return { value: answer.value as Record<string, never>, asked, logs: answer.logs };
    };

    test("a body has no clock, no chance, no timer and no network, and its Steps have them all", async () => {
      const op = ["do", "inside", 0];
      const pass = await call("body", "asks", { records: [], input: null });
      expect(pass).toMatchObject({ value: { reached: [{ op }] }, asked: ["/durable/history"] });
      const step = await call("step", "asks", { records: [], input: null, step: { op, key: "k", attempt: 1 } });
      const { result } = step.value as unknown as { result: Record<string, string> };
      expect(new Set(Object.values(result))).toEqual(new Set(["answered"]));
      const last = await call("body", "asks", { records: [{ op, value: result }], input: null });
      const { outside } = (last.value as unknown as { ended: { outside: Record<string, string> } }).ended;
      const same = ["a date of its own", "a digest", "one after another"];
      expect(outside).toEqual({
        ...Object.fromEntries(Object.keys(result).map((name) => [name, "outside_step"])),
        ...Object.fromEntries(same.map((name) => [name, "answered"])),
      });
    }, 120_000);

    test("what a body logs is its pass's, and none of it a Step's that it leads to", async () => {
      const said = async (kind: "body" | "step", told: object) =>
        (await call(kind, "says", { records: [], input: null, ...told })).logs.map(({ text }) => text);
      expect(await said("body", {})).toEqual(["the body's"]);
      const step = { op: ["do", "says", 0], key: "k", attempt: 1 };
      expect(await said("step", { step })).toEqual(["the Step's"]);
    }, 120_000);

    test("a clean-up runs as a Step does, and nothing of the body with it", async () => {
      const step = { op: ["cleanup", "cleanup", 0], key: "k", attempt: 1 };
      const { value, asked } = await call("step", "tidies", { records: [], input: 7, step });
      const { result } = value as unknown as { result: { calls: Record<string, string> } };
      expect(result).toMatchObject({ key: "k", input: 7 });
      expect(new Set(Object.values(result.calls))).toEqual(new Set(["answered"]));
      expect(asked.slice(0, 2)).toEqual(["/durable/history", "/durable/begin"]);
    }, 120_000);

    test("ten thousand Steps that ended are gone through again well within a pass's time", async () => {
      const records = Array.from({ length: 10_000 }, (_, i) => ({ op: ["do", "one", i], value: 1 }));
      const from = performance.now();
      const { value } = await call("body", "many", { records, input: 10_000 });
      expect(value).toEqual({ ended: 10_000 } as never);
      expect(performance.now() - from).toBeLessThan(15_000);
    }, 120_000);
  });
}
