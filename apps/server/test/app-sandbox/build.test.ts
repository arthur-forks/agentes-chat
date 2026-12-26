/**
 * Builds on the App sandbox's real service (ADR 0402 §11, ADR 0403 §7): the same tests the fake passes, what code that
 * runs inside a build finds there, and a build's memory: what it may hold, and how it waits for it.
 *
 * Only `scripts/app-sandbox-test.sh build 2g` runs it (APP_SANDBOX_LIMITS): it needs the service, on Linux. There a build
 * waits 8 s for its memory, and not 5 minutes.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { type AppBuildAnswer, type AppSandbox, createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import {
  APP,
  appBuildContract,
  built,
  PACKAGES,
  refused,
  source,
} from "../../../../packages/adapters/test/app-build-contract";
import { durableContract } from "../../../../packages/adapters/test/app-durable-contract";
import { toolCall } from "../../../../packages/adapters/test/app-sandbox-contract";
import { npmRegistry } from "../../../../packages/adapters/test/npm-registry";
import { SEEN_PORT, type Seen } from "./limits-service";

const url = process.env.APP_SANDBOX_LIMITS ? (process.env.APP_SANDBOX_TEST_URL as string) : undefined;
const registry = url ? await npmRegistry(PACKAGES) : null;
let made: AppSandbox | undefined;
const sandbox = () => (made ??= createAppSandbox({ url: url as string, npmRegistry: registry?.url }));
afterAll(async () => {
  await made?.close();
  await registry?.stop();
});

const beside = (path: string) => fetch(new URL(path, `http://app-sandbox:${SEEN_PORT}`));
const seen = async () => (await (await beside("/seen")).json()) as Seen;
const build = (files: Record<string, string>, orgId = "org-1") =>
  sandbox().build({ orgId, appId: "app-1", files: source(files) });
/** An app whose build runs `code`, the body of a macro, and declares what it gave as its description. */
const during = (code: string) => ({
  "index.ts": `import { defineApp } from "@agenteschat/app";\nimport { tried } from "./macro" with { type: "macro" };\nexport default defineApp({ name: "One", description: await tried(), language: "en" });\n`,
  "macro.ts": `// biome-ignore lint: a stand-in\nexport async function tried(): Promise<string> { ${code} }\n`,
});
const said = (answer: AppBuildAnswer) => built(answer).declaration.description;

if (url) {
  appBuildContract("the App sandbox's builds", sandbox);
  durableContract("a Durable function in the App sandbox", sandbox);
}

describe.skipIf(!url)("code that runs inside a build", () => {
  test("reads, writes, starts and reaches nothing but the app's own source", async () => {
    const attempts = {
      environ: `readFileSync("/proc/1/environ")`,
      own: `readFileSync("/proc/self/environ")`,
      passwd: `readFileSync("/etc/passwd")`,
      server: `readFileSync("/app/apps/server/package.json")`,
      builds: `readdirSync("/builds")`,
      apps: `readdirSync("/tmp/agentes-apps")`,
      write: `writeFileSync("planted.ts", "x")`,
      writeSource: `writeFileSync("source/index.ts", "x")`,
      writeTmp: `writeFileSync("/tmp/planted", "x")`,
      start: `execFileSync(process.execPath, ["--version"])`,
      server_: `await fetch("http://agentes:3000/")`,
      supervisor: `await fetch("http://127.0.0.1:3200/status")`,
      address: `await fetch("http://1.1.1.1/")`,
      there: `readFileSync("source/index.ts", "utf8").length`,
    };
    const tried = Object.entries(attempts).map(([name, code]) => `try { ${code}; worked.push("${name}"); } catch {}`);
    const macro = `const { readFileSync, readdirSync, writeFileSync } = await import("node:fs"); const { execFileSync } = await import("node:child_process"); const worked: string[] = []; ${tried.join("\n")} return worked.join();`;
    expect(said(await build(during(macro)))).toBe("there");
  });

  test("holds no more than a build may: it is ended, the limit is named, and no app is", async () => {
    const app = toolCall("count");
    expect(await sandbox().call(app)).toMatchObject({ value: 1 });
    const { kernelKills } = await seen();
    const full = `const all: Uint8Array[] = []; for (;;) { all.push(new Uint8Array(20 * 2 ** 20).fill(1)); await new Promise((done) => setTimeout(done, 15)); }`;
    const { kinds, text } = refused(await build(during(full)));
    expect(kinds).toEqual(["memory"]);
    expect(text).toMatch(/^The bundler needed more memory than the \d{3,4} MB there was for it/);
    expect(await seen()).toMatchObject({ kernelKills, builds: [] });
    expect(await sandbox().call(app)).toMatchObject({ value: 2 });
  });
});

describe.skipIf(!url)("a build's time", () => {
  test("is 120 seconds, and past them it is ended and says so", async () => {
    const answer = await build(during(`await new Promise(() => setInterval(() => {}, 1000)); return "";`), "org-4");
    expect(refused(answer)).toEqual({ kinds: ["time"], text: "The build took longer than 120 seconds." });
    expect((await seen()).builds).toEqual([]);
  }, 150_000);
});

describe.skipIf(!url)("a build's turn", () => {
  const slow = (ms: number) => during(`await new Promise((done) => setTimeout(done, ${ms})); return "slept";`);

  test("a workspace's builds go one after the other, and another's beside them", async () => {
    const order: string[] = [];
    const named = (name: string, orgId: string, ms: number) =>
      build(slow(ms), orgId).then((answer) => order.push(name) && said(answer));
    const first = named("first", "org-1", 1500);
    await Bun.sleep(300);
    await Promise.all([first, named("second", "org-1", 0), named("other", "org-2", 0)]);
    expect(order).toEqual(["other", "first", "second"]);
  });

  const byPlatform = (files: Record<string, string>) =>
    sandbox().build({ orgId: "org-2", appId: "app-2", byPlatform: true, files: source(files) });

  test("one that the platform began waits until no person's is left, also of those that come after it", async () => {
    const order: string[] = [];
    const first = build(slow(2000)).then(() => order.push("a person's"));
    await Bun.sleep(300);
    const itself = byPlatform(APP).then((answer) => order.push("the platform's") && built(answer));
    await Bun.sleep(300);
    await Promise.all([first, itself, build(APP, "org-2").then(() => order.push("a later person's"))]);
    expect(order).toEqual(["a later person's", "a person's", "the platform's"]);
  });

  test("it waits for memory and starts once there is some, and gives up when none comes", async () => {
    // Two stand-ins hold all the builds there may be at once.
    await beside("/build?mb=10");
    const held = await beside("/build?mb=10");
    expect(await held.text()).toBe("building");
    const startedAt = performance.now();
    expect(await build(APP)).toEqual({
      ok: false,
      error: { code: "unreachable", reason: "server_memory", retryable: true },
    });
    expect(performance.now() - startedAt).toBeGreaterThan(7500);
    // First in line, the platform's makes way for a person's of the same workspace.
    const order: string[] = [];
    const itself = byPlatform(APP).then((answer) => order.push("the platform's") && built(answer));
    await Bun.sleep(300);
    const waiting = build(APP, "org-2").then((answer) => order.push("a person's") && built(answer));
    await Bun.sleep(700);
    await beside("/build/end");
    await Promise.all([itself, waiting]);
    expect(order).toEqual(["a person's", "the platform's"]);
  });

  test("whoever gives a build up leaves none behind", async () => {
    const signal = AbortSignal.timeout(1000);
    expect(sandbox().build({ orgId: "org-3", appId: "app-1", files: source(slow(20_000)), signal })).rejects.toThrow(
      "timed out",
    );
    await Bun.sleep(1500);
    const { builds, processes } = await seen();
    expect(builds).toEqual([]);
    // The two that serve, the stand-in for a build, and apps' own.
    expect(processes.filter((name) => !/^(docker-init|tini|bun|workerd) [SR]/.test(name))).toEqual([]);
    expect(await build(APP, "org-3")).toMatchObject({ ok: true });
  });
});
