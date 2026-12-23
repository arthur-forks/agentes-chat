/**
 * One server that lives through an outage of the App sandbox (ADR 0402 §14): `scripts/app-sandbox-test.sh` runs it
 * where the server stands, and stops and starts the service as this asks.
 */
import { createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import { toolCall } from "../../../../packages/adapters/test/app-sandbox-contract";

const sandbox = createAppSandbox({ url: process.env.APP_SANDBOX_TEST_URL as string });
const outcome = async (name: string, input?: unknown) => {
  const answer = await sandbox.call(toolCall(name, input));
  return answer.ok ? "answered" : `${answer.error.code}${answer.error.retryable ? ", may be tried again" : ""}`;
};
const DOWN = "unreachable, may be tried again";
const expected = (what: string, got: string, want: string) => {
  console.log(`${what}: ${got}`);
  if (got !== want) process.exit(1);
};
/** Asks until it gets `want`, for a minute at most. */
const until = async (what: string, want: string) => {
  let got = "";
  for (let i = 0; i < 300 && got !== want; i++) {
    got = await outcome("count");
    if (got !== want) await Bun.sleep(200);
  }
  expected(what, got, want);
};

await until("before", "answered");
const inFlight = outcome("wait", { ms: 50_000 });
console.log("STOP IT");
expected("a call in flight as it stops", await inFlight, DOWN);
// At once, and not at the call's own limit: a stopped container's address answers nothing, not even a refusal, and this
// process still knows it.
await Bun.sleep(3000);
const asked = performance.now();
expected("while it is down", await outcome("count"), DOWN);
const waited = performance.now() - asked;
expected("and it says so at once", waited < 4000 ? "yes" : `after ${waited.toFixed(0)} ms`, "yes");
expected("its status", (await sandbox.status()).state, "unreachable");
console.log("START IT");
await until("once it is back", "answered");
expected("its status", (await sandbox.status()).state, "on");
process.exit(0);
