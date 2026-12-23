/**
 * The apps' connections for tests, on the test's own PGlite: the same functions and answers, one session for all and no
 * limit of time, which PGlite has none of. What a real server adds is held by
 * `packages/engine/test/app-database/postgres.test.ts`.
 */
import { type AppConnections, type AppSessions, appDatabaseError } from "./app-database";

/** What the fake needs of a `PGlite`. */
interface OneSession {
  transaction<T>(
    work: (tx: {
      query(text: string, params?: unknown[], options?: { rowMode: "array" }): Promise<{ rows: unknown[] }>;
    }) => Promise<T>,
  ): Promise<T>;
}

export function createFakeAppConnections(
  pglite: OneSession,
  { sessions = "kept" }: { sessions?: AppSessions } = {},
): AppConnections {
  return {
    trip: ({ readOnly, signal }, work) =>
      pglite.transaction(async (tx) => {
        signal?.throwIfAborted();
        if (readOnly) await tx.query("set transaction read only");
        const result = await work(async (text, params) => {
          try {
            return (await tx.query(text, params, { rowMode: "array" })).rows as unknown[][];
          } catch (error) {
            throw appDatabaseError(error);
          }
        });
        signal?.throwIfAborted();
        return result;
      }),
    sessions: async () => sessions,
    close: async () => {},
  };
}
