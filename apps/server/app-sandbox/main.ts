/**
 * The App sandbox (ADR 0402): the service that runs Workspace apps' code, apart from the server. The server's own image
 * in another role: `docker-compose.yml` starts this file in place of the server. It takes no settings and no secrets
 * (its container gets none), and imports only what it needs, since its memory is the apps' too.
 *
 * `--landlock-abi N` uses no more of the kernel than that version of Landlock: the tests' way to an older kernel's case.
 */
import { parseArgs } from "node:util";
import { APP_SANDBOX_PORT } from "@agenteschat/adapters/app-sandbox/protocol";
import { confinement } from "./confine";
import { type Say, startSupervisor } from "./supervisor";

const say: Say = (level, msg, fields) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }));

const { values } = parseArgs({ options: { "landlock-abi": { type: "string" } } });
const closed = await confinement(values["landlock-abi"] ? Number(values["landlock-abi"]) : undefined);
const { kernel, landlockAbi, sockets, runtime } = closed;
const facts = { kernel, landlockAbi, sockets, runtime };
if (sockets === "none") {
  // It stays up and runs nothing, so the server can tell this from a service that is down.
  say("error", "the App sandbox runs no apps: it needs Linux 6.7 or later with Landlock (ADR 0402 §4)", facts);
} else {
  say("info", "the App sandbox is ready", { port: APP_SANDBOX_PORT, ...facts });
}
const supervisor = startSupervisor(closed, say);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => void supervisor.stop().finally(() => process.exit(0)));
}
