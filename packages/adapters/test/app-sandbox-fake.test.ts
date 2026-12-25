import { afterAll, expect, test } from "bun:test";
import { createFakeAppSandbox } from "../src/app-sandbox-fake";
import { appSandboxContract, toolCall, usedUntilNow } from "./app-sandbox-contract";
import { appSocketContract } from "./app-socket-contract";

const fake = createFakeAppSandbox();
afterAll(() => fake.close());

appSandboxContract("the fake App sandbox", () => fake);
appSocketContract("the sockets of the fake App sandbox", () => fake);

test("down, a call answers unreachable, those in flight too, and it works again once up", async () => {
  const inFlight = fake.call(toolCall("wait", { ms: 20_000 }));
  await Bun.sleep(100);
  fake.down();
  expect(await inFlight).toMatchObject({ ok: false, error: { code: "unreachable", retryable: true } });
  expect(await fake.call(toolCall("count"))).toMatchObject({ ok: false, error: { code: "unreachable" } });
  expect(await fake.status()).toEqual({ state: "unreachable" });
  fake.up();
  expect(await fake.call(toolCall("count"))).toMatchObject({ ok: true, value: 1 });
});

test("another start of it counts anew: under another name, from its first batch", async () => {
  const { appId, orgId } = toolCall("count").version;
  const before = await usedUntilNow(fake);
  fake.compute({ appId, orgId }, 1500.4, 9_000);
  fake.compute({ appId, orgId }, 0.7, 4_000);
  expect(await fake.used(before)).toMatchObject({
    apps: [{ appId, orgId, cpuMs: 1501, starts: 0, kills: {}, memoryBytes: 9_000 }],
  });
  fake.down();
  expect(await fake.used(before)).toBeNull();
  fake.up();
  fake.compute({ appId, orgId }, 20);
  const after = await fake.used(before);
  expect(after).toMatchObject({ batch: 1, apps: [{ appId, cpuMs: 20 }] });
  expect(after?.boot).not.toBe(before.boot);
});
