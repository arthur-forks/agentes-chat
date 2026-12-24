import { afterAll, expect, test } from "bun:test";
import { createFakeAppSandbox } from "../src/app-sandbox-fake";
import { APP, appBuildContract, PACKAGES, refused, running, source } from "./app-build-contract";
import { durableContract } from "./app-durable-contract";
import { listenerContract } from "./app-listener-contract";
import { npmRegistry } from "./npm-registry";

const registry = await npmRegistry(PACKAGES);
const fake = createFakeAppSandbox({ npmRegistry: registry.url });
afterAll(async () => {
  await fake.close();
  await registry.stop();
});

appBuildContract("the fake App sandbox's builds", () => fake);
durableContract("a Durable function in the fake App sandbox", () => fake);
listenerContract("a Listener in the fake App sandbox", () => fake);

test("with no registry, an app that brings packages is told so, and any other is built", async () => {
  const without = createFakeAppSandbox();
  const packageJson = JSON.stringify({ dependencies: { left: "1.0.0" } });
  const files = source({ "index.ts": running(""), "package.json": packageJson });
  expect(refused(await without.build({ orgId: "org-1", appId: "app-1", files })).text).toContain(
    "takes no npm packages",
  );
  expect(await without.build({ orgId: "org-1", appId: "app-1", files: source(APP) })).toMatchObject({ ok: true });
  await without.close();
});

test("down, or with no memory for it, no build is made and the source isn't blamed", async () => {
  const build = () => fake.build({ orgId: "org-1", appId: "app-1", files: source(APP) });
  fake.noMemoryForBuilds(true);
  expect(await build()).toEqual({
    ok: false,
    error: { code: "unreachable", reason: "server_memory", retryable: true },
  });
  fake.noMemoryForBuilds(false);
  fake.down();
  expect(await build()).toMatchObject({ ok: false, error: { code: "unreachable", retryable: true } });
  fake.up();
});
