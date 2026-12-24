/**
 * A server that ends in the middle of an execution's work, as one whose computer lost its power: it takes jobs until the
 * moment it was told of (`KILL_AT`), and then is gone without another word. Started by `executions.test.ts`.
 *
 * `sql`: a Step's write is kept and nobody heard. `batch`, `start`: the same for the ones after it. `answered`: the App
 * sandbox answered a call and nothing of it is written down.
 */
import { type AppCall, createPostgresBlobStore, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { createDatabase } from "@agenteschat/db";
import { createAppExecutions, EXECUTION_JOB, openAppDatabases, processOutbox } from "../../src/index";
import { SECRET } from "./lasting";

const { LASTING_URL: url = "", KILL_AT: at = "" } = process.env;
const handle = createDatabase({ url, poolMax: 5 });
const databases = await openAppDatabases({ db: handle.db, masterSecret: SECRET, url, size: 5 });
if ((await databases.start()).state !== "on") throw new Error(JSON.stringify(databases.status()));
const sandbox = createFakeAppSandbox();
const gone = () => process.kill(process.pid, "SIGKILL");

const executions = createAppExecutions({
  db: handle.db,
  blobs: singleStoreResolver(createPostgresBlobStore(handle.db)),
  appDatabases: databases,
  appSandbox: {
    status: () => sandbox.status(),
    call: async (call: AppCall) => {
      let trips = 0;
      const answer = await sandbox.call({
        ...call,
        ask: async (request, whole) => {
          const { pathname } = new URL(request.url);
          const answer = await call.ask(request, whole);
          if (pathname === "/sql" && ++trips === 1 && at === "sql") gone();
          if (pathname === "/sql" && trips === 2 && at === "batch") gone();
          if (pathname === "/durable/start" && at === "start") gone();
          return answer;
        },
      });
      if (at === "answered" && call.kind === "step") gone();
      return answer;
    },
  },
});
for (;;) await processOutbox(handle.db, { [EXECUTION_JOB]: executions.run }, { workerId: "gone" });
