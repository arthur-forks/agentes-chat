/** The Workspace apps' databases on a test server's own PGlite, which is there only once the server runs. */
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { type AppDatabases, createAppDatabases } from "@agenteschat/engine";
import type { TestServer } from "./harness";

export function fakeAppDatabases() {
  let databases: AppDatabases | undefined;
  /** For `createTestServer`; what it answers is there after `start`. */
  const appDatabases = {
    run: (...asked) => (databases as AppDatabases).run(...asked),
    changed: (...of) => (databases as AppDatabases).changed(...of),
    written: (id) => (databases as AppDatabases).written(id),
    status: () => ({ state: "on" }),
  } as Partial<AppDatabases> as AppDatabases;
  const start = async (t: TestServer) => {
    databases = createAppDatabases({
      db: t.db,
      connections: createFakeAppConnections(t.pglite as NonNullable<typeof t.pglite>),
      login: null,
      pubsub: t.adapters.pubsub,
    });
    await databases.start();
    return databases;
  };
  return { appDatabases, start };
}
