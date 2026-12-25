/**
 * An account the app signs in to by itself (ADR 0408 §8, ADR 0407 §9): a person pairs a phone on the app's own page, the app
 * keeps the sign-in, and the platform keeps the record of it.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { disconnectAppAccount } from "../src/index";
import { executionsSandbox } from "./executions-app";
import { type HeldApp, heldApp, type PhoneService, phoneService } from "./held-app";
import { PHONES } from "./phones-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let service: PhoneService;
let h: HeldApp;
beforeEach(async () => {
  service = phoneService();
  h = await heldApp(sandbox, PHONES, service);
});
afterEach(async () => {
  await h.close();
  service.stop();
});

const shown = async (key: string) => (await h.call("numbers")).find((one: { id: string }) => one.id === key);
/** A person pairs a phone: they ask on the page, read the code there and scan it. */
async function pair(key: string, phone: string, by = h.f.owner.id) {
  await h.call("pair", { id: key }, by);
  await h.settle();
  await h.until(async () => (await shown(key))?.code, "a code");
  service.scan((await shown(key)).code, phone);
  await h.until(async () => (await h.account(key))?.broken === null, "the sign-in");
  await h.settle();
}

describe("a phone paired on the app's page", () => {
  test("is connected as the phone, by whoever paired it, and the app keeps its line", async () => {
    await pair("sales", "+1 555 0100");
    expect(await h.account("sales")).toMatchObject({
      connectedAs: "+1 555 0100",
      connectedByUserId: h.f.owner.id,
      broken: null,
    });
    expect((await h.row("sales")).stoppedAt).toBeNull();
    expect(service.signedIn.size).toBe(1);
  });

  test("disconnected: logs out at the service, stops the Listener and removes the rows", async () => {
    await pair("sales", "+1 555 0100");
    await pair("support", "+1 555 0101");
    await disconnectAppAccount(h.deps, h.asking, "phone", "sales");
    // Nobody is connected by it from this moment on, whatever the service answers.
    expect(await h.account("sales")).toBeUndefined();
    await h.settle();
    await h.down("sales");
    expect(service.loggedOut).toEqual(["+1 555 0100"]);
    expect((await h.row("sales")).stoppedBy).toBe("app");
    expect((await h.call("numbers")).map(({ id }: { id: string }) => id)).toEqual(["support"]);
    expect(await h.changesLeft()).toEqual([]);
    expect(await h.account("support")).toMatchObject({ broken: null });
  });
});
