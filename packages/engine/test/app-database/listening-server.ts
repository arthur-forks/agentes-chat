/**
 * A server that keeps Listeners running until it is ended: told to (`SIGTERM`), with no word (`SIGKILL`), or left standing
 * still (`SIGSTOP`). It does what `apps/server/src/workers.ts` does, as often. Started by `listeners.test.ts`, which it tells
 * the name of its leases.
 */
import { APP_LISTENER_RENEW_MS } from "@agenteschat/adapters";
import { createDatabase } from "@agenteschat/db";
import { listen } from "./listening";

const { LISTENING_URL: url = "", LEASE_MS } = process.env;
const leaseMs = LEASE_MS ? Number(LEASE_MS) : undefined;
const handle = createDatabase({ url, poolMax: 5 });
const { its, door } = await listen(handle, url, { leaseMs });

const every = (ms: number, what: () => Promise<void>) => {
  let busy = false;
  return setInterval(async () => {
    if (busy) return;
    busy = true;
    await what().catch((error) => console.error(error));
    busy = false;
  }, ms);
};
const timers = [every(leaseMs ? leaseMs / 4 : APP_LISTENER_RENEW_MS, its.renew), every(1000, its.tick)];
process.on("SIGTERM", async () => {
  for (const timer of timers) clearInterval(timer);
  await its.stop();
  process.exit(0);
});
console.log(door.holder);
