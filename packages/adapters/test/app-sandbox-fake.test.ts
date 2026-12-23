import { afterAll, expect, test } from "bun:test";
import { createFakeAppSandbox } from "../src/app-sandbox-fake";
import { appSandboxContract, toolCall } from "./app-sandbox-contract";

const fake = createFakeAppSandbox();
afterAll(() => fake.close());

appSandboxContract("the fake App sandbox", () => fake);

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
