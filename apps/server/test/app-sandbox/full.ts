/**
 * Three apps with all the calls they may have in flight, and one call of a fourth, for `limits.test.ts`: in a process
 * started as the server is, since `bun test` keeps to Bun's own 256 fetches at once whatever its environment says.
 */
import { APP_CALLS_IN_FLIGHT } from "@agenteschat/adapters/app-guards";
import { app, outcome } from "./limits-apps";

const full = ["one", "two", "three"].map((who) => app(`full-${who}`));
const waits = full.flatMap((one) => Array.from({ length: APP_CALLS_IN_FLIGHT }, () => one.call("wait", { ms: 8000 })));
await Bun.sleep(2000);
const from = performance.now();
const another = outcome(await app("another").call("who"));
const ms = performance.now() - from;
const others = new Set((await Promise.all(waits)).map(outcome));
console.log(JSON.stringify({ another, ms, others: [...others] }));
process.exit(0);
