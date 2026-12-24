/** An app whose work lasts, and a server that carries it: what the tests of Durable executions share with the processes
 * they start and end (`lasting-server.ts`). */
import { createPostgresBlobStore, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import type { DatabaseHandle } from "@agenteschat/db";
import { type AppExecutionDeps, createAppExecutions, openAppDatabases, standingSandbox } from "../../src/index";

export const LASTING = {
  "migrations/0001_notes.sql":
    "create table notes (id bigint generated always as identity primary key, execution uuid not null, what text not null);",
  "index.ts": `import { defineApp, durable, mutation, z } from "@agenteschat/app";
const any = z.any();
const note = (ctx: any, what: string) =>
  ctx.sql.exec("insert into notes (execution, what) values ($1, $2) returning id", ctx.execution.id, what);
export default defineApp({
  name: "Lasting", description: "Work that lasts", language: "en",
  tools: {
    startMany: mutation({ description: "Starts many", input: z.object({ name: z.string(), many: z.number() }) },
      async (ctx, { name, many }) =>
        (await (ctx.durable as any)[name].startMany(Array.from({ length: many }, (_, i) => ({ input: i })))).length),
  },
  durable: {
    /** Three writes and a start in one Step, then a Step that reads what it was told. */
    writes: durable({ input: any }, async (step): Promise<any> => {
      const ids = await step.do("writes", async (ctx) => {
        const first = await note(ctx, "first");
        const [second, third] = await ctx.sql.batch([
          ["insert into notes (execution, what) values ($1, 'second') returning id", ctx.execution.id],
          ["insert into notes (execution, what) values ($1, 'third') returning id", ctx.execution.id],
        ]);
        const child = await (ctx.durable as any).child.start(0);
        return [first.rows[0], second?.rows[0], third?.rows[0], child.id];
      });
      await step.do("last", (ctx) => note(ctx, "last"));
      return ids;
    }),
    child: durable({ input: any }, (step) => step.do("counts", (ctx) => note(ctx, "child").then(() => null))),
    /** One Step in four fails once after its write. */
    flaky: durable({ input: any }, async (step, n) => {
      for (const name of ["a", "b"])
        await step.do(name, { retries: { limit: 3, delay: 1 } }, async (ctx) => {
          await note(ctx, name);
          if (n % 4 === 0 && ctx.step.attempt === 1) throw new Error("the outside didn't answer");
        });
      return n;
    }),
    /** Its children go on for a while, and each leaves a note when it is cancelled. */
    family: durable({ input: any, cleanup: (ctx) => note(ctx, "tidied") }, async (step) => {
      for (const name of ["one", "two"])
        await step.do(name, async (ctx) => {
          await (ctx.durable as any).writes.startMany([{ input: 0 }, { input: 1 }]);
          await note(ctx, name);
        });
    }),
    stuck: durable({ input: any }, (step) => step.do("asks", { retries: { limit: 0 } }, () => { throw new Error("closed"); })),
    /** A Step that takes a while and says when it began and ended, and one after it. */
    slow: durable({ input: any }, async (step) => {
      await step.do("a", async (ctx) => {
        await note(ctx, "a began");
        await new Promise((done) => setTimeout(done, 2000));
        await note(ctx, "a ended");
      });
      await step.do("b", (ctx) => note(ctx, "b"));
    }),
    small: durable({ input: any }, (step, n) => step.do("small", (ctx) => note(ctx, "small").then(() => n))),
  },
});
`,
};

export const SECRET = "stand-in-master-secret-of-the-tests-0123456789";

/** One server process's part in the executions, on connections of its own. */
export async function carry(handle: DatabaseHandle, url: string, more: Partial<AppExecutionDeps> = {}) {
  const databases = await openAppDatabases({ db: handle.db, masterSecret: SECRET, url, size: 10 });
  if ((await databases.start()).state !== "on") throw new Error(JSON.stringify(databases.status()));
  const sandbox = createFakeAppSandbox();
  const appSandbox = standingSandbox(handle.db, sandbox);
  const blobs = singleStoreResolver(createPostgresBlobStore(handle.db));
  const executions = createAppExecutions({
    db: handle.db,
    blobs,
    appSandbox,
    appDatabases: databases,
    ...more,
  });
  const close = async () => {
    await sandbox.close();
    await databases.close();
  };
  return { databases, sandbox, appSandbox, blobs, executions, close };
}
