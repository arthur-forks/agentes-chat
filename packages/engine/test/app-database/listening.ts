/** An app that keeps running, and a server that keeps it running: what the tests of Listeners share with the processes they
 * start and end (`listening-server.ts`). */
import { createMemoryPubSub } from "@agenteschat/adapters";
import type { DatabaseHandle } from "@agenteschat/db";
import { type AppListenerDeps, createAppListenerDoor, createAppListeners } from "../../src/index";
import { carry } from "./lasting";

/** Each copy leaves a beat every fifth of a second, and never stops for a word: only its server ends it. */
export const LISTENING = {
  "migrations/0001_beats.sql": `create table beats (id bigint generated always as identity primary key, key text not null,
    copy uuid not null, reason text not null, at timestamptz not null default clock_timestamp());`,
  "index.ts": `import { defineApp, listener } from "@agenteschat/app";
export default defineApp({ name: "Listening", description: "Keeps running", language: "en", tools: {},
  listeners: { line: listener({ keyed: true }, async (ctx, run) => {
    const copy = crypto.randomUUID();
    run.status("up");
    while (!run.signal.aborted) {
      await ctx.sql.exec("insert into beats (key, copy, reason) values ($1, $2, $3)", run.key, copy, run.reason);
      await new Promise((done) => setTimeout(done, 200));
    }
  }) } });
`,
};

/** One server process's part in the Listeners, on connections and with an App sandbox of its own. */
export async function listen(handle: DatabaseHandle, url: string, more: Partial<AppListenerDeps> = {}) {
  const carried = await carry(handle, url);
  const door = createAppListenerDoor({ db: handle.db, pubsub: createMemoryPubSub() });
  const { blobs, sandbox, databases, executions } = carried;
  const its = createAppListeners({
    ...{
      db: handle.db,
      blobs,
      appSandbox: sandbox,
      appDatabases: databases,
      executions: { ...executions.deps, listeners: door },
    },
    ...{ listeners: door, ...more },
  } as AppListenerDeps);
  return { ...carried, door, its };
}
