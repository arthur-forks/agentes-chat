/**
 * Programs as each protocol number built them, run against today's server (ADR 0403 §10): what an app that nobody built
 * again was promised. One that fails here is an app in use that stopped working: keep what the number had, and give what
 * is new a number of its own (`APP_PROTOCOLS`, `packages/engine/test/programs/write.ts`).
 */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APP_PROTOCOLS } from "@agenteschat/adapters/app-guards";
import { PROTOCOL } from "@agenteschat/app/serve";
import { executionsSandbox } from "./executions-app";
import { CALLED, CODES, HEARD, PROGRAM_APP, STOPS } from "./programs/app";
import { answered, by, outsideService, type TestedApp, testedApp } from "./tested-app";

setDefaultTimeout(60_000);

const programOf = (number: number) => {
  try {
    return readFileSync(join(import.meta.dir, "programs", `${number}.program.txt`), "utf8");
  } catch {
    throw new Error(`There is no program of number ${number}: bun packages/engine/test/programs/write.ts keeps it.`);
  }
};
/** What the code of a call got, by its name in `CODES`. */
const GOT: Record<keyof typeof CODES, unknown> = {
  data: { gave: ["one", "two"] },
  files: { gave: ["words", [["out/a.txt", 5]], null] },
  account: { gave: [200, { paid: true }, false] },
  many: { gave: ["north"] },
  channel: { gave: ["string", ["The month is closed now"]] },
  folder: { gave: 0 },
  makes: { gave: "string" },
  notice: {},
  webhook: { gave: "string" },
  refused: { name: "PlatformError", code: "host_not_approved" },
  own: { name: "AppError", code: "closed", message: "The month is closed" },
};

test("the newest number the platform serves is the one it builds for", () => {
  expect(APP_PROTOCOLS.at(-1)).toBe(PROTOCOL);
});

describe.each([...APP_PROTOCOLS])("a program of number %i", (number) => {
  const real = executionsSandbox();
  const service = outsideService();
  const program = programOf(number);
  const sandbox: typeof real = {
    ...real,
    build: async (asked) => {
      const answer = await real.build(asked);
      if (!answer.ok) return answer;
      const { modules, ...rest } = answer.built.program;
      const kept = { ...rest, modules: { ...modules, "app.js": program } };
      return { ...answer, built: { ...answer.built, program: kept } };
    },
  };
  let t: TestedApp;
  beforeEach(async () => {
    t = await testedApp(sandbox, { outside: service.outside }, PROGRAM_APP);
  });
  afterEach(() => t.close());
  afterAll(async () => {
    await real.close();
    await service.stop();
  });

  test("gets from the server what it was promised", async () => {
    const got: Record<string, unknown> = {};
    for (const [name, text] of Object.entries(CODES)) got[name] = answered(await t.act(text));
    expect(got).toMatchObject(GOT);
    // The code holds what stands for a key, and the service gets the key.
    expect(service.seen.at(-1)?.key).toBe("the key of shop");
  });

  test("is started by a schedule, a webhook and a message, and works on through its Steps", async () => {
    await t.next(PROGRAM_APP.replace("// ", "// Another: "));
    await t.test({ run: "schedule", name: "nightly", firing: { slot: "2027-01-05T09:00:00.000Z", missed: 0 } });
    const call = { method: "POST", path: "/orders", headers: { "x-kind": "paid" }, body: CALLED };
    await t.test({ run: "webhook", name: "hook", call });
    await t.test({ run: "message", name: "desk", message: { text: HEARD } });
    const start = async (name: string, input: unknown) =>
      answered(await t.test({ run: "tool", name: "start", input: { name, input } })).id as string;
    const ids = [await start("steps", by(CODES.data, {})), await start("sleeps", {}), await start("waits", {})];
    await t.l.settle();
    await t.test({ run: "execution", name: ids[1], act: "wake" });
    await t.test({ run: "execution", name: ids[2], act: "answer", event: { name: "answer", payload: 1 } });
    await t.l.settle();
    expect(await t.l.states(ids)).toEqual(["done", "done", "done"]);
    expect(answered(await t.test({ run: "tool", name: "notes" }))).toEqual([
      'fired {"slot":"2027-01-05T09:00:00.000Z","missed":0}',
      "POST /orders paid",
      `${t.f.owner.name} in desk`,
      ...["one", "two", "slept"],
    ]);
  });

  test("keeps a Listener up, and is told to stop it", async () => {
    await t.l.tick();
    await t.l.until(async () => (await t.l.rows())[0]?.upAt != null);
    expect(answered(await t.act(STOPS))).toEqual({});
    await t.l.tick();
    await t.l.until(async () => (await t.l.rows())[0]?.holder === null);
  });
});
