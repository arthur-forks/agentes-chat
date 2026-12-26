/**
 * Keeps the program of today's protocol number, for the releases after it: once a number, as it comes to be.
 *
 *     bun packages/engine/test/programs/write.ts
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { PROTOCOL } from "@agenteschat/app/serve";
import { built, source } from "../../../adapters/test/app-build-contract";
import { TABLES } from "../executions-app";
import { PROGRAM_APP } from "./app";

const to = join(import.meta.dir, `${PROTOCOL}.program.txt`);
if (existsSync(to)) throw new Error(`${to} is what number ${PROTOCOL} was promised: it is never written again.`);
const sandbox = createFakeAppSandbox();
const files = source({ "index.ts": PROGRAM_APP, ...TABLES });
const { program } = built(await sandbox.build({ orgId: "org-1", appId: "app-1", files }));
// The bundler heads each module with its place on the computer that built it.
writeFileSync(to, (program.modules["app.js"] as string).replaceAll(/^\/\/ .*\n/gm, ""));
await sandbox.close();
